import { ipcRenderer } from "electron";
import ptConfig from "@/utils/configUrl";
import { parsePartition } from "../../shared/workspace.js";

/**
 * 统一的「打开浏览器登录平台账号」入口。用的是这个「工作区 × 平台」专属的
 * **真实 Chrome**，和发射台开发布页的是同一个 profile。
 *
 * 历史背景，两次搬家：
 *
 * 1. 最早用 `<webview>` + el-dialog 弹登录。小红书等站点通过 GuestView 指纹
 *    (websectiga / sec_poison_id / window.parent) 把会话标红，登录后点草稿箱、
 *    点发布反复跳回登录页。
 * 2. 于是改成 Electron 的独立 BrowserWindow，并把 UA 伪装成 `Chrome/138`。
 *    但 `setUserAgent` **改不到 Client Hints** —— `navigator.userAgentData` 和
 *    `Sec-CH-UA` 请求头照样报 Electron 自己的内核版本（Electron 24 = Chromium 112）。
 *    结果是同一个会话里 UA 字符串说 138、Client Hints 说 112，自相矛盾。
 *    小红书是五个平台里指纹查得最狠的，这种矛盾一测一个准。
 *
 * 而且那套 Electron 登录态存在 `persist:<wsId>:<平台>`，跟发射台真正使用的
 * Chrome profile **是两套互不相通的登录态** —— 在登录窗里登录了，发射台弹出的
 * 浏览器里依然是未登录，用户得再登一次。
 *
 * 现在两边统一：登录和发布用同一个真实 Chrome、同一个 profile、同一份指纹。
 * Electron 不再碰任何平台页面，也就没有可被识破的伪装。
 *
 * @param {Object} item 至少包含 pt，以及 wsId 或 partition 之一；可选 url
 * @returns {Promise<{ok:boolean,message?:string}>}
 */
export default async function openLoginWindow(item) {
  if (!item) return { ok: false, message: "缺少 item" };

  const rawPt = item.pt || "";
  // 状态轮询里 pt 形如「小红书状态」，配置表里只有「小红书」，统一去掉后缀
  const pt = String(rawPt).replace("状态", "").replace("登录", "");
  const cfg = ptConfig[pt];
  if (!cfg) return { ok: false, message: "未找到平台配置: " + pt };

  // wsId 决定用哪个 Chrome profile。拼错就是登到别的账号身份上去，
  // 所以宁可报错也不能猜一个默认值 —— 见 workspace.js 里 buildPartition 的注释。
  const wsId =
    item.wsId ||
    (item.partition
      ? parsePartition(String(item.partition).split("-")[0]).workspaceId
      : "");
  if (!wsId) {
    return { ok: false, message: "缺少工作区 id，无法确定用哪个浏览器身份" };
  }

  return ipcRenderer.invoke("launchpad:open", {
    wsId,
    pt,
    url: item.url || cfg.index,
  });
}
