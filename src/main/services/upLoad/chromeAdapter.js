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

    try {
      await uploader(page, data, fakeWindow, event);
    } catch (err) {
      console.error(`[${tag}] 发布流程异常:`, (err && err.message) || err);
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
