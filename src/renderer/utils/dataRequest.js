import { ipcRenderer } from "electron";

/**
 * 访问内置数据服务（见 main/server/apiToken.js）。
 *
 * 令牌每次运行随机生成，这里取一次后缓存，失败也缓存——
 * 拿不到令牌时后端一律 403，反复重试没有意义。
 */
let tokenPromise = null;
function apiToken() {
  if (!tokenPromise) {
    tokenPromise = ipcRenderer.invoke("app:apiToken").catch(() => "");
  }
  return tokenPromise;
}

export default async function dataRequest(data) {
  try {
    const token = await apiToken();
    const res = await fetch("http://127.0.0.1:30088/changeData", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "x-starflare-token": token,
      },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      return {
        success: false,
        message: `数据服务返回 ${res.status}`,
      };
    }
    return await res.json();
  } catch (e) {
    // 原实现只有 .then 没有 .catch：请求一旦失败 Promise 永不 settle，
    // 调用方的 await 会永久挂起，界面表现为「点了没反应」。
    return {
      success: false,
      message: (e && e.message) || "数据服务不可用",
    };
  }
}
