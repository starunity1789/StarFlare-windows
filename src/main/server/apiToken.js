const crypto = require("crypto");

/**
 * 内置数据服务的访问令牌。
 *
 * 上游用 Origin 白名单来挡外部进程，但那个判断在打包后必然失败：
 * 渲染进程加载的是 file://index.html，Chromium 对不透明源发出的
 * Origin 头是字符串 "null"，而且 file:// 页面不发 Referer，
 * 于是自家 UI 的每一个请求都被自己的服务端 403。
 *
 * 而且 Origin 本来也挡不住真正想绕过的人——非浏览器客户端可以随手伪造。
 *
 * 改为每次运行随机生成的令牌：渲染进程启动后经 IPC 取一次，
 * 外部进程没有这个通道，拿不到令牌。
 */
const API_TOKEN_HEADER = "x-starflare-token";

let token = "";

function getApiToken() {
  if (!token) {
    token = crypto.randomBytes(24).toString("hex");
  }
  return token;
}

module.exports = { getApiToken, API_TOKEN_HEADER };
