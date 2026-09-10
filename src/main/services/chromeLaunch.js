"use strict";

/**
 * 判断 spawn 出去的 Chrome 到底有没有活下来。
 *
 * 发射台原来 spawn 完就直接返回 ok，Chrome 压根没起来时界面照样显示「已打开」，
 * 用户对着一个不存在的窗口等。而且没挂 'error' 监听 —— spawn 的失败是异步报出
 * 来的，Node 会把无人认领的 'error' 升级成主进程的未捕获异常。
 *
 * 不含 electron 依赖，方便单独测。
 */

/** 观察窗口。实测 Chrome 冷启动到窗口出现约 0.3 秒，700ms 足够看出死活 */
export const CHROME_LAUNCH_PROBE_MS = 700;

/**
 * 三种结局：
 *
 *   - `error` 事件：可执行文件不存在、权限不足等，spawn 本身就没成
 *   - 立即退出且退出码为 0：该 profile 已经有 Chrome 在跑，新进程把地址交给
 *     它之后就正常退出了。**这是成功路径**，别当成失败
 *   - 立即退出且退出码非 0：Chrome 起来了又挂了，profile 多半有问题
 *
 * 观察窗口内没动静，就认为它在正常运行。
 *
 * @param {import("child_process").ChildProcess} child
 * @param {number} [probeMs]
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
export function probeChromeLaunch(child, probeMs = CHROME_LAUNCH_PROBE_MS) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;

    const done = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      // 只摘 exit：没人听的 'exit' 是无害的
      child.removeListener("exit", onExit);
      resolve(result);
    };

    // 这个监听**永不摘除**。'error' 在 EventEmitter 上是特殊事件，没有监听者
    // 时会直接抛出去 —— 摘掉它就等于把「未捕获异常拖垮主进程」这个坑重新挖开，
    // 只是窗口变窄了。判定落定之后它退化成一条日志。
    child.on("error", (err) => {
      const message = `无法启动 Chrome：${(err && err.message) || err}`;
      if (settled) {
        console.warn("[chrome-launch] 启动判定之后又收到报错:", message);
        return;
      }
      done({ ok: false, message });
    });

    const onExit = (code) =>
      done(
        code === 0
          ? { ok: true }
          : { ok: false, message: `Chrome 启动后立即退出（退出码 ${code}）` }
      );

    child.once("exit", onExit);
    timer = setTimeout(() => done({ ok: true }), probeMs);
  });
}
