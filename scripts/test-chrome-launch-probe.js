"use strict";

/**
 * 发射台启动判定的测试。
 *
 * 起因：`launchpad:open` 原来 spawn 完就返回 ok，Chrome 压根没起来时界面照样
 * 显示「已打开」，用户对着一个不存在的窗口等；而且没挂 'error' 监听，spawn
 * 失败会变成主进程的未捕获异常。
 *
 * 最容易搞错的一条是「立即退出且退出码为 0」—— 那不是失败：该 profile 已经有
 * Chrome 在跑，新进程把地址交给它之后就正常退出了。判成失败的话，用户每次回到
 * 已经开着的平台都会看到一条假报错。
 *
 * 用 EventEmitter 假冒 ChildProcess 就能完整验证，不需要真的拉起浏览器。
 */

const assert = require("assert");
const { EventEmitter } = require("events");
const fs = require("fs");
const path = require("path");
const { build } = require("esbuild");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "test/.cache");
fs.mkdirSync(outDir, { recursive: true });
const bundlePath = path.join(outDir, "chromeLaunch.cjs");

/** 假的 ChildProcess：只需要 once / removeListener / emit */
function fakeChild() {
  const child = new EventEmitter();
  child.removeListener = EventEmitter.prototype.removeListener.bind(child);
  return child;
}

const PROBE_MS = 60;

async function main() {
  await build({
    entryPoints: [path.join(root, "src/main/services/chromeLaunch.js")],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: bundlePath,
  });

  const { probeChromeLaunch, CHROME_LAUNCH_PROBE_MS } = require(bundlePath);

  // ── 1. 观察窗口内没动静 → Chrome 在正常运行 ──────────────
  {
    const child = fakeChild();
    const r = await probeChromeLaunch(child, PROBE_MS);
    assert.deepStrictEqual(r, { ok: true }, "没动静应判为启动成功");
    console.log("  PASS  观察窗口内没动静 → 成功");
  }

  // ── 2. spawn 失败（可执行文件不存在）→ 失败并带原因 ──────
  {
    const child = fakeChild();
    const p = probeChromeLaunch(child, PROBE_MS);
    child.emit("error", new Error("spawn ENOENT"));
    const r = await p;
    assert.strictEqual(r.ok, false, "spawn 报错应判为失败");
    assert.ok(
      r.message.includes("spawn ENOENT"),
      "失败原因要带上原始报错，界面才有得显示"
    );
    console.log("  PASS  spawn 报错 → 失败并带原因");
  }

  // ── 3. 立即退出且退出码 0 → 成功（交给已在跑的实例了）────
  {
    const child = fakeChild();
    const p = probeChromeLaunch(child, PROBE_MS);
    child.emit("exit", 0);
    const r = await p;
    assert.deepStrictEqual(
      r,
      { ok: true },
      "已有同 profile 的 Chrome 在跑时，新进程正常退出是成功路径"
    );
    console.log("  PASS  立即退出且退出码 0 → 成功");
  }

  // ── 4. 立即退出且退出码非 0 → 失败 ──────────────────────
  {
    const child = fakeChild();
    const p = probeChromeLaunch(child, PROBE_MS);
    child.emit("exit", 21);
    const r = await p;
    assert.strictEqual(r.ok, false, "非零退出码应判为失败");
    assert.ok(r.message.includes("21"), "失败原因要带上退出码");
    console.log("  PASS  立即退出且退出码非 0 → 失败");
  }

  // ── 5. 只认第一个结局，后到的事件不能改写结果 ────────────
  {
    const child = fakeChild();
    const p = probeChromeLaunch(child, PROBE_MS);
    child.emit("exit", 0);
    child.emit("error", new Error("迟到的报错"));
    const r = await p;
    assert.deepStrictEqual(r, { ok: true }, "结果落定后不该被改写");
    console.log("  PASS  结果落定后忽略后续事件");
  }

  // ── 6. 落定后 error 监听必须留着 ────────────────────────
  // 这正是本次要修的坑本身：'error' 在 EventEmitter 上是特殊事件，没有监听者
  // 时直接抛出去，会变成主进程的未捕获异常。判定结束就摘掉它，等于把坑重新
  // 挖开，只是窗口变窄了。exit 没人听是无害的，可以摘。
  {
    const child = fakeChild();
    const p = probeChromeLaunch(child, PROBE_MS);
    child.emit("exit", 0);
    await p;
    assert.strictEqual(
      child.listenerCount("error"),
      1,
      "error 监听必须留着，否则迟到的报错会拖垮主进程"
    );
    assert.strictEqual(child.listenerCount("exit"), 0, "exit 监听可以摘掉");
    // 真的发一个迟到的报错：不抛异常才算数
    assert.doesNotThrow(
      () => child.emit("error", new Error("迟到的报错")),
      "落定之后再来的报错只该记日志，不该抛"
    );
    console.log("  PASS  落定后 error 监听仍在，迟到的报错不会抛");
  }

  // ── 7. 默认观察窗口要短到不拖慢发射台 ──────────────────
  {
    assert.ok(
      CHROME_LAUNCH_PROBE_MS <= 1000,
      "观察窗口是每次打开发布页都要付的固定成本，不能太长"
    );
    console.log(`  PASS  默认观察窗口 ${CHROME_LAUNCH_PROBE_MS}ms`);
  }

  console.log("\n发射台启动判定测试全部通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
