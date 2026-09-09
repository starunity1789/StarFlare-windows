"use strict";

/**
 * 吞掉页面发起的自定义协议唤起。
 *
 * 背景：平台的风控脚本会用「协议探测」判断访客是不是在用指纹浏览器 ——
 * 往隐藏 iframe 里塞 bitbrowser:// 、adspower:// 这类地址，能唤起就说明装了。
 *
 * 普通 Chrome 会把这种无用户手势的协议唤起静默丢弃；Electron 默认把不认识的
 * 协议交给操作系统，于是 Windows 弹出「获取打开此 xxx 链接的应用」对话框，
 * 还会打断页面上下文，表现为 puppeteer 的 Runtime 调用超时。
 *
 * 实测：iframe 里的协议唤起【不会】触发 will-navigate / will-frame-navigate，
 * Electron 直接走了外部协议分发。所以拦不住，必须换成
 * 「把这些 scheme 注册成本进程自己处理」——注册之后它就是已知协议，
 * 不再外抛给系统，我们返回空内容即可。
 *
 * 导航事件的拦截仍然保留，用于挡住顶层/子框架里其它形式的协议跳转。
 */

import { app, session } from "electron";

/** 页面内部正常会用到的协议，其余一律拒绝 */
const ALLOWED_SCHEMES = new Set([
  "http",
  "https",
  "about",
  "blob",
  "data",
  "file",
  "devtools",
  "chrome-extension",
  "chrome",
]);

/**
 * 已知的指纹浏览器 / 多开工具自定义协议。
 * 注册它们不是为了支持，恰恰相反 —— 是为了让 Electron 认为「已处理」，
 * 从而不再弹系统对话框，同时把探测行为记进日志。
 */
const PROBE_SCHEMES = [
  "bitbrowser",
  "adspower",
  "dolphin",
  "dolphinanty",
  "morelogin",
  "hubstudio",
  "ziniao",
  "vmlogin",
  "multilogin",
  "gologin",
  "undetectable",
  "lalicat",
  "maskfog",
  "nstbrowser",
  "ixbrowser",
  "clonbrowser",
  "incognition",
];

/** 已观测到的探测协议 → 每种只提示一次，避免刷屏 */
const seenSchemes = new Set();

function schemeOf(url) {
  const i = String(url || "").indexOf(":");
  return i > 0 ? String(url).slice(0, i).toLowerCase() : "";
}

function noteProbe(scheme, where) {
  if (seenSchemes.has(scheme)) return;
  seenSchemes.add(scheme);
  console.warn(
    `[protocol-probe] 已吞掉自定义协议 "${scheme}://"（来自 ${where}）。` +
      `这通常是站点在探测本机是否安装了指纹浏览器一类的工具。`
  );
}

function blockIfExternal(event, url, where) {
  const scheme = schemeOf(url);
  if (!scheme || ALLOWED_SCHEMES.has(scheme)) return false;
  try {
    event.preventDefault();
  } catch (_) {
    /* ignore */
  }
  noteProbe(scheme, where);
  return true;
}

/** 在一个 session 上把探测协议全部接管掉 */
function claimProbeSchemes(ses, label) {
  if (!ses || !ses.protocol) return;
  for (const scheme of PROBE_SCHEMES) {
    try {
      if (ses.protocol.isProtocolRegistered &&
          ses.protocol.isProtocolRegistered(scheme)) {
        continue;
      }
      ses.protocol.registerStringProtocol(scheme, (request, callback) => {
        noteProbe(scheme, `${label} 的 ${schemeOf(request.url)} 请求`);
        callback({ data: "", mimeType: "text/plain" });
      });
    } catch (e) {
      // 某些 scheme 可能已被占用或不允许注册，跳过即可
    }
  }
}

/** 已探测到的协议清单，供诊断使用 */
export function getProbedSchemes() {
  return [...seenSchemes];
}

/**
 * 全局安装。必须在创建任何窗口之前调用。
 * 覆盖默认 session 与所有 persist: 分区 session。
 */
export default function installExternalProtocolBlocker() {
  // 1) 之后创建的每一个 session（每个账号 partition 都是独立 session）。
  //    本函数在 app ready 之前调用，所以这个监听能覆盖全部分区会话。
  app.on("session-created", (ses) => {
    claimProbeSchemes(ses, "分区会话");
  });

  // 2) 默认 session 要等 ready 之后才能访问
  app
    .whenReady()
    .then(() => {
      try {
        claimProbeSchemes(session.defaultSession, "默认会话");
      } catch (e) {
        console.warn("[protocol-probe] 默认会话注册失败:", e && e.message);
      }
    })
    .catch(() => {});

  // 3) 导航事件兜底：挡住顶层与子框架里其它形式的协议跳转
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-navigate", (event, url) => {
      blockIfExternal(event, url, "顶层导航");
    });
    try {
      contents.on("will-frame-navigate", (a, b) => {
        if (a && typeof a === "object" && typeof a.url === "string") {
          blockIfExternal(a, a.url, "子框架");
        } else if (typeof b === "string") {
          blockIfExternal(a, b, "子框架");
        }
      });
    } catch (_) {
      /* Electron < 22 没有这个事件 */
    }
    // 注意：不接管 setWindowOpenHandler。这里只负责挡自定义协议探测，
    // window.open 的策略归各窗口自己管——发布窗口与登录窗口上游已各自设过
    // deny 处理，在这里再加一层全局拒绝只会让排查变复杂。
  });

  console.log(
    `[protocol-probe] 自定义协议拦截已启用（接管 ${PROBE_SCHEMES.length} 种探测协议）`
  );
}
