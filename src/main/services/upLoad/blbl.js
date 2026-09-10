import path from "path";
import maybeClosePublishWindow from "./closeWindow.js";
import { readPageUrl, replyPublishOutcome } from "./publishOutcome.js";
import { DEFAULT_BLBL_CATEGORY } from "../../../shared/accountPublishSettings.js";
import {
  getCreativeStatementOption,
  resolveBlblCreativeStatementLabel,
} from "../../../shared/creativeStatement.js";
import {
  pollPageUntil,
  WAIT_SELECTOR_APPEAR_MS,
  WAIT_UPLOAD_PROCESSING_MS,
} from "./uploadTimeouts.js";
import {
  buildPlatformVideoText,
  normalizeVideoTags,
} from "../../../shared/videoMetadata.js";
import { captureFailureScene } from "../forensics.js";

/** 上传完成的判定上限。原先复用 3 小时的弱网档，但那是「等上传」的上限，
 *  不是「等某个 class 出现」的上限——选择器一旦失效就静默等满 3 小时，
 *  把整条串行队列堵死。这里收到 25 分钟，日常体量足够。 */
const WAIT_BLBL_UPLOAD_MS = 25 * 60 * 1000;

/**
 * 等待视频上传完成。
 *
 * B 站改版频繁，`.file-item-content-status .success` 已经失效过一次
 * （同期 `.bcc-upload` 也失效了）。这里不再盲等：每 30 秒把页面上能找到的
 * 上传状态文本打进日志，超时再存一份现场，好让下一次能直接改对选择器。
 */
/**
 * 把当前步骤报给界面。
 *
 * 此前发布过程对用户完全不可见，分不清「正在填表」和「已经卡死」，
 * 于是用户会自己去点投稿——而手动投稿会把脚本正在操作的表单换掉，
 * 反过来让脚本卡到超时。让它出声，比让它跑得快更重要。
 */
function reportStep(event, data, step) {
  console.log(`[blbl] ${step}`);
  try {
    if (event && typeof event.reply === "function") {
      event.reply("puppeteerFile-progress", { ...data, step });
    }
  } catch (_) {}
}

async function waitForBlblUpload(page) {
  const started = Date.now();
  let lastLogged = 0;
  while (Date.now() - started < WAIT_BLBL_UPLOAD_MS) {
    const snap = await page
      .evaluate(() => {
        const done = !!document.querySelector(
          ".file-item-content-status .success"
        );
        const texts = [];
        for (const sel of [
          ".file-item-content-status",
          ".file-item-content-progress",
          ".upload-progress",
          "[class*='progress']",
          "[class*='upload-status']",
        ]) {
          for (const el of document.querySelectorAll(sel)) {
            const t = (el.textContent || "").trim().replace(/\s+/g, " ");
            if (t && t.length < 60 && !texts.includes(t)) texts.push(t);
          }
        }
        return { done, texts: texts.slice(0, 6) };
      })
      .catch(() => null);
    if (snap && snap.done) return true;
    const elapsed = Date.now() - started;
    if (elapsed - lastLogged >= 30000) {
      lastLogged = elapsed;
      console.log(
        `[blbl] 等待上传完成 ${Math.round(elapsed / 1000)}s，页面状态: ${
          snap && snap.texts.length ? snap.texts.join(" | ") : "（没抓到状态文本）"
        }`
      );
    }
    await page.waitForTimeout(2000);
  }
  return false;
}

async function waitForBlblAutoCover(page) {
  await pollPageUntil(
    page,
    () => {
      const main = document.querySelector(".cover-main");
      if (!main) return false;
      const empty = main.querySelector(".cover-empty");
      const img = main.querySelector(".cover-img");
      return !empty && !!img;
    },
    WAIT_UPLOAD_PROCESSING_MS,
    2000,
    "哔哩哔哩封面自动生成超时"
  );
}

export function findBlblCoverEntry(root = document) {
  return root.querySelector(".cover-empty");
}

/**
 * 视频上传成功后默认设置封面：
 * 点击「封面设置」→ 弹窗中滑块往左滑 10px → 点击「完成」。
 * 任何步骤失败均跳过，不阻断发布。
 */
async function handleBlblCover(page) {
  try {
    // 1. 等待并点击新版封面设置入口
    const deadline = Date.now() + WAIT_SELECTOR_APPEAR_MS;
    let coverEntry = null;
    while (!coverEntry && Date.now() < deadline) {
      const handle = await page
        .evaluateHandle(findBlblCoverEntry)
        .catch(() => null);
      coverEntry = handle?.asElement() || null;
      if (!coverEntry) {
        await handle?.dispose();
        await page.waitForTimeout(2000);
      }
    }
    if (!coverEntry) throw new Error("未找到哔哩哔哩封面设置入口");
    await coverEntry.click({ delay: 200 });
    await coverEntry.dispose();
    console.log("[blbl] 已点击封面设置入口");

    // 2. 等待封面编辑弹窗
    await page.waitForSelector(".cover-editor.bcc-dialog__wrap", {
      visible: true,
      timeout: WAIT_SELECTOR_APPEAR_MS,
    });
    await page.waitForTimeout(1000); // 等待弹窗内组件渲染

    // 3. 滑块往左滑 10px
    const handle = await page.waitForSelector(".vue-slider-dot-handle", {
      visible: true,
      timeout: WAIT_SELECTOR_APPEAR_MS,
    });
    const box = await handle.boundingBox();
    if (box) {
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx - 10, cy, { steps: 5 });
      await page.mouse.up();
      console.log("[blbl] 滑块已往左滑 10px");
    }

    await page.waitForTimeout(500);

    // 4. 点击「完成」按钮
    const submitClicked = await page.evaluate(() => {
      const container = document.querySelector(".cover-editor") || document;
      const btns = container.querySelectorAll(".button.submit");
      for (const btn of btns) {
        if ((btn.textContent || "").trim().includes("完成")) {
          btn.click();
          return true;
        }
      }
      return false;
    });
    if (submitClicked) {
      console.log("[blbl] 封面设置完成");
    } else {
      console.warn("[blbl] 未找到封面完成按钮，跳过");
    }

    await page.waitForTimeout(1000); // 等待弹窗关闭
  } catch (e) {
    console.warn("[blbl] 封面设置失败，跳过:", e?.message || e);
  }
}

async function selectBlblCreativeStatement(page, data, event) {
  const value = data.data && data.data.creativeStatement;
  console.log("[blbl] creativeStatement 值 =", value);
  // 注意：「无标注」对应 B 站「内容无需标注」，也必须主动点选，不能跳过
  const opt = getCreativeStatementOption(value);
  const label = resolveBlblCreativeStatementLabel(value);
  console.log(
    "[blbl] 准备选择创作声明:",
    label,
    "optionalAuth=",
    !!opt.optionalAuth
  );

  const trigger = await page.$(
    ".statement-content .bcc-select-input-wrap input"
  );
  if (!trigger) {
    console.warn("未找到哔哩哔哩创作声明选择器，跳过");
    return;
  }
  await trigger.click({ delay: 200 });
  // 纯交互元素，点开就该立刻出现。原先沿用 5 分钟的通用上限，一旦这一步出问题
  // （比如用户手动投稿把表单换掉了），就要干等 5 分钟才报错。
  await page.waitForSelector(".statement-content .bcc-select-list-wrap", {
    visible: true,
    timeout: 30 * 1000,
  });

  const picked = await page.evaluate(
    (text, isAuthOption) => {
      if (isAuthOption) {
        const auth = document.querySelector(
          ".statement-content .auth-content .option-text"
        );
        if (auth && auth.textContent.trim() === text) {
          auth.closest(".auth-content")?.click();
          return true;
        }
        return false;
      }
      const spans = document.querySelectorAll(
        ".statement-content li.bcc-option span"
      );
      for (const span of spans) {
        if (span.textContent.trim() === text) {
          span.closest("li.bcc-option")?.click();
          return true;
        }
      }
      return false;
    },
    label,
    !!opt.optionalAuth
  );

  if (!picked) {
    console.warn(`未找到哔哩哔哩创作声明选项: ${label}`);
  }
  await page.waitForTimeout(300);
}

/**
 * 【闪星者补丁】定位投稿页的视频文件输入框。
 *
 * 上游写死 `.bcc-upload input[type="file"]`，但 B 站已经改版：该输入框现在既没有
 * 类名、父元素也没有 `bcc-upload` 类，于是 waitForSelector 会一直等到 5 分钟超时，
 * 日志里安静得没有任何线索。上游至今未修。
 *
 * 这里做成候选链而不是直接替换：上游那条写在最前面，将来上游修好了照样命中，
 * 我们的兜底也不会打架。
 *
 * 页面上有两个 name="buploader" 的输入框，另一个只收 .txt（字幕），
 * 必须按 accept 里是否包含视频扩展名来区分。
 */
export function pickBlblUploadInput(candidates) {
  // 只认收视频的
  const video = candidates.filter((c) =>
    /\.mp4|\.mov|\.mkv|\.flv/i.test(c.accept || "")
  );
  if (!video.length) return -1;
  // 打分：真正接管上传的那个是可见的 buploader。
  // 页面上还会残留一个 name 为空、offsetParent 为 null 的隐藏输入框，
  // 文件塞进去不会有任何反应，也不报错。
  const score = (c) => (c.visible ? 2 : 0) + (c.name === "buploader" ? 1 : 0);
  let best = 0;
  for (let i = 1; i < video.length; i += 1) {
    if (score(video[i]) > score(video[best])) best = i;
  }
  return video[best].index;
}

async function resolveBlblUploadInput(page) {
  const deadline = Date.now() + WAIT_SELECTOR_APPEAR_MS;
  while (Date.now() < deadline) {
    const inputs = await page.$$('input[type="file"]');
    if (inputs.length) {
      const meta = await page.evaluate(() =>
        [...document.querySelectorAll('input[type="file"]')].map((el, index) => ({
          index,
          name: el.name || "",
          accept: el.getAttribute("accept") || "",
          visible: el.offsetParent !== null,
        }))
      );
      const pick = pickBlblUploadInput(meta);
      if (pick >= 0 && inputs[pick]) {
        const m = meta[pick];
        console.log(
          `[blbl] 命中视频文件输入框 #${pick}（name=${m.name || "空"}，` +
            `可见=${m.visible}，accept=${m.accept.slice(0, 30)}…），` +
            `页面共 ${meta.length} 个 file input`
        );
        return inputs[pick];
      }
    }
    // 兜底：页面结构再变时退回上游选择器，总比什么都不做强
    const legacy = await page.$('.bcc-upload input[type="file"]');
    if (legacy) {
      console.warn(
        '[blbl] 未按 accept 找到视频输入框，退回上游选择器 .bcc-upload input[type="file"]'
      );
      return legacy;
    }
    await page.waitForTimeout(1000);
  }
  throw new Error("未找到哔哩哔哩视频文件输入框");
}

export default async function (page, data, window, event) {
  const isDraftMode =
    data.publishMode === "draft" || data.publishToDraft === true;
  const text = buildPlatformVideoText("哔哩哔哩", data.data);

  console.log(data);
  try {
    const uploadInput = await resolveBlblUploadInput(page);
    await uploadInput.uploadFile(path.resolve(data.filePath));
  } catch (err) {
    console.error("文件上传失败:", err);
  }

  reportStep(event, data, "正在填写标题");
  try {
    const selector = '.input-instance input[placeholder="请输入稿件标题"]';
    await page.waitForSelector(selector, { timeout: WAIT_SELECTOR_APPEAR_MS });
    const input = await page.$(selector);
    await input.click({ clickCount: 3 }); // 三击全选
    await page.keyboard.press("Backspace"); // 删除内容
    await page.keyboard.type(text.title, { delay: 50 });
  } catch (e) {
    console.error("❌ 输入标题失败", e);
  }

  // 标题输入完后立即选择创作声明（必须声明）
  reportStep(event, data, "正在选择创作声明");
  try {
    await selectBlblCreativeStatement(page, data, event);
  } catch (e) {
    console.warn("哔哩哔哩创作声明选择未完成:", e?.message || e);
  }

  try {
    // 【闪星者补丁】分区原先写死为「影视」，任何内容都投影视区。
    // 改为读取账号级设置，缺省时才回退到上游行为。
    const category =
      String(data.blblCategory || "").trim() || DEFAULT_BLBL_CATEGORY;
    reportStep(event, data, `正在选择投稿分区：${category}`);
    const selector = ".video-human-type .select-container";
    await page.waitForSelector(selector, { timeout: WAIT_SELECTOR_APPEAR_MS });
    const input = await page.$(selector);
    await input.click();
    await page.waitForSelector(".human-type-list", {
      timeout: WAIT_SELECTOR_APPEAR_MS,
    });
    let input2 = await page.$(`.human-type-list div[title="${category}"]`);
    if (!input2 && category !== DEFAULT_BLBL_CATEGORY) {
      console.warn(
        `[blbl] 页面上找不到分区「${category}」，回退到「${DEFAULT_BLBL_CATEGORY}」`
      );
      input2 = await page.$(
        `.human-type-list div[title="${DEFAULT_BLBL_CATEGORY}"]`
      );
    }
    if (!input2) throw new Error(`找不到分区选项：${category}`);
    await input2.click();
  } catch (e) {
    console.error("❌ 选择投稿分区失败", e);
  }
  try {
    const selector = ".desc-container .ql-editor";
    await page.waitForSelector(selector, { timeout: WAIT_SELECTOR_APPEAR_MS });
    const input = await page.$(selector);
    await input.click();
    if (text.description) {
      await page.keyboard.type(text.description);
    }
  } catch (e) {
    console.error("❌ 输入简介失败", e);
  }
  try {
    reportStep(event, data, "正在填写标签");
    const tag = normalizeVideoTags(data.data.tags);
    const selector = ".tag-container .input-instance input";
    await page.waitForSelector(selector, { timeout: WAIT_SELECTOR_APPEAR_MS });
    const input = await page.$(selector);
    await input.focus();
    // 标签规则是输入一个词后按回车
    console.log(tag);
    for (let i = 0; i < tag.length; i++) {
      await page.keyboard.type(tag[i], { delay: 100 });
      await page.keyboard.press("Enter");
      await page.waitForTimeout(500);
      await input.focus();
    }
  } catch (e) {
    console.error("❌ 输入标签失败", e);
  }

  reportStep(event, data, "等待视频上传完成");
  const uploadConfirmed = await waitForBlblUpload(page);
  if (!uploadConfirmed) {
    console.warn(
      "[blbl] 未能确认上传完成（选择器可能已失效），保存现场后继续后续步骤"
    );
    await captureFailureScene({
      page,
      platform: "哔哩哔哩",
      reason: "上传完成判定超时",
      extra: { selector: ".file-item-content-status .success" },
    }).catch(() => {});
  }

  reportStep(event, data, "正在设置封面");
  await handleBlblCover(page);

  try {
    await page.waitForTimeout(500);
    // 点击一下空白的区域
    await page.click("body", { delay: 200 });
    await page.waitForSelector(".submit-container .submit-add", {
      timeout: WAIT_SELECTOR_APPEAR_MS,
    });
    // 存到草稿
    await page.waitForSelector(".submit-draft", {
      timeout: WAIT_SELECTOR_APPEAR_MS,
    });
    const urlBefore = readPageUrl(page);
    reportStep(event, data, isDraftMode ? "正在保存草稿" : "正在点击投稿");
    if (isDraftMode) {
      await page.click(".submit-draft", { delay: 200 });
    } else {
      // 发布
      await page.click(".submit-add", { clickCount: 2, delay: 200 });
    }
    // 检测._phone-label_1eni7_34 消失
    console.log(
      isDraftMode ? "✅ 哔哩哔哩视频已保存草稿" : "✅ 哔哩哔哩视频上传成功"
    );
    await replyPublishOutcome({
      page,
      data,
      window,
      event,
      urlBefore,
      isDraftMode,
      successMessage: isDraftMode ? "保存草稿成功" : "上传成功",
      // 哔哩哔哩投稿成功不跳转，地址始终停在投稿页，只在页面上显示成功态
      successMarkers: ["稿件投递成功", "再投一个", "投递成功"],
    });
  } catch (e) {
    event.reply("puppeteerFile-done", {
      ...data,
      status: false,
      message: "上传失败",
    });
    maybeClosePublishWindow(data, window);
    console.error("❌ 发布失败", e);
  }
}
