"use strict";

/**
 * 登录态桥接：把 Electron session 里的 cookie 搬进真实 Chrome。
 *
 * 按 D1 的决定，登录仍然在 Electron 的扫码窗口里完成，真实 Chrome 只负责发布。
 * 那么 Chrome 这边就必须先拿到登录态 —— 否则每次都是一个全新的未登录浏览器，
 * 一打开就跳到平台登录页，而登录页恰恰是平台风控最严的地方。
 *
 * 上游写过一个 xhsCookieBridge.js，但域名和 cookie 名全是写死的小红书，
 * 而且从未被任何地方调用过。这里做成通用版，域名从 ptConfig 派生。
 */

import { session } from "electron";
import ptConfig from "../../config/ptConfig.js";

/** Electron 的 sameSite 取值 → puppeteer 的取值 */
const SAME_SITE_MAP = {
  unspecified: undefined,
  no_restriction: "None",
  lax: "Lax",
  strict: "Strict",
};

function hostOf(url) {
  try {
    return new URL(String(url)).hostname;
  } catch (_) {
    return "";
  }
}

/** 取可注册域：creator.douyin.com → douyin.com，登录 cookie 多半种在这一层 */
function registrableDomain(host) {
  const parts = String(host || "").split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  // 处理 com.cn / co.uk 这类二级后缀
  const twoLevel = ["com.cn", "net.cn", "org.cn", "co.uk", "com.hk"];
  const last2 = parts.slice(-2).join(".");
  const last3 = parts.slice(-3).join(".");
  return twoLevel.includes(last2) ? last3 : last2;
}

/**
 * 导出某平台在该 partition 下的全部相关 cookie。
 * 不做「关键 cookie 白名单」—— 平台随时会加字段，少带一个就登录不上，
 * 整域搬过去更稳。
 *
 * @param {string} partition Electron session partition
 * @param {string} platform 平台中文名
 * @returns {Promise<Array>} puppeteer setCookie 可直接使用的数组
 */
export async function exportPlatformCookies(partition, platform) {
  const cfg = ptConfig[platform];
  if (!cfg) return [];

  try {
    const ses = session.fromPartition(partition);
    const urls = [cfg.index, cfg.upload, cfg.listIndex].filter(Boolean);
    const domains = new Set();
    for (const u of urls) {
      const h = hostOf(u);
      if (h) {
        domains.add(h);
        domains.add(registrableDomain(h));
      }
    }

    const seen = new Map();
    // 按 url 查能拿到会发往该地址的全部 cookie（含父域）
    for (const u of urls) {
      for (const c of await ses.cookies.get({ url: u })) {
        seen.set(`${c.domain}|${c.path}|${c.name}`, c);
      }
    }
    // 再按域补一遍，捞出仅种在根域、当前路径够不到的那些
    for (const d of domains) {
      try {
        for (const c of await ses.cookies.get({ domain: d })) {
          seen.set(`${c.domain}|${c.path}|${c.name}`, c);
        }
      } catch (_) {
        /* 某些域查不到就跳过 */
      }
    }

    const nowSec = Math.floor(Date.now() / 1000);
    return [...seen.values()].map((c) => {
      const out = {
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path || "/",
        httpOnly: !!c.httpOnly,
        secure: c.secure !== false,
      };
      // 会话 cookie 不带 expires，注入后同样是会话级，符合原语义
      if (c.expirationDate) out.expires = Math.floor(c.expirationDate);
      else if (c.session === false) out.expires = nowSec + 30 * 86400;
      const ss = SAME_SITE_MAP[String(c.sameSite || "").toLowerCase()];
      if (ss) out.sameSite = ss;
      return out;
    });
  } catch (err) {
    console.error(
      `[cookie-bridge] 导出 ${platform} cookie 失败:`,
      (err && err.message) || err
    );
    return [];
  }
}

/**
 * 注入到 Chrome 的 page。必须在导航到目标站之前调用：
 * 先导航的话服务端可能下发 Set-Cookie 把登录态覆盖掉。
 *
 * @param {import("puppeteer-core").Page} page
 * @param {Array} cookies
 * @returns {Promise<number>} 实际注入条数
 */
export async function injectCookies(page, cookies) {
  if (!cookies || !cookies.length) return 0;
  try {
    await page.setCookie(...cookies);
    return cookies.length;
  } catch (err) {
    // 个别 cookie 的 domain/secure 组合可能被拒，退化成逐条注入，尽量多带一些
    let ok = 0;
    for (const c of cookies) {
      try {
        await page.setCookie(c);
        ok += 1;
      } catch (_) {}
    }
    console.warn(
      `[cookie-bridge] 批量注入失败，逐条注入成功 ${ok}/${cookies.length}:`,
      (err && err.message) || err
    );
    return ok;
  }
}

/**
 * 一步到位：从 partition 搬到 page。
 * @returns {Promise<number>} 注入条数
 */
export async function bridgeLoginState(page, partition, platform) {
  const cookies = await exportPlatformCookies(partition, platform);
  if (!cookies.length) {
    console.warn(
      `[cookie-bridge] ${platform} 在 ${partition} 下没有可用 cookie，Chrome 将以未登录状态打开`
    );
    return 0;
  }
  const n = await injectCookies(page, cookies);
  console.log(`[cookie-bridge] ${platform} 已注入 ${n} 个 cookie 到真实 Chrome`);
  return n;
}
