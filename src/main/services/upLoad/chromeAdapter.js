"use strict";

/**
 * 真实 Chrome 适配器。
 *
 * 上游的 9 个平台发布器签名完全一致：
 *
 *     async (page, data, window, event)
 *
 * 其中 `window` 只被用来做关窗判断。上游为小红书写过一个 xhsChrome.js，
 * 用一个 fakeWindow 把 Electron BrowserWindow 的接口顶掉，让同一份发布逻辑
 * 既能跑在 Electron 窗口里、也能跑在真实 Chrome 里。
 *
 * 这里把那个模式抽成通用工厂，套到全部 5 个平台上 —— 发布器本身一行不用改，
 * 因此上游修了选择器我们还能直接 cherry-pick。
 */

import dyHandler from "./dy.js";
import ksHandler from "./ks.js";
import blblHandler from "./blbl.js";
import sphHandler from "./sph.js";
import xhsHandler from "./xhs.js";
import { detectVerification, waitForHumanVerification } from "./verificationGate.js";
import { isOnPublishPage } from "./platformGate.js";

/**
 * 把一个「跑在 Electron 窗口里」的发布器，包装成「跑在真实 Chrome 里」的发布器。
 *
 * @param {Function} uploader 上游发布器 (page, data, window, event)
 * @param {string} tag 日志前缀
 * @returns {Function} (page, data, browser, event)
 */
export function makeChromeHandler(uploader, tag) {
  return async function chromeHandler(page, data, browser, event) {
    console.log(`[${tag}] 真实浏览器发布开始:`, data.partition || data.pt);

    // 发布器内部会调用 window.close() / isDestroyed() 来收尾。
    // 真实浏览器模式下只断开 puppeteer 连接，保留 Chrome 窗口，
    // 让用户能自己看结果或手动补一步。
    let disconnected = false;
    const fakeWindow = {
      isDestroyed() {
        return disconnected;
      },
      close() {
        if (disconnected) return;
        disconnected = true;
        console.log(`[${tag}] fakeWindow.close → 断开连接，保留浏览器窗口`);
        try {
          fakeWindow._mmClosedByProgram = true;
        } catch (_) {}
        try {
          browser.disconnect();
        } catch (_) {}
      },
      _mmClosedByProgram: false,
      _mmAllowCloseWithoutConfirm: false,
    };

    // 发布前先看一眼页面上真正存在什么：上游发布器一旦卡在某个选择器上，
    // 日志里只会安静地停住，没有任何线索。这份探针成本极低，却能直接看出
    // 平台改版后文件输入框和按钮变成了什么样。
    await probePublishPage(page, tag);

    try {
      await uploader(page, data, fakeWindow, event);
    } catch (err) {
      const message = (err && err.message) || String(err);
      console.error(`[${tag}] 发布流程异常:`, message);

      // 发布器的耐心是按「机器点一下、页面几秒内响应」设计的，
      // 遇到扫码验证、短信验证这类要人参与的环节必然不够用：
      // 人还在掏手机，它已经判定「未能成功点击发布」并断开了。
      // 这里兜一层：确认页面确实在要求人工验证，就安静等人做完，
      // 再看发布到底有没有走通 —— 走通了就按成功回执，别把成功记成失败。
      const recovered = await recoverFromHumanVerification({
        page,
        data,
        event,
        tag,
        reason: message,
      });
      if (recovered) return;

      throw err;
    } finally {
      if (!disconnected) {
        disconnected = true;
        try {
          console.log(`[${tag}] 发布结束，断开 puppeteer 连接，浏览器保留打开`);
          browser.disconnect();
        } catch (_) {}
      }
    }
  };
}

/** 平台中文名 → 真实 Chrome 发布器 */
const HANDLERS = {
  抖音: makeChromeHandler(dyHandler, "dy-chrome"),
  快手: makeChromeHandler(ksHandler, "ks-chrome"),
  哔哩哔哩: makeChromeHandler(blblHandler, "blbl-chrome"),
  视频号: makeChromeHandler(sphHandler, "sph-chrome"),
  小红书: makeChromeHandler(xhsHandler, "xhs-chrome"),
};

/**
 * 取某平台的真实 Chrome 发布器，没有则返回 null（调用方回退到 Electron 窗口）。
 * @param {string} platform 平台中文名
 */
export function getChromeHandler(platform) {
  return HANDLERS[platform] || null;
}

/** 是否支持真实 Chrome 发布 */
export function supportsRealChrome(platform) {
  return !!HANDLERS[platform];
}

/**
 * 发布器因等不及而报错时的兜底。
 *
 * 只在页面确实存在人工验证界面时介入 —— 否则老老实实把错误抛回去，
 * 免得把真正的失败粉饰成成功。
 *
 * @returns {Promise<boolean>} 是否确认发布已走通并已回执
 */
async function recoverFromHumanVerification({ page, data, event, tag, reason }) {
  const readUrl = () => {
    try {
      return String(page.url() || "");
    } catch (_) {
      return "";
    }
  };
  // 离开发布页是「确实发出去了」的事实证据，与按钮是否消失无关
  const leftPublishPage = (url) => !!url && !isOnPublishPage(data.pt, url);

  let present = false;
  try {
    ({ present } = await detectVerification(page));
  } catch (_) {
    /* 读不到就当没有 */
  }

  // 先记录现场，便于弄清各平台发布成功后到底是什么状态
  console.log(
    `[${tag}] 发布器报错时的现场：地址=${readUrl()} 验证界面=${present}`
  );

  if (!present) {
    // 没有验证界面时也再宽限一会儿：上游对「成功」的判据是宿主元素消失，
    // 但小红书发布成功后该元素依然留在页面上，于是把成功记成了失败。
    // 这里只认事实证据 —— 页面有没有离开发布页。
    const graceMs = 45000;
    const deadline = Date.now() + graceMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500));
      const url = readUrl();
      if (leftPublishPage(url)) {
        console.log(`[${tag}] 已离开发布页（${url}），判定发布成功`);
        replySuccess(event, data, url, "发布成功（以离开发布页为准）");
        return true;
      }
    }
    console.warn(
      `[${tag}] 宽限 ${graceMs / 1000} 秒后仍停留在发布页，维持原错误：${reason}`
    );
    return false;
  }

  console.log(
    `[${tag}] 检测到平台正在要求人工验证，发布器的等待时间不够用，接管并继续等待`
  );
  try {
    event.reply("puppeteerFile-progress", {
      ...data,
      awaitingHuman: true,
      message: `${data.pt} 需要人工验证，请在浏览器窗口中完成`,
    });
  } catch (_) {}

  const result = await waitForHumanVerification({
    page,
    urlBefore: "",
    isUrlChanged: leftPublishPage,
    onTick({ elapsedMs, present: still }) {
      if (still && elapsedMs % 30000 < 3200) {
        console.log(
          `[${tag}] 仍在等待人工验证（已等 ${Math.round(elapsedMs / 1000)} 秒）`
        );
      }
    },
  });

  const finalUrl = readUrl();

  if (result === "changed" || leftPublishPage(finalUrl)) {
    console.log(`[${tag}] 人工验证完成且已离开发布页，判定发布成功`);
    replySuccess(event, data, finalUrl, "人工验证后发布成功");
    return true;
  }

  console.warn(
    `[${tag}] 人工验证结束（${result}）但仍停留在发布页，维持原错误：${reason}`
  );
  return false;
}

/** 统一的成功回执 */
function replySuccess(event, data, url, message) {
  try {
    event.reply("puppeteerFile-done", {
      ...data,
      status: true,
      publishPageUrl: url,
      message,
    });
  } catch (_) {}
}

/**
 * 发布页探针：记录文件输入框与主要按钮的真实形态。
 * 只读、只记日志，任何异常都吞掉，绝不影响发布。
 */
async function probePublishPage(page, tag, maxWaitMs = 20000) {
  const deadline = Date.now() + maxWaitMs;
  let info = null;
  // 页面可能还在渲染，抓到东西之前重试；始终抓不到也要把最后一次结果打出来
  while (Date.now() < deadline) {
    info = await probeOnce(page, tag);
    if (info && (info.fileInputs.length || info.buttons.length)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (!info) return;

  console.log(
    `[${tag}] 页面探针 file-input=${info.fileInputs.length} → ${JSON.stringify(
      info.fileInputs
    )}`
  );
  console.log(
    `[${tag}] 页面探针 按钮 → ${JSON.stringify(info.buttons)}` +
      ` | shadow 宿主 ${info.shadowHosts || 0} 个`
  );
  if (!info.fileInputs.length) {
    console.warn(
      `[${tag}] 页面探针：等了 ${maxWaitMs / 1000} 秒仍未发现任何 input[type=file]，` +
        `上游发布器很可能会一直卡在等待选择器上`
    );
  }
}

async function probeOnce(page, tag) {
  try {
    return await page.evaluate(() => {
      const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
      const describe = (el) => {
        const cls =
          typeof el.className === "string" ? el.className.slice(0, 80) : "";
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          id: el.id || "",
          cls,
          name: el.getAttribute("name") || "",
          accept: el.getAttribute("accept") || "",
          hidden: r.width === 0 && r.height === 0,
          parentCls:
            el.parentElement && typeof el.parentElement.className === "string"
              ? el.parentElement.className.slice(0, 80)
              : "",
        };
      };
      // 视频号这类微前端把内容放在 wujie-app 的 shadow root 里，
      // document.querySelectorAll 一个都看不到，会给出「什么都没有」的假象。
      // 这里递归穿透所有 shadow root，避免把正常页面误判成空白。
      const deepQueryAll = (selector) => {
        const out = [];
        const visit = (root, depth) => {
          if (!root || depth > 8) return;
          try {
            out.push(...root.querySelectorAll(selector));
          } catch (_) {}
          const all = root.querySelectorAll ? root.querySelectorAll("*") : [];
          for (const el of all) {
            if (el.shadowRoot) visit(el.shadowRoot, depth + 1);
          }
        };
        visit(document, 0);
        return out;
      };

      const fileInputs = deepQueryAll('input[type="file"]').map(describe);
      const buttons = [];
      for (const el of deepQueryAll(
        'button, [role="button"], .bcc-button, [class*="btn"]'
      )) {
        const text = clean(el.textContent);
        if (!text || text.length > 12) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        buttons.push({
          text,
          cls:
            typeof el.className === "string" ? el.className.slice(0, 60) : "",
        });
        if (buttons.length >= 12) break;
      }
      let shadowHosts = 0;
      try {
        for (const el of document.querySelectorAll("*")) {
          if (el.shadowRoot) shadowHosts += 1;
        }
      } catch (_) {}
      return { url: location.href, fileInputs, buttons, shadowHosts };
    });
  } catch (e) {
    console.warn(`[${tag}] 页面探针失败:`, (e && e.message) || e);
    return null;
  }
}
