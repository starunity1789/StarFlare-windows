"use strict";

/**
 * 发布成败判定的测试。
 *
 * 起因：哔哩哔哩投稿成功后并不跳转，地址始终停在投稿页，页面就地换成
 * 「稿件投递成功」。而判据只看地址是否变化，于是每次成功都被判成「发布异常」，
 * 叠加熔断阈值 1，一次误判就掐停了后面 4 个平台。
 *
 * 这套判定不依赖真实平台，用一个假的 page 就能完整验证。
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { build } = require("esbuild");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "test/.cache");
fs.mkdirSync(outDir, { recursive: true });
const bundlePath = path.join(outDir, "publishOutcome.cjs");

const stubModules = new Map([
  ["./closeWindow.js", "module.exports = function maybeClosePublishWindow() {};"],
  [
    "../forensics.js",
    "exports.captureFailureScene = async function () { global.__forensics = (global.__forensics || 0) + 1; return '/tmp/fake'; };",
  ],
  [
    "./verificationGate.js",
    `exports.detectVerification = async () => ({ present: false, hint: "" });
     exports.waitForHumanVerification = async () => "timeout";`,
  ],
]);

/**
 * 假页面。bodyTextAt 描述「第几次被读取时页面上是什么文字」，
 * 用来模拟成功态延迟渲染。
 */
function makePage({ url, bodyTexts = [""] }) {
  let reads = 0;
  return {
    url: () => url,
    evaluate: async (fn, arg) => {
      // 只有成功标志探测会带 markers 数组进来
      if (Array.isArray(arg)) {
        const text = bodyTexts[Math.min(reads, bodyTexts.length - 1)];
        reads += 1;
        return arg.some((m) => text.includes(m));
      }
      return false;
    },
    waitForTimeout: async () => {},
  };
}

function collectReply() {
  const calls = [];
  return {
    calls,
    reply(channel, payload) {
      calls.push({ channel, payload });
      return true;
    },
  };
}

const URL_UPLOAD = "https://member.bilibili.com/platform/upload/video/frame/";
const MARKERS = ["稿件投递成功", "再投一个", "投递成功"];

async function main() {
  await build({
    entryPoints: [path.join(root, "src/main/services/upLoad/publishOutcome.js")],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: bundlePath,
    plugins: [
      {
        name: "publish-outcome-test-stubs",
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

  const { replyPublishOutcome } = require(bundlePath);
  const base = { pt: "哔哩哔哩", publishMode: "publish" };

  // ── 1. 地址不变 + 成功态延迟出现 → 判成功 ─────────────
  {
    const event = collectReply();
    await replyPublishOutcome({
      // 前两次探测还没渲染出来，第三次才出现
      page: makePage({
        url: URL_UPLOAD,
        bodyTexts: ["上传中", "上传中", "稿件投递成功"],
      }),
      data: base,
      window: null,
      event,
      urlBefore: URL_UPLOAD,
      successMessage: "上传成功",
      successMarkers: MARKERS,
      waitMs: 0,
      successWaitMs: 5000,
    });
    const p = event.calls.at(-1).payload;
    assert.strictEqual(p.publishAbnormal, undefined, "出现成功标志不该判为异常");
    assert.strictEqual(p.message, "上传成功");
    console.log("  PASS  地址不变但页面出现成功标志 → 判成功");
  }

  // ── 2. 地址不变 + 始终没有成功态 → 判异常 ─────────────
  {
    global.__forensics = 0;
    const event = collectReply();
    await replyPublishOutcome({
      page: makePage({ url: URL_UPLOAD, bodyTexts: ["上传中"] }),
      data: base,
      window: null,
      event,
      urlBefore: URL_UPLOAD,
      successMarkers: MARKERS,
      waitMs: 0,
      successWaitMs: 300,
    });
    const p = event.calls.at(-1).payload;
    assert.strictEqual(p.publishAbnormal, true, "没有任何成功迹象应判为异常");
    assert.ok(global.__forensics > 0, "判为异常时应保存失败现场");
    console.log("  PASS  地址不变且无成功标志 → 判异常并存现场");
  }

  // ── 3. 地址变了 → 直接判成功，不必等成功标志 ───────────
  {
    const event = collectReply();
    const t0 = Date.now();
    await replyPublishOutcome({
      page: makePage({
        url: "https://member.bilibili.com/platform/upload-manager/article",
        bodyTexts: ["随便什么"],
      }),
      data: base,
      window: null,
      event,
      urlBefore: URL_UPLOAD,
      successMarkers: MARKERS,
      waitMs: 0,
      successWaitMs: 5000,
    });
    const p = event.calls.at(-1).payload;
    assert.strictEqual(p.publishAbnormal, undefined, "地址已跳转就是成功");
    assert.ok(Date.now() - t0 < 1000, "地址已跳转时不该再等成功标志");
    console.log("  PASS  地址已跳转 → 立即判成功，不空等");
  }

  // ── 4. 草稿模式不做异常判定 ───────────────────────────
  {
    const event = collectReply();
    await replyPublishOutcome({
      page: makePage({ url: URL_UPLOAD, bodyTexts: ["上传中"] }),
      data: base,
      window: null,
      event,
      urlBefore: URL_UPLOAD,
      isDraftMode: true,
      successMessage: "保存草稿成功",
      successMarkers: MARKERS,
      waitMs: 0,
      successWaitMs: 300,
    });
    const p = event.calls.at(-1).payload;
    assert.strictEqual(p.publishAbnormal, undefined, "草稿不跳转是正常的");
    assert.strictEqual(p.message, "保存草稿成功");
    console.log("  PASS  草稿模式不做地址判定");
  }

  console.log("\n发布判定测试全部通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
