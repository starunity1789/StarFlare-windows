"use strict";

/**
 * 「打开浏览器登录」的入口测试。
 *
 * 起因：登录原来走 Electron 的 BrowserWindow，UA 伪装成 Chrome/138，但
 * `setUserAgent` 改不到 Client Hints —— `navigator.userAgentData` 和 `Sec-CH-UA`
 * 照样报 Electron 自己的内核版本。同一个会话里 UA 说 138、Client Hints 说 112，
 * 自相矛盾。而且那套登录态存在 Electron 的 partition 里，跟发射台真正使用的
 * 真实 Chrome profile 互不相通，等于要登两次。
 *
 * 改成登录也走真实 Chrome、和发射台同一个 profile 之后，**wsId 成了关键**：
 * 它决定用哪个 profile，拼错就是登到别的账号身份上去（HANDOFF 4.1）。
 * 所以这里重点测 wsId 的来源与缺失时的行为。
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { build } = require("esbuild");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "test/.cache");
fs.mkdirSync(outDir, { recursive: true });
const bundlePath = path.join(outDir, "openLoginWindow.cjs");

/** 记下 invoke 的调用，供断言检查 */
const stubModules = new Map([
  [
    "electron",
    `// 桩被 esbuild 内联进产物，它自己的 exports 出不来，所以挂到 globalThis 上
     const calls = (globalThis.__ipcCalls = []);
     exports.ipcRenderer = {
       invoke: async (channel, args) => {
         calls.push({ channel, args });
         return { ok: true };
       },
     };`,
  ],
  [
    "@/utils/configUrl",
    `module.exports = {
       小红书: {
         index: "https://creator.xiaohongshu.com/new/home",
         upload: "https://creator.xiaohongshu.com/publish/publish",
       },
       抖音: {
         index: "https://creator.douyin.com/creator-micro/home",
         upload: "https://creator.douyin.com/creator-micro/content/post/video",
       },
     };`,
  ],
]);

async function main() {
  await build({
    entryPoints: [path.join(root, "src/renderer/utils/openLoginWindow.js")],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: bundlePath,
    plugins: [
      {
        name: "open-login-window-test-stubs",
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) =>
            stubModules.has(args.path)
              ? { path: args.path, namespace: "stub" }
              : null
          );
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
            contents: stubModules.get(args.path),
            loader: "js",
          }));
        },
      },
    ],
  });

  const mod = require(bundlePath);
  const openLoginWindow = mod.default || mod;
  const calls = globalThis.__ipcCalls;
  assert.ok(Array.isArray(calls), "桩没装上，后面的断言都不作数");

  /** 取最后一次 invoke，并清空 */
  function lastCall() {
    return calls[calls.length - 1];
  }

  // ── 1. 走的是真实 Chrome，不是 Electron 窗口 ──────────────
  {
    const r = await openLoginWindow({ pt: "小红书", wsId: "ws8" });
    assert.strictEqual(r.ok, true);
    const c = lastCall();
    assert.strictEqual(
      c.channel,
      "launchpad:open",
      "登录必须走真实 Chrome 那条通道，不能再回到 open-account-login-window"
    );
    assert.notStrictEqual(
      c.channel,
      "open-account-login-window",
      "Electron 登录窗会暴露自相矛盾的指纹"
    );
    console.log("  PASS  登录走真实 Chrome 通道");
  }

  // ── 2. 开的是平台首页，不是发布页 ───────────────────────
  {
    await openLoginWindow({ pt: "小红书", wsId: "ws8" });
    const c = lastCall();
    assert.strictEqual(c.args.url, "https://creator.xiaohongshu.com/new/home");
    assert.strictEqual(c.args.wsId, "ws8");
    assert.strictEqual(c.args.pt, "小红书");
    console.log("  PASS  打开的是平台首页且带上正确的工作区");
  }

  // ── 3. 只给 partition 时要能反解出 wsId ─────────────────
  {
    await openLoginWindow({ pt: "抖音", partition: "persist:ws7:抖音" });
    assert.strictEqual(lastCall().args.wsId, "ws7", "要能从 partition 反解 wsId");
    console.log("  PASS  从 partition 反解出 wsId");
  }

  // ── 4. partition 带 `-` 后缀时同样能解析 ────────────────
  {
    await openLoginWindow({ pt: "抖音", partition: "persist:ws7:抖音-2" });
    assert.strictEqual(lastCall().args.wsId, "ws7");
    console.log("  PASS  partition 带后缀时仍解析正确");
  }

  // ── 5. wsId 优先于 partition ────────────────────────────
  {
    await openLoginWindow({
      pt: "抖音",
      wsId: "ws8",
      partition: "persist:ws7:抖音",
    });
    assert.strictEqual(
      lastCall().args.wsId,
      "ws8",
      "显式传的 wsId 优先，别被旧 partition 带偏"
    );
    console.log("  PASS  wsId 优先于 partition");
  }

  // ── 6. 两者都没有：必须报错，绝不能猜一个默认值 ──────────
  // 猜错就是把登录态写到别的账号身份上，或者拼出 profiles/default-xhs
  {
    const before = calls.length;
    const r = await openLoginWindow({ pt: "抖音" });
    assert.strictEqual(r.ok, false, "缺 wsId 必须失败");
    assert.ok(r.message.includes("工作区"), "要说清楚缺的是什么");
    assert.strictEqual(
      calls.length,
      before,
      "缺 wsId 时一个浏览器都不该打开"
    );
    console.log("  PASS  缺 wsId 时报错且不打开任何浏览器");
  }

  // ── 7. pt 带「状态」后缀要归一 ──────────────────────────
  {
    await openLoginWindow({ pt: "小红书状态", wsId: "ws8" });
    assert.strictEqual(lastCall().args.pt, "小红书");
    console.log("  PASS  pt 的「状态」后缀被去掉");
  }

  // ── 8. 未知平台不打开任何东西 ───────────────────────────
  {
    const before = calls.length;
    const r = await openLoginWindow({ pt: "不存在的平台", wsId: "ws8" });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(calls.length, before, "未知平台不该打开浏览器");
    console.log("  PASS  未知平台直接报错");
  }

  // ── 9. 显式传 url 时以它为准 ────────────────────────────
  {
    await openLoginWindow({
      pt: "抖音",
      wsId: "ws8",
      url: "https://creator.douyin.com/some/other/page",
    });
    assert.strictEqual(
      lastCall().args.url,
      "https://creator.douyin.com/some/other/page"
    );
    console.log("  PASS  显式 url 优先于平台首页");
  }

  console.log("\n登录入口测试全部通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
