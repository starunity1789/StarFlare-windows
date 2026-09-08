"use strict";

/**
 * 失败现场取证。
 *
 * 平台改版导致发布失败时，事后没有现场就只能靠复现来定位问题。
 * 这里在判定异常的瞬间把页面状态整包存下来：截图、完整 HTML、
 * 页面上可见的提示文案，以及关键按钮的实际位置与命中情况。
 *
 * 存放位置：<userData>/forensics/<时间戳>-<平台>/
 * 只写本机磁盘，不上传任何地方。
 */

import fs from "fs";
import path from "path";

/** 各平台「提交」按钮的选择器，用于诊断点击是否真的落在按钮上 */
const SUBMIT_SELECTORS = {
  抖音: "#popover-tip-container",
};

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
    `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  );
}

function forensicsRoot() {
  try {
    const { app } = require("electron");
    return path.join(app.getPath("userData"), "forensics");
  } catch (_) {
    return path.join(process.cwd(), "forensics");
  }
}

/**
 * 在页面里采集人眼能看到的线索：提示条文案、按钮命中情况。
 * 全部在页面上下文执行，失败不抛出。
 */
async function collectPageClues(page, submitSelector) {
  return await page.evaluate((sel) => {
    const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();

    // 各类提示/报错文案：Semi Design（抖音在用）、Element、以及通用 role
    const toastSelectors = [
      ".semi-toast-content",
      ".semi-notification-notice-content",
      ".semi-form-field-error-message",
      ".semi-banner-content",
      ".el-message",
      ".el-form-item__error",
      '[role="alert"]',
      '[class*="error"]',
      '[class*="Error"]',
    ];
    const messages = [];
    const seen = new Set();
    for (const s of toastSelectors) {
      for (const el of document.querySelectorAll(s)) {
        const box = el.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) continue;
        const text = clean(el.textContent);
        if (!text || text.length > 200 || seen.has(text)) continue;
        seen.add(text);
        messages.push({ selector: s, text });
      }
    }

    // 提交按钮诊断：容器在哪、中心点上实际是什么元素
    let submit = null;
    const target = sel ? document.querySelector(sel) : null;
    if (target) {
      const r = target.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const hit = document.elementFromPoint(cx, cy);
      const describe = (el) =>
        el
          ? {
              tag: el.tagName.toLowerCase(),
              id: el.id || null,
              cls: clean(typeof el.className === "string" ? el.className : ""),
              text: clean(el.textContent).slice(0, 60),
              disabled: el.disabled === true || el.getAttribute("disabled") !== null,
            }
          : null;
      submit = {
        selector: sel,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        clickPoint: { x: Math.round(cx), y: Math.round(cy) },
        // 点击落点上真正接收事件的元素 —— 与 target 不同就说明点歪了
        elementAtClickPoint: describe(hit),
        hitIsInsideTarget: hit ? target.contains(hit) : false,
        outerHTML: String(target.outerHTML || "").slice(0, 4000),
      };
    }

    // 页面上所有看起来像「发布」的按钮，便于判断真正该点哪个
    const publishLike = [];
    for (const el of document.querySelectorAll('button, [role="button"], .semi-button')) {
      const text = clean(el.textContent);
      if (!/发布|投稿|提交|存草稿/.test(text) || text.length > 20) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      publishLike.push({
        tag: el.tagName.toLowerCase(),
        text,
        cls: clean(typeof el.className === "string" ? el.className : "").slice(0, 120),
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        disabled: el.disabled === true || el.getAttribute("disabled") !== null,
      });
    }

    return { url: location.href, title: document.title, messages, submit, publishLike };
  }, submitSelector || null);
}

/**
 * 保存一次失败现场。任何一步出错都只记日志，绝不影响发布主流程。
 *
 * @param {object} options
 * @param {import("puppeteer-core").Page} options.page
 * @param {string} options.platform 平台中文名，如「抖音」
 * @param {string} options.reason 判定异常的原因
 * @param {object} [options.extra] 额外要记录的上下文
 * @returns {Promise<string|null>} 现场目录，失败时为 null
 */
export async function captureFailureScene({ page, platform, reason, extra = {} }) {
  if (!page) return null;
  let dir = null;
  try {
    dir = path.join(forensicsRoot(), `${timestamp()}-${platform || "unknown"}`);
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    console.warn("[forensics] 创建目录失败:", e && e.message);
    return null;
  }

  const report = {
    时间: new Date().toISOString(),
    平台: platform,
    判定原因: reason,
    上下文: extra,
  };

  try {
    await page.screenshot({ path: path.join(dir, "screenshot.png"), fullPage: true });
  } catch (e) {
    report.截图失败 = e && e.message;
  }

  try {
    fs.writeFileSync(path.join(dir, "page.html"), await page.content(), "utf-8");
  } catch (e) {
    report.HTML保存失败 = e && e.message;
  }

  try {
    report.页面线索 = await collectPageClues(page, SUBMIT_SELECTORS[platform]);
  } catch (e) {
    report.线索采集失败 = e && e.message;
  }

  try {
    fs.writeFileSync(
      path.join(dir, "report.json"),
      JSON.stringify(report, null, 2),
      "utf-8"
    );
  } catch (_) {}

  const clues = report.页面线索 || {};
  console.warn(`[forensics] 已保存失败现场: ${dir}`);
  if (clues.messages && clues.messages.length) {
    console.warn(
      "[forensics] 页面提示文案:",
      clues.messages.map((m) => m.text).join(" | ")
    );
  }
  if (clues.submit) {
    console.warn(
      `[forensics] 提交按钮 ${clues.submit.selector} 外框=${JSON.stringify(clues.submit.rect)}` +
        ` 落点命中=${clues.submit.hitIsInsideTarget}` +
        ` 落点元素=${JSON.stringify(clues.submit.elementAtClickPoint)}`
    );
  }
  if (clues.publishLike && clues.publishLike.length) {
    console.warn(
      "[forensics] 页面上的发布类按钮:",
      JSON.stringify(clues.publishLike)
    );
  }

  return dir;
}

export default captureFailureScene;
