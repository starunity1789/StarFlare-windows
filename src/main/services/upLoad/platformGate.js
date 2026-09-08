"use strict";

/**
 * 真实 Chrome 模式下的「到没到发布页」判定。
 *
 * 启动 Chrome 后要先确认这个 profile 里的登录态还在：
 * 如果被重定向到登录页，就得停下来等人扫码。
 *
 * 判定不手写正则，直接从 ptConfig 里各平台的 upload 地址派生：
 * 只要当前 URL 落在同一个 host 且路径前缀一致，就算到了发布页。
 * 这样将来平台改域名，改 ptConfig 一处即可。
 */

import ptConfig from "../../config/ptConfig.js";

/** 各平台登录页的特征片段，命中就说明还没登录 */
const LOGIN_HINTS = {
  抖音: ["/login", "passport"],
  快手: ["/login", "passport"],
  哔哩哔哩: ["passport.bilibili.com", "/login"],
  视频号: ["/login"],
  小红书: ["/login"],
};

function safeUrl(raw) {
  try {
    return new URL(String(raw));
  } catch (_) {
    return null;
  }
}

/**
 * 取 upload 地址的「路径前缀」：去掉最后一段，保留能代表发布区的部分。
 * 例如 /creator-micro/content/post/video → /creator-micro/content
 */
function uploadPathPrefix(uploadUrl) {
  const u = safeUrl(uploadUrl);
  if (!u) return "";
  const segs = u.pathname.split("/").filter(Boolean);
  if (segs.length <= 1) return "/" + segs.join("/");
  return "/" + segs.slice(0, Math.max(1, segs.length - 1)).join("/");
}

/**
 * 当前 URL 是否已经在该平台的发布区。
 *
 * @param {string} platform 平台中文名
 * @param {string} currentUrl
 * @returns {boolean}
 */
export function isOnPublishPage(platform, currentUrl) {
  const cfg = ptConfig[platform];
  if (!cfg || !cfg.upload) return false;

  const cur = safeUrl(currentUrl);
  const up = safeUrl(cfg.upload);
  if (!cur || !up) return false;
  if (cur.host !== up.host) return false;

  // 明确在登录页就直接判否，免得路径前缀恰好撞上
  const hints = LOGIN_HINTS[platform] || ["/login"];
  const full = String(currentUrl);
  if (hints.some((h) => full.includes(h))) return false;

  const prefix = uploadPathPrefix(cfg.upload);
  return prefix ? cur.pathname.startsWith(prefix) : true;
}

/**
 * 已经登录、但还没到发布页（例如停在创作者中心首页）。
 * 这种情况可以直接帮用户跳过去，不用等他自己点。
 */
export function isLoggedInElsewhere(platform, currentUrl) {
  const cfg = ptConfig[platform];
  if (!cfg || !cfg.index) return false;
  const cur = safeUrl(currentUrl);
  const idx = safeUrl(cfg.index);
  if (!cur || !idx) return false;
  if (cur.host !== idx.host) return false;
  const hints = LOGIN_HINTS[platform] || ["/login"];
  return !hints.some((h) => String(currentUrl).includes(h));
}

/** 等待登录时弹给用户看的文案 */
export function loginPrompt(platform) {
  return {
    title: `${platform} · 真实浏览器登录`,
    message: `请在 Chrome 浏览器中登录${platform}`,
    detail:
      `这个平台第一次用真实浏览器发布时需要登录一次。\n` +
      `登录成功后会自动继续发布，之后不再需要重复登录。\n\n最多等待 5 分钟。`,
  };
}
