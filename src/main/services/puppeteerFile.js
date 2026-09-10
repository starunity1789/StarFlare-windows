"use strict";

import { ipcMain, app, BrowserWindow, dialog } from "electron";
import puppeteerCore from "puppeteer-core";
import { addExtra } from "puppeteer-extra";
import pie from "puppeteer-in-electron";
import path from "path";
import fs from "fs";
import Type from "./Type";
import { UPLOAD_WINDOW_AUTO_CLOSE_MS } from "./upLoad/uploadTimeouts.js";
import { skipCloseConfirmation } from "./upLoad/closeWindow.js";
import { applyAccountProxyForTask } from "./proxyConfig.js";
import {
  applyXhsConservativePublishOptions,
  getPublishAttemptLimit,
  isXhsPlatform,
} from "../../shared/xhsPublishPolicy.js";
import { resolveChromePath } from "./chromeConfig.js";
import { getChromeHandler, supportsRealChrome } from "./upLoad/chromeAdapter.js";
import {
  isOnPublishPage,
  isLoggedInElsewhere,
  loginPrompt,
} from "./upLoad/platformGate.js";
import { chromeProfileDirName, parsePartition } from "../../shared/workspace.js";
import { bridgeLoginState } from "./upLoad/cookieBridge.js";
import {
  markProfileCleanExit,
  closePreviousChrome,
} from "./chromeProfile.js";
import { humanizePage } from "./humanize/pageProxy.js";
import { captureFailureScene } from "./forensics.js";
import {
  nextGapMs,
  createBreaker,
  outcomeOfReply,
  formatGap,
} from "./pacing.js";
import {
  readPacingConfig,
  readHumanizeConfig,
} from "./settingsStore.js";
import { isPlatformLoginUrl } from "../../shared/platformPageState.js";
import { normalizeVideoMetadata } from "../../shared/videoMetadata.js";

import StealthPlugin from "puppeteer-extra-plugin-stealth";

const puppeteer = addExtra(puppeteerCore);
puppeteer.use(StealthPlugin());

/**
 * IPC 事件适配为与 CLI 共用的 transport（仅依赖 .reply）
 */
export function createIpcTransport(ipcEvent) {
  return {
    reply(channel, ...args) {
      ipcEvent.reply(channel, ...args);
    },
  };
}

/** 上一个任务结束后多久之内，仍视为同一批连续发布 */
const BATCH_WINDOW_MS = 2 * 60 * 1000;

/**
 * 单个平台占用队列的上限。
 *
 * 串行队列靠任务自己回执来放行下一个，任何一个发布器卡住就会把整批堵死——
 * 哔哩哔哩等待上传完成的选择器一旦失效，就会静默等满 3 小时，抖音、小红书
 * 全部排在后面发不出去。这里兜底：超时就强制放行，让后面的平台继续。
 *
 * 取值要盖得住正常的大文件上传，又不能让一次卡死吃掉一整天。
 */
const TASK_WATCHDOG_MS = 45 * 60 * 1000;

/** 看门狗超时可由 pacing 配置覆盖，便于测试注入短超时 */
function watchdogMsOf(pacing) {
  const v = pacing && Number(pacing.watchdogMs);
  return Number.isFinite(v) && v > 0 ? v : TASK_WATCHDOG_MS;
}

export function createPuppeteerTaskRuntime({ runTask, getPacingConfig }) {
  // 每次现读而不是启动时定死：改完风控设置立刻生效，不必重启
  const pacingOf = () =>
    typeof getPacingConfig === "function" ? getPacingConfig() : undefined;
  const taskQueue = [];
  let taskBusy = false;
  let activeTask = null;

  // 真正的串行发生在这个队列里：编排层只负责把任务塞进来。
  // 所以平台之间的随机间隔与熔断都放在这一层，GUI 与 CLI 两条路径同时受益。
  const breaker = createBreaker(pacingOf());
  let lastFinishedAt = 0;
  let gapTimer = null;
  // 间隔等待期间 taskBusy 为真但 activeTask 为空，必须单独记住这个任务，
  // 否则「中止全部」会清掉队列却留下 taskBusy=true，队列从此卡死。
  let pendingDuringGap = null;
  // 供「发布队列」页显示「现在到底在干什么」：串行 + 随机间隔的组合下，
  // 界面不说话就分不清是卡死还是在按风控等待，用户只能干瞪眼。
  let activePt = "";
  let activeStartedAt = 0;
  let gapUntil = 0;
  // 上一个完成的平台。间隔只在「连续两个任务落在同一平台」时才需要
  let lastFinishedPt = "";
  // 当前平台正在做的动作，供队列页显示
  let activeStep = "";
  // 本批已完成的结果，用于全部结束时汇总
  let batchResults = [];

  /**
   * 只发给应用自己的窗口。发布窗口与登录窗口加载的是平台页面，
   * 不该收到应用内部的通道消息。
   */
  const notifyProgress = (payload) => {
    try {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win || win.isDestroyed()) continue;
        const url = win.webContents.getURL() || "";
        if (!/^file:\/\/|^http:\/\/localhost:\d+\//.test(url)) continue;
        win.webContents.send("publish:progress", payload);
      }
    } catch (_) {}
  };

  const clearGapTimer = () => {
    if (gapTimer) {
      clearTimeout(gapTimer);
      gapTimer = null;
    }
  };

  /** 熔断后把排队中的任务直接回执掉，不再打开任何窗口 */
  const drainQueueAsTripped = () => {
    while (taskQueue.length) {
      const item = taskQueue.shift();
      try {
        item.transport.reply("puppeteerFile-done", {
          ...item.data,
          status: false,
          skipped: true,
          message: breaker.reason,
        });
      } catch (_) {}
      try {
        if (typeof item.userOnFinish === "function") item.userOnFinish();
      } catch (_) {}
    }
  };

  const processNextTask = () => {
    if (taskBusy) return;
    if (breaker.tripped) {
      drainQueueAsTripped();
      return;
    }
    const next = taskQueue.shift();
    if (!next) return;
    taskBusy = true;

    // 与上一个任务之间插入随机间隔。
    // 只在「同一批连续发布」内生效：上一个任务刚结束不久，说明这是批次里的
    // 下一个平台。若隔了很久才手动点发布，那是一次独立操作，不该干等几分钟。
    const inSameBatch =
      lastFinishedAt && Date.now() - lastFinishedAt <= BATCH_WINDOW_MS;
    // 只有连续两个任务落在同一平台时才拉开间隔：同一平台的多个账号在几分钟内
    // 从同一台机器发布，站内能关联得上。不同平台之间互相看不到对方的时间，
    // 干等换不来任何风控收益，只会让一次日更拖成半小时。
    const nextPt = (next.data && next.data.pt) || "";
    const samePlatform = lastFinishedPt && nextPt && lastFinishedPt === nextPt;
    const gap = inSameBatch && samePlatform ? nextGapMs(pacingOf()) : 0;
    if (gap > 0) {
      console.log(
        `[pacing] 距上一个平台完成后等待 ${formatGap(gap)} 再执行 ${next.data && next.data.pt}`
      );
      clearGapTimer();
      pendingDuringGap = next;
      gapUntil = Date.now() + gap;
      gapTimer = setTimeout(() => {
        gapTimer = null;
        pendingDuringGap = null;
        gapUntil = 0;
        startTask(next);
      }, gap);
      return;
    }
    startTask(next);
  };

  const startTask = (next) => {
    let cancelHandler = null;
    let doneCalled = false;
    let watchdog = null;
    const runtimeTask = {
      ...next,
      setCancelHandler(handler) {
        cancelHandler = handler;
      },
    };
    const queueDone = () => {
      if (doneCalled) return;
      doneCalled = true;
      if (watchdog) {
        clearTimeout(watchdog);
        watchdog = null;
      }
      try {
        if (typeof next.userOnFinish === "function") {
          next.userOnFinish();
        }
      } finally {
        const finishedPt = activePt || (next.data && next.data.pt) || "";
        if (activeTask === runtimeTask) {
          activeTask = null;
          activePt = "";
          activeStartedAt = 0;
        }
        taskBusy = false;
        lastFinishedAt = Date.now();
        lastFinishedPt = finishedPt;

        // outcomeOfReply 有四态：success / failure / neutral(用户跳过) / unknown。
        // 不能把后两种当失败报给用户。
        const outcome = next.outcome || "unknown";
        batchResults.push({ platform: finishedPt, outcome });
        const upcoming =
          (taskQueue[0] && taskQueue[0].data && taskQueue[0].data.pt) || "";
        notifyProgress({
          type: "platform-done",
          platform: finishedPt,
          outcome,
          next: upcoming,
        });

        processNextTask();

        // 队列排空即本批结束
        if (!taskBusy && !taskQueue.length && !pendingDuringGap) {
          const total = batchResults.length;
          const count = (o) => batchResults.filter((r) => r.outcome === o).length;
          const succeeded = count("success");
          const failed = count("failure");
          batchResults = [];
          notifyProgress({
            type: "batch-done",
            total,
            succeeded,
            failed,
            other: total - succeeded - failed,
          });
        }
      }
    };
    runtimeTask.cancel = (reason) => {
      if (typeof cancelHandler === "function") {
        cancelHandler(reason);
      } else {
        queueDone();
      }
    };
    activeTask = runtimeTask;
    activePt = (next.data && next.data.pt) || "";
    activeStartedAt = Date.now();
    activeStep = "";

    const watchdogMs = watchdogMsOf(pacingOf());
    watchdog = setTimeout(() => {
      watchdog = null;
      if (doneCalled) return;
      const pt = (next.data && next.data.pt) || "未知平台";
      const min = Math.max(1, Math.round(watchdogMs / 60000));
      const message = `${pt} 超过 ${min} 分钟没有回执，已跳过以放行后续平台`;
      console.warn(`[watchdog] ${message}`);
      // 先试着让发布器自己收尾，它没有取消入口时再直接回执
      try {
        if (typeof cancelHandler === "function") cancelHandler("watchdog");
      } catch (_) {}
      try {
        next.transport.reply("puppeteerFile-done", {
          ...next.data,
          status: false,
          message,
        });
      } catch (_) {}
      queueDone();
    }, watchdogMs);

    runTask(runtimeTask, queueDone);
  };

  /** 包一层 transport，从发布回执里读出成败来驱动熔断 */
  const watchTransport = (transport, data, item) => ({
    reply(channel, ...args) {
      // 发布器上报的步骤进度：转成应用内通道，让「发布队列」页能显示当前动作
      if (channel === "puppeteerFile-progress") {
        const payload = args[0] || {};
        activeStep = payload.step || payload.message || "";
        notifyProgress({
          type: "step",
          platform: payload.pt || "",
          step: activeStep,
          awaitingHuman: !!payload.awaitingHuman,
        });
      }
      if (channel === "puppeteerFile-done") {
        const outcome = outcomeOfReply(args[0]);
        if (item && !item.outcome) item.outcome = outcome;
        if (outcome === "success") {
          breaker.success();
        } else if (outcome === "failure") {
          const msg = (args[0] && args[0].message) || "";
          if (breaker.failure(msg)) {
            console.warn(`[breaker] ${breaker.reason}`);
            clearGapTimer();
            if (pendingDuringGap) {
              taskQueue.unshift(pendingDuringGap);
              pendingDuringGap = null;
              taskBusy = false;
            }
          }
        }
      }
      return transport.reply(channel, ...args);
    },
  });

  return {
    enqueueTask(data, transport, userOnFinish) {
      const item = { data, userOnFinish, outcome: "" };
      item.transport = watchTransport(transport, data, item);
      taskQueue.push(item);
      processNextTask();
    },
    /** 熔断状态，供界面显示「熔断 0 / 2」 */
    breakerSnapshot() {
      return breaker.snapshot();
    },
    resetBreaker() {
      breaker.reset();
    },
    cancelPuppeteerTasks(reason = "上传任务已主动中断") {
      clearGapTimer();
      const queued = taskQueue.length;
      taskQueue.splice(0, taskQueue.length);

      // 卡在间隔等待里的那一个：直接回执并释放队列
      let waiting = 0;
      if (pendingDuringGap) {
        waiting = 1;
        const item = pendingDuringGap;
        pendingDuringGap = null;
        try {
          item.transport.reply("puppeteerFile-done", {
            ...item.data,
            status: false,
            skipped: true,
            message: reason,
          });
        } catch (_) {}
        try {
          if (typeof item.userOnFinish === "function") item.userOnFinish();
        } catch (_) {}
        taskBusy = false;
      }

      const active = activeTask && taskBusy ? 1 : 0;
      if (activeTask && taskBusy) {
        activeTask.cancel(reason);
      }
      return {
        active,
        queued: queued + waiting,
        total: active + queued + waiting,
      };
    },
    getQueueSize() {
      return taskQueue.length;
    },
    /** 当前正在执行 / 正在等间隔的快照，供界面区分「卡住」与「按风控等待」 */
    runningSnapshot() {
      if (pendingDuringGap) {
        return {
          phase: "gap",
          platform: (pendingDuringGap.data && pendingDuringGap.data.pt) || "",
          remainMs: Math.max(0, gapUntil - Date.now()),
        };
      }
      if (activeTask) {
        return {
          phase: "running",
          platform: activePt,
          step: activeStep,
          elapsedMs: Date.now() - activeStartedAt,
          watchdogMs: watchdogMsOf(pacingOf()),
        };
      }
      return { phase: "idle", platform: "" };
    },
    isBusy() {
      return taskBusy;
    },
  };
}

const puppeteerTaskRuntime = createPuppeteerTaskRuntime({
  getPacingConfig: readPacingConfig,
  runTask(task, queueDone) {
    doUpload(task.data, task.transport, queueDone, task);
  },
});

function enqueueTask(data, transport, userOnFinish) {
  puppeteerTaskRuntime.enqueueTask(data, transport, userOnFinish);
}

export function cancelPuppeteerTasks(reason) {
  return puppeteerTaskRuntime.cancelPuppeteerTasks(reason);
}

let openPublishWindows = new Set();

// 跟踪上一次启动的真实 Chrome 实例（串行发布，同一时刻只会有一个），
// 避免重新发布时因 userDataDir 被上一次的 Chrome 锁定而打开 about:blank。
let _lastRealChromeBrowser = null;
let _lastRealChromePid = null;

export function hasActivePublishTasks() {
  return (
    puppeteerTaskRuntime.isBusy() ||
    puppeteerTaskRuntime.getQueueSize() > 0 ||
    openPublishWindows.size > 0
  );
}

/**
 * 从任务数据里取拟人化配置。缺省即开启，因为它对成功率没有副作用，
 * 出问题时每一步都会退回原生实现。
 */
function humanizeOptionsOf(data) {
  const cfg = readHumanizeConfig();
  return {
    enabled: data && data.humanize === false ? false : cfg.enabled,
    speed: (data && data.humanizeSpeed) || cfg.speed,
    mouseTrail: data && data.mouseTrail === false ? false : cfg.mouseTrail,
  };
}

function isExpectedPublishUrl(data, currentUrl) {
  if (currentUrl === data.url) return true;
  if (data && data.pt === "掘金") {
    try {
      const current = new URL(currentUrl);
      const expected = new URL(data.url);
      return (
        current.origin === expected.origin &&
        current.pathname.indexOf("/editor/drafts") === 0
      );
    } catch (_) {
      return (
        String(currentUrl || "").indexOf("https://juejin.cn/editor/drafts") ===
        0
      );
    }
  }
  // 百家号上传页 baidu 经常追加/重排 query（app_id、登录态参数等），strict === 会一直
  // 走 URL 不匹配的重试关窗分支，导致 bjh handler 一次都进不去、日志也不会出现。
  // 改成 origin + /builder/rc/edit 前缀匹配。
  if (data && data.pt === "百家号") {
    try {
      const current = new URL(currentUrl);
      const expected = new URL(data.url);
      return (
        current.origin === expected.origin &&
        current.pathname.indexOf("/builder/rc/edit") === 0
      );
    } catch (_) {
      return (
        String(currentUrl || "").indexOf(
          "https://baijiahao.baidu.com/builder/rc/edit"
        ) === 0
      );
    }
  }
  if (data && data.pt === "番茄视频") {
    try {
      const current = new URL(currentUrl);
      const expected = new URL(data.url);
      return (
        current.origin === expected.origin &&
        current.pathname.indexOf("/fqvideo/home/publish-video") === 0
      );
    } catch (_) {
      return (
        String(currentUrl || "").indexOf(
          "https://pugc.yueduwuxian.com/fqvideo/home/publish-video"
        ) === 0
      );
    }
  }
  if (data && data.pt === "番茄视频状态") {
    try {
      const current = new URL(currentUrl);
      return (
        current.origin === "https://pugc.yueduwuxian.com" &&
        current.pathname.indexOf("/fqvideo/home/video-list") === 0
      );
    } catch (_) {
      return (
        String(currentUrl || "").indexOf(
          "https://pugc.yueduwuxian.com/fqvideo/home/video-list"
        ) === 0
      );
    }
  }
  return false;
}

/**
 * 注册渲染进程 `puppeteerFile` IPC，与历史行为一致
 */
export function registerPuppeteerIpc() {
  ipcMain.on("puppeteerFile", async (event, args) => {
    enqueueTask(args, createIpcTransport(event));
  });
  // 发布队列的整体状态，供「发布队列」页轮询
  ipcMain.handle("publish:queueStatus", async () => ({
    busy: puppeteerTaskRuntime.isBusy(),
    queued: puppeteerTaskRuntime.getQueueSize(),
    breaker: puppeteerTaskRuntime.breakerSnapshot(),
    running: puppeteerTaskRuntime.runningSnapshot(),
  }));
  ipcMain.handle("publish:resetBreaker", async () => {
    puppeteerTaskRuntime.resetBreaker();
    return { ok: true };
  });

  ipcMain.on("puppeteerFile:cancelAll", (event, args = {}) => {
    const result = cancelPuppeteerTasks(args.reason);
    event.reply("puppeteerFile:cancelAll-done", result);
  });
}

/**
 * CLI 或其它主进程代码直接调用，与 IPC 共用同一套上传逻辑
 * @param {object} data 与 `ipcRenderer.send("puppeteerFile", data)` 相同结构
 * @param {{ reply: (channel: string, ...args: any[]) => void }} transport
 * @param {() => void} [onFinish] 任务结束时回调（如视频队列）
 */
export function runPuppeteerTask(data, transport, onFinish) {
  enqueueTask(data, transport, onFinish);
}

export function normalizePuppeteerVideoTaskData(data) {
  if (data.textType && data.textType !== "local") return data;
  const metadata = normalizeVideoMetadata(data.data, data.pt);
  data.data = {
    ...(data.data || {}),
    title: metadata.title,
    description: metadata.description,
    shortTitle: metadata.shortTitle,
    tags: metadata.tags,
    ...metadata.legacy,
  };
  return data;
}

async function doUpload(data, transport, queueDone, runtimeTask) {
  data = applyXhsConservativePublishOptions(data);
  normalizePuppeteerVideoTaskData(data);
  data.partition = data.partition.split("-")[0];
  const isXhsTask = isXhsPlatform(data.pt);
  const maxRetries = getPublishAttemptLimit(data, 5);
  let currentAttempt = 0;
  let finished = false;
  let activeBrowser = null;
  let activeWin = null;
  let autoCloseTimer = null;
  let actionCheckTimer = null;
  const retryDelay = 1000;

  const safeReply = (channel, payload) => {
    try {
      transport.reply(channel, payload);
      return true;
    } catch (err) {
      console.error(`发送 ${channel} 事件失败:`, err);
      return false;
    }
  };

  const cleanupTaskResources = () => {
    if (actionCheckTimer) {
      clearTimeout(actionCheckTimer);
      actionCheckTimer = null;
    }
    if (autoCloseTimer) {
      clearTimeout(autoCloseTimer);
      autoCloseTimer = null;
    }
    if (activeBrowser) {
      try {
        activeBrowser.disconnect();
      } catch (e) {
        console.error("兜底断开浏览器连接失败:", e);
      }
    }
    activeBrowser = null;
  };

  const finishOnce = () => {
    if (finished) return;
    finished = true;
    cleanupTaskResources();
    if (queueDone) queueDone();
  };

  const closePublishWinProgrammatically = (win) => {
    if (win && !win.isDestroyed()) {
      win._mmClosedByProgram = true;
    }
    skipCloseConfirmation(win);
    if (win && !win.isDestroyed()) win.close();
  };

  const createAttemptTransport = () => ({
    reply(channel, ...args) {
      if (finished) return false;
      const payload = args[0];
      if (
        channel === "puppeteerFile-done" &&
        payload &&
        payload.status === false
      ) {
        const err = new Error(payload.message || "平台上传失败");
        err._mmUploadFailurePayload = payload;
        throw err;
      }
      const ok =
        channel === "puppeteerFile-done" &&
        payload &&
        payload.status === true &&
        !payload.skipped;
      // 判定为「发布异常」时 status 仍是 true（回执要带上下文），但这种情况
      // 绝不能算成功去关掉浏览器——那正是需要人工到平台确认的时候。
      const reallySucceeded = ok && !payload.publishAbnormal;
      const replied = transport.reply(channel, ...args);
      if (ok) {
        taskSucceeded = reallySucceeded;
        finishOnce();
      }
      return replied;
    },
  });

  // 小红书 + 真实 Chrome 浏览器发布（替代 Electron BrowserWindow）
  let _realChromeFallback = false;
  // 本次任务是否真的发布成功，决定发布后要不要关掉真实 Chrome
  let taskSucceeded = false;

  const runRealChrome = async () => {
    if (finished) return;
    let realBrowser = null;

    // 使用独立的持久化 userDataDir：
    // - 不能用用户真实 Chrome 目录（Chrome 禁止默认目录开 remote-debugging）
    // - 不能用临时目录（每次丢失登录态）
    // - 用 app userData 下的固定目录，首次登录后 cookie 持久保存，后续发布自动复用
    // 按「工作区 × 平台」隔离：上游写死的单一 chrome-xhs-profile 会让
    // 多个账号共用同一份登录态，互相顶掉。
    const wsId = parsePartition(data.partition).workspaceId || "default";
    const chromeDataDir = path.join(
      app.getPath("userData"),
      ...chromeProfileDirName(wsId, data.pt).split("/")
    );

    try {
      // 1. 获取 Chrome 路径
      const chromePath = resolveChromePath();
      if (!chromePath) {
        console.error(
          `[real-chrome][${data.pt}] 未找到 Chrome 浏览器，回退到 Electron 窗口模式`
        );
        _realChromeFallback = true;
        return createWindowAndAttempt();
      }
      console.log(`[real-chrome][${data.pt}] 使用 Chrome:`, chromePath);

      // 2. 代理配置
      await applyAccountProxyForTask({
        partition: data.partition,
        phone: data.phone,
        pt: data.pt,
      });

      // 2.5 收拾上一次留下的 Chrome。
      //     上游直接 process.kill，会把 profile 标记成「崩溃退出」，
      //     下次启动弹恢复气泡且页面加载明显变慢甚至停在骨架屏。
      //     先尝试优雅关闭，再把退出状态和残留锁文件收拾干净。
      if (_lastRealChromeBrowser || _lastRealChromePid) {
        const how = await closePreviousChrome(
          _lastRealChromeBrowser,
          _lastRealChromePid
        );
        console.log(`[real-chrome][${data.pt}] 上一个 Chrome 处理结果: ${how}`);
        _lastRealChromePid = null;
        _lastRealChromeBrowser = null;
        if (how !== "gone") {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      markProfileCleanExit(chromeDataDir);

      // 3. 启动真实 Chrome
      //    关键：ignoreDefaultArgs: ['--enable-automation'] 去掉自动化标志，
      //    否则页面顶部会出现「Chrome 正受到自动测试软件的控制」横幅，
      //    小红书检测到后直接 401 拒绝登录态。
      realBrowser = await puppeteerCore.launch({
        executablePath: chromePath,
        headless: false,
        userDataDir: chromeDataDir,
        // --enable-automation 会让页面顶部出现「正受到自动测试软件控制」；
        // --enable-blink-features=IdleDetection 是 puppeteer 的默认参数，
        // Chrome 152 把它算作「不受支持的命令行标记」并挂出黄色横幅，
        // 等于替我们宣告这是台被改造过的浏览器，一并忽略掉。
        ignoreDefaultArgs: [
          "--enable-automation",
          "--enable-blink-features=IdleDetection",
        ],
        args: [
          // --no-sandbox / --disable-setuid-sandbox 是 Linux 专用参数，
          // 在 Windows 上只会让 Chrome 顶部弹出「您使用的是不受支持的命令行标记」
          // 横幅并降低安全性，这里按平台区分。
          ...(process.platform === "linux"
            ? ["--no-sandbox", "--disable-setuid-sandbox"]
            : []),
          // 不要加 --disable-blink-features=AutomationControlled：
          // Chrome 152 已把它列为「不受支持的命令行标记」，会在页面顶部挂出
          // 一条黄色横幅，等于主动宣告这是个被改造过的浏览器 —— 本意是藏，
          // 结果反而更显眼。navigator.webdriver 由 stealth 插件负责抹掉。
          "--no-first-run",
          "--no-default-browser-check",
        ],
        defaultViewport: { width: 1300, height: 800 },
      });

      // 4. 创建 page 并注入反检测脚本
      const page =
        (await realBrowser.pages())[0] || (await realBrowser.newPage());

      // 注入反自动化检测（在页面 JS 执行前生效）
      await page.evaluateOnNewDocument(() => {
        // 抹掉 webdriver 标记
        Object.defineProperty(navigator, "webdriver", { get: () => false });
        // 补全 window.chrome
        if (!window.chrome) window.chrome = {};
        window.chrome.runtime = window.chrome.runtime || {};
      });

      // 预先把权限置为「全部拒绝」，避免平台页面弹出定位、通知等授权气泡。
      // 发布视频不需要这些权限；气泡还会抢走焦点，干扰自动化点击。
      // 传空数组 = 不授予任何权限，浏览器直接拒绝且不再询问。
      try {
        const origin = new URL(data.url).origin;
        await realBrowser.defaultBrowserContext().overridePermissions(origin, []);
        console.log(`[real-chrome][${data.pt}] 已预置权限为拒绝: ${origin}`);
      } catch (e) {
        console.warn(
          `[real-chrome][${data.pt}] 预置权限失败（不影响发布）:`,
          (e && e.message) || e
        );
      }

      // 4.1 网络与控制台诊断。页面停在骨架屏时，JS 其实跑了、只是数据请求没回来，
      //     光看 DOM 永远查不出原因。这里把失败的请求和页面报错记下来，
      //     只监听、不拦截，发布结束即失效。
      try {
        const failed = [];
        page.on("requestfailed", (req) => {
          try {
            const url = req.url();
            if (/\.(png|jpe?g|gif|webp|svg|woff2?|ttf|css)(\?|$)/i.test(url)) {
              return; // 静态资源失败不影响功能，忽略
            }
            failed.push(
              `${req.failure() ? req.failure().errorText : "?"} ${url.slice(0, 120)}`
            );
            if (failed.length <= 8) {
              console.warn(
                `[net][${data.pt}] 请求失败: ${failed[failed.length - 1]}`
              );
            }
          } catch (_) {}
        });
        page.on("console", (msg) => {
          try {
            if (msg.type() !== "error") return;
            const text = String(msg.text() || "").slice(0, 200);
            if (!text) return;
            console.warn(`[page-console][${data.pt}] ${text}`);
          } catch (_) {}
        });
        page.on("response", (res) => {
          try {
            const st = res.status();
            if (st < 400) return;
            const url = res.url();
            if (/\.(png|jpe?g|gif|webp|svg|woff2?|ttf|css)(\?|$)/i.test(url)) return;
            console.warn(`[net][${data.pt}] HTTP ${st} ${url.slice(0, 120)}`);
          } catch (_) {}
        });
      } catch (e) {
        console.warn(
          `[real-chrome][${data.pt}] 安装网络诊断失败:`,
          (e && e.message) || e
        );
      }

      // 4.2 统一 UA。扫码登录是在 Electron 窗口里用 ptConfig[平台].useragent 完成的，
      //     真实 Chrome 这边若用自己的默认 UA，站点会看到「同一账号、不同 UA」，
      //     判定为换设备，cookie 带过去了也照样要求重新登录。
      //     视频号尤其明显 —— 它的 UA 是微信内置浏览器的。
      if (data.useragent) {
        try {
          await page.setUserAgent(data.useragent);
          console.log(`[real-chrome][${data.pt}] 已对齐 UA`);
        } catch (e) {
          console.warn(
            `[real-chrome][${data.pt}] 设置 UA 失败:`,
            (e && e.message) || e
          );
        }
      }

      // 4.5 把 Electron 扫码窗口里的登录态搬进来。
      //     不做这一步的话，Chrome 每次都是全新未登录的浏览器，一打开就跳到
      //     平台登录页 —— 而登录页恰恰是平台风控最严的地方。
      //     必须在导航之前注入，否则服务端会下发 Set-Cookie 把它覆盖掉。
      try {
        await bridgeLoginState(page, data.partition, data.pt);
      } catch (e) {
        console.warn(
          `[cookie-bridge] ${data.pt} 桥接登录态失败，继续按未登录处理:`,
          (e && e.message) || e
        );
      }

      // 5. 导航到发布页。
      //    这里【绝不能】让超时抛出去：未登录的 profile 上，平台首页经常长时间
      //    挂起不 commit，一抛错就直接结束任务，用户永远等不到「请登录」的提示，
      //    表现就是「Chrome 开着一个空白页，什么都没发生」。
      //    超时就当作「还没到发布页」，交给下面的登录轮询处理。
      console.log(`[real-chrome][${data.pt}] 导航到发布页:`, data.url);
      // 平台首页资源多，domcontentloaded 常常迟迟不来，但地址其实早就到位了。
      // 这里一边导航一边轮询地址：到了发布页就立刻往下走，不白等满 30 秒。
      // 抖音创作页实测经常超过 30 秒才 commit，30 秒的上限会把正常加载判成失败。
      const NAV_TIMEOUT_MS = 60000;
      // 首次导航偶发被对端掐断（ERR_CONNECTION_CLOSED），重试一次通常就好。
      // 没有重试时，代码会把「页面没打开」误判成「未登录」，弹窗叫用户登录，
      // 再干等 5 分钟——用户看到的就是一个打不开的错误页配一句请登录。
      const NAV_ATTEMPTS = 3;
      const attemptNavigation = async () => {
      const navigation = page
        .goto(data.url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS })
        .catch((navErr) => {
          console.warn(
            `[real-chrome][${data.pt}] 导航未在 ${NAV_TIMEOUT_MS / 1000} 秒内完成（${
              (navErr && navErr.message) || navErr
            }），改为按当前地址判断`
          );
        });
      const urlSettled = (async () => {
        const deadline = Date.now() + NAV_TIMEOUT_MS;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 500));
          if (finished) return;
          let u = "";
          try {
            u = String(page.url() || "");
          } catch (_) {
            return;
          }
          if (!isOnPublishPage(data.pt, u)) continue;

          // 光看地址不够：浏览器发起的导航会立刻把目标地址显示出来，
          // 此时文档可能一个节点都还没有。必须确认页面真的渲染出内容了，
          // 否则会把一个空页面交给发布器，它只会安静地卡在等选择器。
          let ready = false;
          try {
            ready = await page.evaluate(
              "(function(){return document.readyState !== 'loading'" +
                " && !!document.body && document.body.children.length > 3;})()"
            );
          } catch (_) {
            continue;
          }
          if (!ready) continue;

          console.log(
            `[real-chrome][${data.pt}] 地址已到发布页且内容已渲染，不再等待其余资源`
          );
          return;
        }
      })();
      await Promise.race([navigation, urlSettled]);
      };

      for (let attempt = 1; attempt <= NAV_ATTEMPTS; attempt += 1) {
        if (attempt > 1) {
          console.warn(
            `[real-chrome][${data.pt}] 页面未加载出来，第 ${attempt} 次重试导航`
          );
          await new Promise((r) => setTimeout(r, 2000));
        }
        await attemptNavigation();
        if (finished) return;
        let u = "";
        try {
          u = String(page.url() || "");
        } catch (_) {}
        // 只有「压根没加载出来」才值得重试。落到登录页或其他页面都是有效结果，
        // 交给下面的登录判断，不该再重来一次。
        const blank = !u || u === "about:blank" || /^chrome-error:/.test(u);
        if (!blank) break;
      }

      // 诊断：Chrome 里到底开了几个标签、分别在哪
      try {
        const all = await realBrowser.pages();
        console.log(
          `[real-chrome][${data.pt}] 标签数=${all.length} 当前页=${page.url()}`
        );
      } catch (_) {}

      // 6. 检测登录状态：如果被重定向到登录页，提示用户登录
      const LOGIN_WAIT_TIMEOUT = 5 * 60 * 1000;
      const LOGIN_CHECK_INTERVAL = 2000;
      const onPublishPage = (url) => isOnPublishPage(data.pt, url);

      let currentUrl = page.url();

      // 页面压根没加载出来（空白页或 Chrome 错误页）和「被重定向到登录页」是
      // 两回事。原先不加区分，一律当成未登录，于是用户面对一个打不开的错误页，
      // 却收到一句「请登录」，然后干等 5 分钟。
      const pageBlank =
        !currentUrl ||
        currentUrl === "about:blank" ||
        /^chrome-error:/.test(currentUrl);
      if (pageBlank && !onPublishPage(currentUrl)) {
        console.error(
          `[real-chrome][${data.pt}] 重试 ${NAV_ATTEMPTS} 次后页面仍未加载，当前 URL: ${currentUrl}`
        );
        await captureFailureScene({
          page,
          platform: data.pt,
          reason: "发布页始终未能加载",
          extra: { url: data.url, attempts: NAV_ATTEMPTS },
        }).catch(() => {});
        throw new Error(
          `发布页打不开（已重试 ${NAV_ATTEMPTS} 次）。这是网络或平台侧的问题，不是登录问题；稍后重试通常即可。`
        );
      }

      if (!onPublishPage(currentUrl)) {
        console.log(
          `[real-chrome][${data.pt}] 未在发布页，可能未登录，当前 URL:`,
          currentUrl
        );

        // 弹窗提醒用户去浏览器登录
        const prompt = loginPrompt(data.pt);
        dialog
          .showMessageBox({
            type: "info",
            title: prompt.title,
            message: prompt.message,
            detail: prompt.detail,
            buttons: ["知道了"],
            noLink: true,
          })
          .catch(() => {});

        // 轮询等待用户登录
        const loginStartTime = Date.now();
        let loggedIn = false;
        while (Date.now() - loginStartTime < LOGIN_WAIT_TIMEOUT) {
          await new Promise((r) => setTimeout(r, LOGIN_CHECK_INTERVAL));
          if (finished) return;
          try {
            currentUrl = page.url();
          } catch (_) {
            continue;
          }
          if (onPublishPage(currentUrl)) {
            loggedIn = true;
            console.log(`[real-chrome][${data.pt}] 用户已登录，到达发布页`);
            break;
          }
          // 登录后到了创作者中心但不在发布页，帮用户跳转
          if (isLoggedInElsewhere(data.pt, currentUrl)) {
            console.log(`[real-chrome][${data.pt}] 已登录，自动跳转到发布页`);
            try {
              await page.goto(data.url, {
                waitUntil: "domcontentloaded",
                timeout: 30000,
              });
              if (onPublishPage(page.url())) {
                loggedIn = true;
                break;
              }
            } catch (_) {}
          }
        }
        if (!loggedIn) {
          throw new Error("等待登录超时（5 分钟），请登录后重试");
        }
        await new Promise((r) => setTimeout(r, 2000));
      } else {
        console.log(`[real-chrome][${data.pt}] 浏览器已登录，直接发布`);
      }

      // 7. 执行发布
      const handler = getChromeHandler(data.pt);
      if (!handler) {
        throw new Error(`平台 ${data.pt} 暂不支持真实浏览器发布`);
      }
      await handler(
        humanizePage(page, humanizeOptionsOf(data)),
        data,
        realBrowser,
        createAttemptTransport()
      );
    } catch (err) {
      console.error(`[real-chrome][${data.pt}] 真实浏览器发布失败:`, err?.message || err);
      safeReply("puppeteerFile-done", {
        ...data,
        status: false,
        message: `真实浏览器发布失败: ${err?.message || err}`,
      });
      finishOnce();
    } finally {
      if (realBrowser) {
        // 只有「发布成功」且用户勾了发布后关窗时才关。失败、跳过、结果未确认
        // 一律保留窗口 —— 那恰恰是需要打开看一眼或手动补完的时候。
        const shouldClose =
          data.closeWindowAfterPublish === true && taskSucceeded;

        if (shouldClose) {
          // 必须优雅关闭。强杀会把 profile 的退出状态弄脏，下次启动 Chrome
          // 会挂出「未正确关闭」的恢复气泡，甚至卡在骨架屏。
          console.log(`[real-chrome][${data.pt}] 发布成功，按设置关闭浏览器`);
          try {
            await realBrowser.close();
            _lastRealChromeBrowser = null;
            _lastRealChromePid = null;
          } catch (e) {
            console.warn(
              `[real-chrome][${data.pt}] 关闭浏览器失败，改为断开连接:`,
              (e && e.message) || e
            );
            try {
              realBrowser.disconnect();
            } catch (_) {}
          }
        } else {
          // 保存 browser 引用和 Chrome 子进程 PID，下次 runRealChrome 时
          // 先杀死旧进程释放 userDataDir 的 profile 锁，避免新实例打开 about:blank。
          // 这里只断开 puppeteer ↔ Chrome 的 DevTools 连接，不杀死 Chrome 进程，
          // 让用户可以在浏览器中手动完成操作或查看结果。
          _lastRealChromeBrowser = realBrowser;
          try {
            const proc = realBrowser.process();
            _lastRealChromePid = proc && proc.pid ? proc.pid : null;
          } catch (_) {
            _lastRealChromePid = null;
          }
          try {
            realBrowser.disconnect();
          } catch (_) {}
        }
      }
    }
  };

  const createWindowAndAttempt = async () => {
    if (finished) return;

    // 真实浏览器模式：上游只给小红书开放，这里放开到全部 5 个平台。
    // Electron 内置窗口的指纹更容易被识别，真实 Chrome 才是常态环境。
    // fallback 时跳过，避免找不到 Chrome 后无限循环。
    if (
      data.useRealBrowser &&
      supportsRealChrome(data.pt) &&
      !_realChromeFallback
    ) {
      return runRealChrome();
    }

    currentAttempt++;
    if (currentAttempt > maxRetries) {
      console.log("已达到最大重试次数，操作失败", data);
      safeReply("puppeteer-noLogin", data);
      safeReply("puppeteerFile-done", { ...data, status: false });
      finishOnce();
      return;
    }

    let browser;
    let win;
    let page;

    try {
      const proxyResult = await applyAccountProxyForTask({
        partition: data.partition,
        phone: data.phone,
        pt: data.pt,
      });
      if (proxyResult.applied) {
        console.log(
          `[proxy] 发布任务 ${data.partition} 使用代理 ${proxyResult.display}`
        );
      }

      browser = await pie.connect(app, puppeteer);
      activeBrowser = browser;
      win = new BrowserWindow({
        show: isXhsTask
          ? true
          : data.mmCliSuppressWindow
          ? false
          : data?.show ?? false,
        width: data?.width ?? 1300,
        height: data?.height ?? 800,
        title: `${data.partition} (尝试${currentAttempt}/${maxRetries})`,
        webPreferences: {
          partition: data.partition,
          nodeIntegration: false,
          contextIsolation: true,
          devTools: true,
        },
      });
      activeWin = win;
      openPublishWindows.add(win);
      page = await pie.getPage(browser, win);

      // 注入反自动化检测脚本（在页面 JS 执行前生效）
      // 解决小红书等平台判定 Electron 为 "AI 自动化" 的问题
      await page.evaluateOnNewDocument(() => {
        // 1. 补全 window.chrome 对象（Electron 中缺失，正常 Chrome 有）
        if (!window.chrome) {
          window.chrome = {};
        }
        window.chrome.runtime = window.chrome.runtime || {};
        window.chrome.runtime.id =
          window.chrome.runtime.id ||
          "e" +
            Math.random().toString(36).slice(2, 11) +
            Math.random().toString(36).slice(2, 11);
        window.chrome.loadTimes =
          window.chrome.loadTimes ||
          function () {
            return {};
          };
        window.chrome.csi =
          window.chrome.csi ||
          function () {
            return {};
          };
        window.chrome.app =
          window.chrome.app ||
          function () {
            return {};
          };

        // 2. 补全 navigator.plugins（Electron 通常为空数组，正常 Chrome 有 PDF Viewer 等）
        if (!navigator.plugins || navigator.plugins.length === 0) {
          const createFakePlugin = (name, filename, desc) => {
            const plugin = {
              name,
              filename,
              description: desc,
              length: 1,
              0: { type: "application/x-google-chrome-pdf", suffixes: "pdf" },
              item() {
                return null;
              },
              namedItem() {
                return null;
              },
            };
            return plugin;
          };
          const fakePlugins = [
            createFakePlugin(
              "Chrome PDF Plugin",
              "internal-pdf-viewer",
              "Portable Document Format"
            ),
            createFakePlugin(
              "Chrome PDF Viewer",
              "mhjfbmdgcfjbbpaeojofohoefgiehjai",
              ""
            ),
            createFakePlugin("Native Client", "internal-nacl-plugin", ""),
          ];
          Object.defineProperty(navigator, "plugins", {
            get() {
              const arr = Object.create(
                fakePlugins.length === 0
                  ? Array.prototype
                  : {
                      ...Object.getPrototypeOf(fakePlugins[0]),
                      length: fakePlugins.length,
                      item(i) {
                        return fakePlugins[i] || null;
                      },
                      namedItem(name) {
                        return fakePlugins.find((p) => p.name === name) || null;
                      },
                      refresh() {},
                    }
              );
              fakePlugins.forEach((p, i) => (arr[i] = p));
              return arr;
            },
          });
          Object.defineProperty(navigator, "mimeTypes", {
            get() {
              const types = [
                {
                  type: "application/pdf",
                  suffixes: "pdf",
                  description: "Portable Document Format",
                  enabledPlugin: fakePlugins[0],
                },
                {
                  type: "text/pdf",
                  suffixes: "pdf",
                  description: "Portable Document Format",
                  enabledPlugin: fakePlugins[0],
                },
              ];
              const arr = Object.create({
                ...Object.getPrototypeOf(types[0]),
                length: types.length,
                item(i) {
                  return types[i] || null;
                },
                namedItem(name) {
                  return types.find((t) => t.type === name) || null;
                },
              });
              types.forEach((t, i) => (arr[i] = t));
              return arr;
            },
          });
        }

        // 3. 覆盖 navigator.hardwareConcurrency（Electron 可能暴露真实核心数，正常 Chrome 会模糊）
        const cp = Object.getOwnPropertyDescriptor(
          Navigator.prototype,
          "hardwareConcurrency"
        );
        if (cp && cp.configurable) {
          Object.defineProperty(navigator, "hardwareConcurrency", {
            get() {
              return 8;
            },
          });
        }

        // 4. 补全 navigator.languages 为正常中文用户设置
        const origLanguages = navigator.languages;
        if (!origLanguages || origLanguages.length === 0) {
          Object.defineProperty(navigator, "languages", {
            get() {
              return ["zh-CN", "zh", "en"];
            },
          });
        }

        // 5. 覆盖 permissions.query（Electron 返回状态与 Chrome 不一致）
        const origQuery =
          window.navigator.permissions && window.navigator.permissions.query;
        if (origQuery) {
          const origQueryFn = origQuery.bind(window.navigator.permissions);
          window.navigator.permissions.query = function (parameters) {
            if (parameters && parameters.name === "notifications") {
              return Promise.resolve({
                state: Notification.permission,
                onchange: null,
              });
            }
            return origQueryFn(parameters);
          };
        }

        // 6. 抹掉 webdriver 属性（双保险，stealth 插件也应处理了）
        Object.defineProperty(navigator, "webdriver", {
          get: () => false,
        });
      });

      // Block any window.open() calls from the publish page (e.g. Juejin OAuth popups)
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

      // 发布窗口只应停留在平台自己的 http(s) 页面上。
      // 任何自定义协议跳转（bitbrowser:// 之类）都会让 Windows 弹出「用什么应用打开」
      // 对话框、并把页面上下文打断，表现为 puppeteer 的 Runtime 调用超时。
      // 这里全程记录导航链路，并直接拦掉非 http(s) 协议。
      {
        const tag = `[nav] ${data.partition}`;
        win.webContents.on("will-navigate", (event, url) => {
          const scheme = String(url).split(":")[0].toLowerCase();
          if (scheme !== "http" && scheme !== "https") {
            event.preventDefault();
            console.warn(`${tag} 已拦截非 http(s) 跳转: ${url}`);
            return;
          }
          console.log(`${tag} will-navigate → ${url}`);
        });
        win.webContents.on("will-redirect", (event, url) => {
          console.log(`${tag} will-redirect → ${url}`);
        });
        win.webContents.on("did-navigate", (event, url) => {
          console.log(`${tag} did-navigate → ${url}`);
        });
        win.webContents.on("did-fail-load", (event, code, desc, url) => {
          console.warn(`${tag} 加载失败 ${code} ${desc} → ${url}`);
        });
      }

      // 站点在上传中常注册 beforeunload；用户主动关窗时二次确认，程序自动关窗见 skipCloseConfirmation。
      win.webContents.on("will-prevent-unload", (event) => {
        if (win._mmAllowCloseWithoutConfirm) {
          win._mmAllowCloseWithoutConfirm = false;
          event.preventDefault();
          return;
        }
        if (win.isDestroyed()) return;
        const choice = dialog.showMessageBoxSync(win, {
          type: "warning",
          title: "关闭发布窗口",
          message:
            "当前页面可能正在上传或已暂停，关闭将放弃未完成的操作。\n\n确定要关闭吗？",
          buttons: ["仍要关闭", "取消"],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        });
        if (choice === 0) {
          event.preventDefault();
        }
      });

      const AUTO_CLOSE_DELAY = UPLOAD_WINDOW_AUTO_CLOSE_MS;
      if (!isXhsTask) {
        autoCloseTimer = setTimeout(() => {
          console.log(
            `窗口 ${data.partition} 已自动关闭（${Math.round(
              AUTO_CLOSE_DELAY / 60000
            )} 分钟兜底超时）`
          );
          closePublishWinProgrammatically(win);
        }, AUTO_CLOSE_DELAY);
      }

      // 统一 UA：所有平台都强制设置 data.useragent。
      // 这一步很关键：账号管理里 <webview> 是用 ptConfig[pt].useragent（Chrome/138 桌面 UA）扫码登的，
      // 而 BrowserWindow 默认 UA 带 "Electron/x.x.x" 字样。如果发布时不改 UA，
      // 小红书 / 抖音 / 快手等站点的风控会把"同账号、不同 UA"判定为换设备，
      // cookie 即使共享也会被要求重新登录，表现就是用户看到的"重复登录"。
      // 之前的代码只在 pt 含"视频"时才 setUserAgent，是历史遗留，现在统一对齐。
      if (data.useragent) {
        if (
          win &&
          !win.isDestroyed() &&
          win.webContents &&
          !win.webContents.isDestroyed()
        ) {
          try {
            win.webContents.setUserAgent(data.useragent);
          } catch (e) {
            console.warn("win.webContents.setUserAgent 失败:", e?.message || e);
          }
        }
        try {
          await page.setUserAgent(data.useragent);
        } catch (e) {
          console.warn("page.setUserAgent 失败:", e?.message || e);
        }
      }

      if (data.pt.indexOf("视频") !== -1) {
        // 视频号原来用 page.goto + domcontentloaded，保持不变避免回归。
        await page.goto(data.url, {
          waitUntil: "domcontentloaded",
          timeout: 60000,
        });
      } else {
        await win.loadURL(data.url);
      }

      win.on("closed", () => {
        openPublishWindows.delete(win);
        if (autoCloseTimer) {
          clearTimeout(autoCloseTimer);
          autoCloseTimer = null;
        }
        try {
          if (browser) browser.disconnect();
        } catch (_) {
          // 忽略
        }
        if (activeWin === win) activeWin = null;
        if (activeBrowser === browser) activeBrowser = null;
        if (finished) return;
        const retry =
          Boolean(win._mmRetryAfterClose) && currentAttempt < maxRetries;
        if (retry) {
          setTimeout(() => {
            createWindowAndAttempt().catch((err) => {
              console.error("重试创建窗口失败:", err);
              safeReply("puppeteerFile-done", {
                ...data,
                status: false,
                message: "重试失败",
              });
              finishOnce();
            });
          }, retryDelay);
          return;
        }
        // 用户主动关窗（非程序自动关窗 / 非重试关窗）：跳过该平台，继续队列中的下一项
        const userClosed = !win._mmClosedByProgram;
        if (userClosed) {
          console.log(`用户关闭 ${data.partition} 发布窗口，跳过 ${data.pt}`);
          safeReply("puppeteerFile-done", {
            ...data,
            status: false,
            skipped: true,
            message: "用户关闭窗口，已跳过该平台的发布",
          });
          finishOnce();
          return;
        }
        if (currentAttempt >= maxRetries) {
          safeReply("puppeteer-noLogin", data);
          safeReply("puppeteerFile-done", {
            ...data,
            status: false,
            message: "窗口已关闭，任务结束",
          });
        }
        finishOnce();
      });

      actionCheckTimer = setTimeout(async () => {
        actionCheckTimer = null;
        if (finished) return;
        try {
          if (!page || typeof page.url !== "function") {
            throw new Error("页面对象不可用");
          }
          const currentUrl = page.url();
          if (isExpectedPublishUrl(data, currentUrl)) {
            const action = Type[data.pt];
            if (typeof action !== "function") {
              // pt 没注册处理器属于配置/调用方错误，重试 5 次也变不出来 handler，
              // 反而会反复打开同一个 URL，触发站点重复登录（典型例子：账号管理
              // 之前发的 pt="小红书登录" 在 Type.js 里没对应项）。直接终结任务。
              console.warn(
                `未找到平台处理器: ${data.pt}，跳过重试直接结束任务`
              );
              safeReply("puppeteerFile-done", {
                ...data,
                status: false,
                message: `未找到平台处理器: ${data.pt}`,
              });
              if (win && !win.isDestroyed())
                closePublishWinProgrammatically(win);
              finishOnce();
              return;
            }
            await action(
              humanizePage(page, humanizeOptionsOf(data)),
              data,
              win,
              createAttemptTransport(),
              finishOnce
            );
          } else {
            console.log(
              `尝试${currentAttempt} URL不匹配: ${currentUrl}，关闭窗口并重新尝试`
            );
            if (isPlatformLoginUrl(data.pt, currentUrl)) {
              const message = `${data.pt}登录状态已失效，请重新登录后再试`;
              console.error(`[auth] ${message}: ${currentUrl}`);
              safeReply("puppeteer-noLogin", {
                ...data,
                currentUrl,
                message,
              });
              finishOnce();
              if (win && !win.isDestroyed()) {
                closePublishWinProgrammatically(win);
              }
              return;
            }
            if (isXhsTask) {
              safeReply("puppeteerFile-done", {
                ...data,
                status: false,
                message: `小红书页面地址异常，已保留窗口: ${currentUrl}`,
              });
              finishOnce();
              return;
            }
            if (win && !win.isDestroyed()) {
              win._mmRetryAfterClose = true;
              closePublishWinProgrammatically(win);
            }
          }
        } catch (err) {
          if (finished) return;
          console.log(`尝试${currentAttempt}执行平台逻辑失败:`, err);
          const failurePayload = err && err._mmUploadFailurePayload;
          if (currentAttempt >= maxRetries) {
            safeReply("puppeteerFile-done", {
              ...data,
              ...failurePayload,
              status: false,
              message: (failurePayload && failurePayload.message) || "执行失败",
            });
            if (!isXhsTask && win && !win.isDestroyed())
              closePublishWinProgrammatically(win);
            finishOnce();
            return;
          }
          if (win && !win.isDestroyed()) {
            win._mmRetryAfterClose = true;
            closePublishWinProgrammatically(win);
          }
        }
      }, 3000);
    } catch (error) {
      const proxyConfigError =
        error && /代理/.test(String(error.message || error));
      if (proxyConfigError) {
        console.log(`尝试${currentAttempt}代理配置错误:`, error);
        safeReply("puppeteerFile-done", {
          ...data,
          status: false,
          message: error.message || "代理配置错误",
        });
        finishOnce();
        return;
      }
      console.log(`尝试${currentAttempt}发生错误:`, error);
      if (isXhsTask) {
        safeReply("puppeteerFile-done", {
          ...data,
          status: false,
          message: error.message || "小红书任务异常，已保留窗口",
        });
        finishOnce();
        return;
      }
      if (win && !win.isDestroyed()) {
        win._mmRetryAfterClose = true;
        closePublishWinProgrammatically(win);
      }
      if (browser) browser.disconnect();
      if (finished) return;
      setTimeout(() => {
        createWindowAndAttempt().catch((err) => {
          console.error("重试创建窗口失败:", err);
          safeReply("puppeteerFile-done", {
            ...data,
            status: false,
            message: "重试失败",
          });
          finishOnce();
        });
      }, retryDelay);
    }
  };

  if (runtimeTask && typeof runtimeTask.setCancelHandler === "function") {
    runtimeTask.setCancelHandler((reason) => {
      if (finished) return;
      const message = reason || "上传任务已主动中断";
      safeReply("puppeteerFile-done", {
        ...data,
        status: false,
        interrupted: true,
        message,
      });
      if (activeWin && !activeWin.isDestroyed()) {
        closePublishWinProgrammatically(activeWin);
      }
      finishOnce();
    });
  }

  setTimeout(() => {
    createWindowAndAttempt().catch((err) => {
      console.error("首次创建窗口失败:", err);
      safeReply("puppeteerFile-done", {
        ...data,
        status: false,
        message: "创建窗口失败",
      });
      finishOnce();
    });
  }, retryDelay);
}

/** @deprecated 使用 registerPuppeteerIpc */
export default function upFile() {
  registerPuppeteerIpc();
}
