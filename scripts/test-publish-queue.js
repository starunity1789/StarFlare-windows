"use strict";

/**
 * 串行发布队列的行为测试。
 *
 * 这些行为此前只能靠真实发布去验证：一次真实发布要几分钟、会在真实账号上留下
 * 内容、还依赖平台页面是否改版。而队列本身的逻辑（谁先跑、卡住了怎么办、什么
 * 时候插间隔、事件有没有发全）跟平台无关，完全可以离线验证。
 *
 * 覆盖：
 *   1. 串行：同一时刻只跑一个任务，且按入队顺序
 *   2. 看门狗：任务不回执时超时放行，后面的平台照常执行（这是「一个平台卡死
 *      堵掉整批」那个故障的直接回归测试）
 *   3. 间隔：只在连续两个任务落在同一平台时插入，换平台不等
 *   4. 事件：每个平台完成后有 platform-done，全部结束有 batch-done 且计数正确
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { build } = require("esbuild");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "test/.cache");
fs.mkdirSync(outDir, { recursive: true });
const bundlePath = path.join(outDir, "publishQueue.cjs");

/** 收集主进程发给渲染进程的 publish:progress 事件 */
const progressEvents = [];

const stubModules = new Map([
  [
    "electron",
    `const wins = [{
       isDestroyed: () => false,
       webContents: {
         getURL: () => "file:///app/index.html",
         send: (channel, payload) => {
           if (channel === "publish:progress") global.__progress.push(payload);
         },
       },
     }];
     module.exports = {
       ipcMain: { on() {}, handle() {} },
       app: {},
       BrowserWindow: Object.assign(function BrowserWindow() {}, {
         getAllWindows: () => wins,
       }),
       dialog: {},
     };`,
  ],
  ["puppeteer-core", "module.exports = {};"],
  ["puppeteer-extra", "module.exports = { addExtra() { return { use() {} }; } };"],
  ["puppeteer-in-electron", "module.exports = {};"],
  [
    "puppeteer-extra-plugin-stealth",
    "module.exports = function StealthPlugin() { return {}; };",
  ],
  ["./Type", "module.exports = {};"],
  ["./upLoad/uploadTimeouts.js", "exports.UPLOAD_WINDOW_AUTO_CLOSE_MS = 60000;"],
  [
    "./upLoad/closeWindow.js",
    "exports.skipCloseConfirmation = function skipCloseConfirmation() {};",
  ],
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 一个只回执成败、不碰浏览器的假任务执行器 */
function makeRunner(log) {
  return function runTask(task, queueDone) {
    const pt = task.data.pt;
    log.push({ at: Date.now(), event: "start", pt });
    if (task.data.__hang) {
      // 故意不回执、不调 queueDone：模拟发布器挂死
      return;
    }
    setTimeout(() => {
      task.transport.reply("puppeteerFile-done", {
        ...task.data,
        status: task.data.__fail ? false : true,
      });
      log.push({ at: Date.now(), event: "done", pt });
      queueDone();
    }, task.data.__ms || 20);
  };
}

function enqueue(rt, data) {
  rt.enqueueTask(data, { reply() { return true; } });
}

async function main() {
  global.__progress = progressEvents;

  await build({
    entryPoints: [path.join(root, "src/main/services/puppeteerFile.js")],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: bundlePath,
    plugins: [
      {
        name: "publish-queue-test-stubs",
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

  const { createPuppeteerTaskRuntime } = require(bundlePath);

  // ── 1. 串行 + 顺序 ────────────────────────────────
  {
    const log = [];
    const rt = createPuppeteerTaskRuntime({
      runTask: makeRunner(log),
      getPacingConfig: () => ({ enabled: false, minGapMs: 0, maxGapMs: 0 }),
    });
    ["抖音", "小红书", "快手"].forEach((pt) => enqueue(rt, { pt }));
    await sleep(300);

    const order = log.filter((e) => e.event === "start").map((e) => e.pt);
    assert.deepStrictEqual(order, ["抖音", "小红书", "快手"], "应按入队顺序串行");

    // 任何时刻只有一个任务在跑：每个 start 之前，前一个必须已 done
    for (let i = 1; i < log.length; i += 1) {
      if (log[i].event !== "start") continue;
      const prev = log[i - 1];
      assert.strictEqual(prev.event, "done", `${log[i].pt} 启动时上一个任务未结束`);
    }
    console.log("  PASS  串行执行，顺序正确");
  }

  // ── 2. 看门狗：卡死的任务不再堵住整批 ──────────────
  {
    const log = [];
    const rt = createPuppeteerTaskRuntime({
      runTask: makeRunner(log),
      getPacingConfig: () => ({
        enabled: false,
        minGapMs: 0,
        maxGapMs: 0,
        watchdogMs: 250,
      }),
    });
    enqueue(rt, { pt: "哔哩哔哩", __hang: true });
    enqueue(rt, { pt: "抖音" });
    enqueue(rt, { pt: "小红书" });
    await sleep(1200);

    const started = log.filter((e) => e.event === "start").map((e) => e.pt);
    assert.deepStrictEqual(
      started,
      ["哔哩哔哩", "抖音", "小红书"],
      "卡死的平台应被超时放行，后续平台必须照常执行"
    );
    console.log("  PASS  看门狗放行卡死任务，后续平台继续");
  }

  // ── 3. 间隔只在同平台之间生效 ──────────────────────
  {
    // 不同平台：不应有间隔
    const logA = [];
    const rtA = createPuppeteerTaskRuntime({
      runTask: makeRunner(logA),
      getPacingConfig: () => ({
        enabled: true,
        minGapMs: 400,
        maxGapMs: 400,
        // 不关掉的话会继承 DEFAULT_PACING 的 avoidRoundClock: true，
        // 于是在整点/半点前后 90 秒内跑这个测试，间隔会被推到 3 分钟以上，
        // 远超这里 1200ms 的等待预算 —— 测试就变成「看几点跑」才通过
        avoidRoundClock: false,
      }),
    });
    enqueue(rtA, { pt: "抖音" });
    enqueue(rtA, { pt: "小红书" });
    await sleep(600);
    const aStarts = logA.filter((e) => e.event === "start");
    assert.strictEqual(aStarts.length, 2, "两个不同平台都应执行");
    const gapA = aStarts[1].at - aStarts[0].at;
    assert.ok(gapA < 300, `换平台不该等待，实测间隔 ${gapA}ms`);

    // 同平台：应插入间隔
    const logB = [];
    const rtB = createPuppeteerTaskRuntime({
      runTask: makeRunner(logB),
      getPacingConfig: () => ({
        enabled: true,
        minGapMs: 400,
        maxGapMs: 400,
        // 不关掉的话会继承 DEFAULT_PACING 的 avoidRoundClock: true，
        // 于是在整点/半点前后 90 秒内跑这个测试，间隔会被推到 3 分钟以上，
        // 远超这里 1200ms 的等待预算 —— 测试就变成「看几点跑」才通过
        avoidRoundClock: false,
      }),
    });
    enqueue(rtB, { pt: "抖音", wsId: "ws1" });
    enqueue(rtB, { pt: "抖音", wsId: "ws2" });
    await sleep(1200);
    const bStarts = logB.filter((e) => e.event === "start");
    assert.strictEqual(bStarts.length, 2, "同平台两个账号都应执行");
    const gapB = bStarts[1].at - bStarts[0].at;
    assert.ok(gapB >= 380, `同平台应插入间隔，实测仅 ${gapB}ms`);
    console.log(`  PASS  间隔仅同平台生效（换平台 ${gapA}ms，同平台 ${gapB}ms）`);
  }

  // ── 4. 进度事件 ───────────────────────────────────
  {
    progressEvents.length = 0;
    const log = [];
    const rt = createPuppeteerTaskRuntime({
      runTask: makeRunner(log),
      getPacingConfig: () => ({ enabled: false, minGapMs: 0, maxGapMs: 0 }),
    });
    enqueue(rt, { pt: "抖音" });
    enqueue(rt, { pt: "小红书", __fail: true });
    await sleep(500);

    const dones = progressEvents.filter((e) => e.type === "platform-done");
    assert.strictEqual(dones.length, 2, "每个平台都应有完成事件");
    assert.strictEqual(dones[0].platform, "抖音");
    assert.strictEqual(dones[0].outcome, "success");
    assert.strictEqual(dones[0].next, "小红书", "应指出下一个平台");
    assert.strictEqual(dones[1].outcome, "failure", "失败不能报成成功");

    const batch = progressEvents.filter((e) => e.type === "batch-done");
    assert.strictEqual(batch.length, 1, "全部结束应且仅应有一次汇总");
    assert.strictEqual(batch[0].total, 2);
    assert.strictEqual(batch[0].succeeded, 1);
    assert.strictEqual(batch[0].failed, 1);
    console.log("  PASS  逐平台完成事件与全部完成汇总正确");
  }

  console.log("\n发布队列测试全部通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
