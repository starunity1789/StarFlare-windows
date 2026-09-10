import {
  ipcMain,
  dialog,
  BrowserWindow,
  app as electronApp,
  shell,
} from "electron";
import { spawn } from "child_process";
import { probeChromeLaunch } from "./chromeLaunch";
import Server from "../server/index";

import { winURL } from "../config/StaticPath";
import downloadFile from "./downloadFile";
import { registerPuppeteerIpc } from "./puppeteerFile";
import { registerScheduledPublishIpc } from "./scheduledPublish";
import { registerSphWindowProductsIpc } from "./sphWindowProducts";
import { createLaunchInstallerHandler } from "./launchInstaller";
import { pickReleaseInstaller } from "./pickReleaseInstaller";
import { applyAccountProxyForTask } from "./proxyConfig";
import {
  closeOtherAccountLoginWindows,
  getAccountLoginWindowByPartition,
  registerAccountLoginWindow,
} from "./accountLoginWindowManager";

const https = require("https");
const version = require("../../../package.json").version;
console.log(version, "-------");
import fs from "fs";
import path from "path";
import xlsx from "xlsx";
import { getApiToken } from "../server/apiToken";
import {
  UPDATE_API_HOST,
  UPDATE_USER_AGENT,
  UPDATE_LATEST_PATH,
  UPDATE_LIST_PATH,
} from "../../shared/updateSource";
// 获取自己仓库的 Release 信息。公开仓库可匿名调用，无需 token，
// 免得把可写凭据打进客户端。
function requestReleaseJson(path, fallback) {
  return new Promise((resolve) => {
    const options = {
      hostname: UPDATE_API_HOST,
      path,
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": UPDATE_USER_AGENT,
      },
    };

    const req = https.request(options, (res) => {
      let data = "";

      res.on("data", (chunk) => {
        data += chunk;
      });

      res.on("end", () => {
        if (res.statusCode !== 200) {
          // 仓库还没有任何 Release 时是 404 —— 当作「没有新版」，
          // 这是安全的失败方向
          console.warn(`更新接口 ${path} 返回 ${res.statusCode}，跳过解析`);
          resolve(fallback);
          return;
        }
        try {
          resolve(JSON.parse(data));
        } catch (error) {
          console.warn("更新接口响应非 JSON，跳过:", data.slice(0, 80));
          resolve(fallback);
        }
      });
    });

    req.on("error", (error) => {
      console.error("Error fetching releases:", error);
      resolve(fallback);
    });

    req.end();
  });
}

// Release 结果缓存 1 小时：GitHub 匿名调用每小时 60 次，别浪费在重复检查上
let _releaseCache = null;
let _releaseCacheAt = 0;
const RELEASE_CACHE_TTL_MS = 60 * 60 * 1000;

async function getLatestRelease() {
  if (
    _releaseCache !== null &&
    Date.now() - _releaseCacheAt < RELEASE_CACHE_TTL_MS
  ) {
    return _releaseCache;
  }
  const latest = await requestReleaseJson(UPDATE_LATEST_PATH, null);
  if (latest && latest.id) {
    _releaseCache = latest;
    _releaseCacheAt = Date.now();
    return latest;
  }

  const list = await requestReleaseJson(UPDATE_LIST_PATH, []);
  const result = Array.isArray(list) && list.length > 0 ? list[0] : null;
  if (result) {
    _releaseCache = result;
    _releaseCacheAt = Date.now();
  }
  return result;
}

/** 解析 v0.9.7 / 0.9.7 为可比较的数字（按段比较，避免 0.9.10 与 parseInt 拼接错误） */
function compareSemver(remoteRaw, localRaw) {
  const norm = (s) =>
    String(s || "")
      .replace(/^v/i, "")
      .trim()
      .split(".")
      .map((x) => parseInt(x, 10) || 0);
  const a = norm(remoteRaw);
  const b = norm(localRaw);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const da = a[i] || 0;
    const db = b[i] || 0;
    if (da !== db) {
      return da > db ? 1 : -1;
    }
  }
  return 0;
}

export default {
  async Mainfunc(IsUseSysTitle) {
    // Always register the check-for-updates handler first
    ipcMain.handle("check-for-updates", async (event) => {
      const lastData = await getLatestRelease();
      if (!lastData) {
        return { hasUpdate: false };
      }
      const remoteVer =
        (lastData.tag_name && String(lastData.tag_name).replace(/^v/i, "")) ||
        (lastData.name && String(lastData.name).replace(/^v/i, ""));
      console.log(lastData, remoteVer, "remoteVer", version);
      const cmp = compareSemver(remoteVer, version);
      const assets = lastData.assets || [];

      const installer = pickReleaseInstaller(assets, {
        translated: Boolean(electronApp.runningUnderARM64Translation),
      });
      const downloadURL = installer && installer.browser_download_url;
      console.log(downloadURL, "downloadURL", assets);
      console.log(cmp, "cmp");
      if (downloadURL && cmp > 0) {
        downloadFile.download(
          BrowserWindow.fromWebContents(event.sender),
          downloadURL
        );
      }
      return {
        hasUpdate: Boolean(downloadURL && cmp > 0),
      };
    });

    // 先启动安装包再退出应用，避免安装器处理正在运行的主程序时失败。
    ipcMain.handle(
      "launch-installer",
      createLaunchInstallerHandler({
        platform: process.platform,
        spawn,
        shell,
        electronApp,
      })
    );

    // puppeteerFile 上传文件发布，获取登录状态
    registerPuppeteerIpc();
    registerScheduledPublishIpc();
    registerSphWindowProductsIpc(ipcMain);

    // 通用的渲染进程 → 主进程日志透传通道，方便把 webview / Vue 里
    // 不开 DevTools 就看不到的输出，直接打到「主程序日志」那个终端面板。
    // 用法：ipcRenderer.send('mm-debug-log', { tag: 'xxx', payload: any })
    ipcMain.on("mm-debug-log", (_event, args) => {
      try {
        const tag = (args && args.tag) || "debug";
        const payload =
          args && Object.prototype.hasOwnProperty.call(args, "payload")
            ? args.payload
            : args;
        console.log(`[mm-debug-log][${tag}]`, payload);
      } catch (e) {
        console.log("[mm-debug-log] 打印失败:", e && e.message);
      }
    });

    // 账号登录用的独立 BrowserWindow：替代 <webview>，避免小红书等站点
    // 通过 GuestView 指纹 (websectiga / sec_poison_id / window.parent 等) 把会话标红。
    // partition 与视频管理的发布窗口完全一致 (persist:xxx<平台>)，cookie/localStorage
    // 在同一份 Electron session 里共享 —— 在这里扫码登录后，发布流程能直接复用。
    //
    // 互斥策略：同一时间只允许有一个'账号登录窗'。每次调用都会关掉其它
    // partition 的旧登录窗，避免用户切账号时桌面上堆一排登录窗口。
    ipcMain.handle("open-account-login-window", async (_event, args) => {
      const partition = args && args.partition;
      const url = args && args.url;
      const useragent = args && args.useragent;
      const title = args && args.title;
      if (!partition || !url) {
        return { ok: false, message: "partition/url 必填" };
      }

      try {
        await applyAccountProxyForTask({
          partition,
          phone: args && args.phone,
          pt: args && args.pt,
        });
      } catch (proxyErr) {
        console.warn(
          "[open-account-login-window] 应用代理失败:",
          proxyErr && proxyErr.message
        );
        return {
          ok: false,
          message: (proxyErr && proxyErr.message) || "代理配置错误",
        };
      }

      // 先处理现有账号登录窗：
      //   - 同 partition：标记为'已存在'，等会儿 focus 复用
      //   - 不同 partition：直接关掉，避免用户切账号时桌面上堆一排登录窗口
      closeOtherAccountLoginWindows(partition);
      const existingWin = getAccountLoginWindowByPartition(partition);

      if (existingWin) {
        try {
          if (existingWin.isMinimized()) existingWin.restore();
          existingWin.focus();
        } catch (_) {
          /* ignore */
        }
        return { ok: true, reused: true };
      }

      const win = new BrowserWindow({
        width: 1200,
        height: 800,
        title: `${title || "账号登录"} ${partition}`,
        autoHideMenuBar: true,
        webPreferences: {
          partition,
          nodeIntegration: false,
          contextIsolation: true,
          webviewTag: false,
          devTools: true,
        },
      });
      registerAccountLoginWindow(win, partition);

      // 跟视频管理的发布窗口保持一致：强制设置 UA 为 ptConfig[平台].useragent，
      // 不要让站点看到 Electron/x.x.x 字样；扫码登录时种下的 cookie 自然就是
      // 跟发布时同一份 UA 指纹下的。
      if (useragent) {
        try {
          win.webContents.setUserAgent(useragent);
        } catch (_) {
          /* ignore */
        }
      }

      // 弹窗页打不开（站点的二维码扫码经常会弹新页），统一拒绝 window.open，
      // 让站点退回到内嵌扫码 / 当前页跳转，避免漏跑事件监听。
      try {
        win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      } catch (_) {
        /* ignore */
      }

      // 登录页同样只应停留在平台自己的 http(s) 页面上。
      // 实测扫码登录页会尝试跳 bitbrowser:// 这类自定义协议，导致 Windows 弹出
      // 「用什么应用打开」对话框。全程记录导航链路，并拦掉非 http(s) 协议。
      try {
        const tag = `[nav-login] ${partition}`;
        win.webContents.on("will-navigate", (event, navUrl) => {
          const scheme = String(navUrl).split(":")[0].toLowerCase();
          if (scheme !== "http" && scheme !== "https") {
            event.preventDefault();
            console.warn(`${tag} 已拦截非 http(s) 跳转: ${navUrl}`);
            return;
          }
          console.log(`${tag} will-navigate → ${navUrl}`);
        });
        win.webContents.on("will-redirect", (event, navUrl) => {
          console.log(`${tag} will-redirect → ${navUrl}`);
        });
        win.webContents.on("did-navigate", (event, navUrl) => {
          console.log(`${tag} did-navigate → ${navUrl}`);
        });
        // 自定义协议多数走这里：Electron 认不出的 scheme 会被当成外部协议
        win.webContents.on("did-fail-load", (event, code, desc, navUrl) => {
          console.warn(`${tag} 加载失败 ${code} ${desc} → ${navUrl}`);
        });
      } catch (_) {
        /* ignore */
      }

      try {
        await win.loadURL(url);
      } catch (e) {
        console.warn(
          "[open-account-login-window] loadURL 失败:",
          e && e.message
        );
      }
      return { ok: true };
    });

    // 通用的弹独立 BrowserWindow 加载任意 URL（不绑定 partition），用于
    // 反馈问卷这种"不需要登录态共享"的场景，统一替代 <webview>。
    ipcMain.handle("open-external-window", async (_event, args) => {
      const url = args && args.url;
      if (!url) return { ok: false, message: "url 必填" };
      const win = new BrowserWindow({
        width: (args && args.width) || 1000,
        height: (args && args.height) || 720,
        title: (args && args.title) || "",
        autoHideMenuBar: true,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          webviewTag: false,
          devTools: true,
        },
      });
      try {
        win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      } catch (_) {
        /* ignore */
      }
      try {
        await win.loadURL(url);
      } catch (e) {
        console.warn("[open-external-window] loadURL 失败:", e && e.message);
      }
      return { ok: true };
    });

    // 获取文件下面的文件
    ipcMain.handle("getFiles", (event, args) => {
      if (!fs.existsSync(args)) {
        return [];
      }
      console.log(args, "getFiles");
      return fs.readdirSync(args);
    });
    // 内置数据服务的访问令牌，渲染进程首次请求前取一次
    ipcMain.handle("app:apiToken", () => getApiToken());

    /**
     * 用「工作区 × 平台」对应的 Chrome profile 打开该平台的某个页面。
     *
     * 两个入口共用这一条：
     *   - 发射台 → 发布页（`ptConfig[平台].upload`）
     *   - 账号中心「打开浏览器登录」→ 平台首页（`ptConfig[平台].index`）
     *
     * 登录和发布走同一个 profile，才有同一份指纹、同一份登录态。早先登录走的是
     * Electron 窗口 + 伪装 UA，既跟这里的登录态不通，又因为 Client Hints 改不掉
     * 而露出自相矛盾的指纹——见 `openLoginWindow.js` 的注释。
     *
     * 这里只负责把浏览器开到正确的身份上，不做任何页面操作——正是页面操作
     * （选择器、时序、状态判定）带来了绝大多数故障。
     * profile 必须对，否则会用错账号。
     */
    ipcMain.handle("launchpad:open", async (_event, args = {}) => {
      const wsId = String(args.wsId || "").trim();
      const pt = String(args.pt || "").trim();
      const url = String(args.url || "").trim();
      if (!wsId || !pt) return { ok: false, message: "缺少工作区或平台" };
      if (!/^https:\/\//i.test(url)) return { ok: false, message: "发布页地址无效" };
      try {
        const { getConfiguredChromePath } = await import("./chromeConfig.js");
        const chromePath = getConfiguredChromePath();
        if (!chromePath || !fs.existsSync(chromePath)) {
          return { ok: false, message: "未找到 Chrome，请在账号中心配置路径" };
        }
        const { chromeProfileDirName } = await import(
          "../../shared/workspace.js"
        );
        const profileDir = path.join(
          electronApp.getPath("userData"),
          ...chromeProfileDirName(wsId, pt).split("/")
        );
        // 上一次若非正常退出，Chrome 会挂出「未正确关闭」的恢复气泡，
        // 甚至停在骨架屏。开之前先把退出状态修好。
        try {
          const { markProfileCleanExit } = await import("./chromeProfile.js");
          markProfileCleanExit(profileDir);
        } catch (_) {}
        const child = spawn(
          chromePath,
          [
            `--user-data-dir=${profileDir}`,
            "--no-first-run",
            "--no-default-browser-check",
            url,
          ],
          { detached: true, stdio: "ignore" }
        );
        child.unref();

        // spawn 的失败是异步报出来的。不挂 'error' 监听，Node 会把它升级成
        // 主进程的未捕获异常；而不等结果就返回 ok，Chrome 压根没起来时界面
        // 照样显示「已打开」。这里给一个短暂的观察窗口，把真实结果带回去。
        const launch = await probeChromeLaunch(child);
        if (!launch.ok) {
          console.error(`[launchpad] ${pt} 启动失败: ${launch.message}`);
          return { ok: false, message: launch.message };
        }
        console.log(`[launchpad] ${pt} → ${profileDir}`);
        return { ok: true, profileDir };
      } catch (e) {
        console.error("[launchpad] 打开失败:", e);
        return { ok: false, message: (e && e.message) || String(e) };
      }
    });
    ipcMain.handle("IsUseSysTitle", async () => {
      return IsUseSysTitle;
    });
    ipcMain.handle("windows-mini", (event, args) => {
      BrowserWindow.fromWebContents(event.sender)?.minimize();
    });
    ipcMain.handle("window-max", async (event, args) => {
      if (BrowserWindow.fromWebContents(event.sender)?.isMaximized()) {
        BrowserWindow.fromWebContents(event.sender)?.unmaximize();
        return { status: false };
      } else {
        BrowserWindow.fromWebContents(event.sender)?.maximize();
        return { status: true };
      }
    });

    ipcMain.handle("window-close", (event, args) => {
      BrowserWindow.fromWebContents(event.sender)?.close();
    });
    ipcMain.handle("start-download", (event, msg) => {
      downloadFile.download(
        BrowserWindow.fromWebContents(event.sender),
        msg.downloadUrL
      );
    });

    ipcMain.handle("reset-app", () => {
      electronApp.relaunch();
      electronApp.exit();
    });
    ipcMain.handle("open-messagebox", async (event, arg) => {
      const res = await dialog.showMessageBox(
        BrowserWindow.fromWebContents(event.sender),
        {
          type: arg.type || "info",
          title: arg.title || "",
          buttons: arg.buttons || [],
          message: arg.message || "",
          noLink: arg.noLink || true,
        }
      );
      return res;
    });
    ipcMain.handle("open-errorbox", (event, arg) => {
      dialog.showErrorBox(arg.title, arg.message);
    });

    // 选择目录的函数
    ipcMain.handle("dialog:openDirectory", async (event) => {
      const result = await dialog.showOpenDialog(
        BrowserWindow.fromWebContents(event.sender),
        {
          properties: ["openDirectory"], // 选择目录
        }
      );
      return result.filePaths[0]; // 返回选中的目录路径
    });

    ipcMain.handle("fs:existsSync", async (_event, filePath) => {
      try {
        return fs.existsSync(filePath);
      } catch (_) {
        return false;
      }
    });

    ipcMain.handle("publish:downloadRemoteFile", async (_event, remoteUrl) => {
      const { resolvePublishFile } = await import("./resolvePublishFile.js");
      const resolved = await resolvePublishFile(remoteUrl);
      // 不调用 cleanup，文件留给重新发布使用
      return resolved.localPath;
    });

    // ── Chrome 浏览器路径配置 ──────────────────────────────────
    // 打开失败现场目录。渲染层拿不到 app.getPath，交给主进程直接开。
    ipcMain.handle("app:openForensics", async () => {
      const dir = path.join(electronApp.getPath("userData"), "forensics");
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch (_) {}
      const err = await shell.openPath(dir);
      return { ok: !err, dir, message: err || "" };
    });

    ipcMain.handle("chrome:getPath", async () => {
      const { getConfiguredChromePath, getChromeDisplayName } = await import(
        "./chromeConfig.js"
      );
      const chromePath = getConfiguredChromePath();
      return {
        path: chromePath,
        displayName: getChromeDisplayName(chromePath),
      };
    });

    ipcMain.handle("chrome:setPath", async (_event, chromePath) => {
      const { setConfiguredChromePath, getChromeDisplayName } = await import(
        "./chromeConfig.js"
      );
      setConfiguredChromePath(chromePath);
      return {
        path: chromePath,
        displayName: getChromeDisplayName(chromePath),
      };
    });

    ipcMain.handle("chrome:autoDetect", async () => {
      const { autoDetectChromePath, getChromeDisplayName } = await import(
        "./chromeConfig.js"
      );
      const detected = autoDetectChromePath() || "";
      return { path: detected, displayName: getChromeDisplayName(detected) };
    });

    ipcMain.handle("chrome:test", async (_event, chromePath) => {
      const { testChromePath } = await import("./chromeConfig.js");
      return await testChromePath(chromePath);
    });

    ipcMain.handle("chrome:browse", async (event) => {
      const isMac = process.platform === "darwin";
      const result = await dialog.showOpenDialog(
        BrowserWindow.fromWebContents(event.sender),
        {
          title: isMac ? "选择 Chrome 浏览器" : "选择 Chrome 浏览器可执行文件",
          // macOS 选 .app 目录；Windows/Linux 选可执行文件
          properties: isMac
            ? ["openFile", "treatPackageAsDirectory"]
            : ["openFile"],
          filters: isMac
            ? [{ name: "应用程序", extensions: ["app"] }]
            : process.platform === "win32"
            ? [{ name: "可执行文件", extensions: ["exe"] }]
            : [],
          defaultPath: isMac ? "/Applications" : undefined,
        }
      );
      if (result.canceled || !result.filePaths.length) return null;
      let selected = result.filePaths[0];
      // macOS: 用户选了 .app 包，自动解析出内部可执行文件路径
      if (isMac && selected.endsWith(".app")) {
        const { resolveAppBundleExecutable, getChromeDisplayName } =
          await import("./chromeConfig.js");
        const resolved = resolveAppBundleExecutable(selected);
        if (resolved)
          return {
            path: resolved,
            displayName: getChromeDisplayName(resolved),
          };
        return {
          path: selected,
          displayName: path.basename(selected, ".app"),
          error: "无法解析该应用的可执行文件",
        };
      }
      const { getChromeDisplayName } = await import("./chromeConfig.js");
      return { path: selected, displayName: getChromeDisplayName(selected) };
    });

    // 小红书 + 真实浏览器模式：用 puppeteer-core 启动本机 Chrome 打开登录页
    // 与发布流程共享同一个 chrome-xhs-profile userDataDir，登录态自动复用
    let _xhsRealChromeLoginBrowser = null;
    ipcMain.handle("open-xhs-real-chrome-login", async (_event, args) => {
      const url = args && args.url;
      if (!url) return { ok: false, message: "url 必填" };

      // 如果已有打开的 Chrome 实例，尝试 focus
      if (_xhsRealChromeLoginBrowser) {
        try {
          const pages = await _xhsRealChromeLoginBrowser.pages();
          if (pages && pages.length > 0) {
            await pages[0].bringToFront();
            return { ok: true, reused: true };
          }
        } catch (_) {
          // 连接已断开，清理引用
          _xhsRealChromeLoginBrowser = null;
        }
      }

      try {
        const { resolveChromePath } = await import("./chromeConfig.js");
        const chromePath = resolveChromePath();
        if (!chromePath) {
          return {
            ok: false,
            message: "未找到 Chrome 浏览器，请先在发布设置中配置 Chrome 路径",
          };
        }

        const path = await import("path");
        const chromeDataDir = path.default.join(
          electronApp.getPath("userData"),
          "chrome-xhs-profile"
        );

        const puppeteerCore = (await import("puppeteer-core")).default;
        const { addExtra } = await import("puppeteer-extra");
        const puppeteer = addExtra(puppeteerCore);

        const browser = await puppeteer.launch({
          executablePath: chromePath,
          headless: false,
          userDataDir: chromeDataDir,
          ignoreDefaultArgs: ["--enable-automation"],
          args: [
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-blink-features=AutomationControlled",
            "--no-first-run",
            "--no-default-browser-check",
          ],
          defaultViewport: null,
        });

        _xhsRealChromeLoginBrowser = browser;

        // 浏览器关闭时清理引用
        browser.on("disconnected", () => {
          if (_xhsRealChromeLoginBrowser === browser) {
            _xhsRealChromeLoginBrowser = null;
          }
        });

        const page = (await browser.pages())[0] || (await browser.newPage());

        // 注入反自动化检测
        await page.evaluateOnNewDocument(() => {
          Object.defineProperty(navigator, "webdriver", { get: () => false });
          if (!window.chrome) window.chrome = {};
          window.chrome.runtime = window.chrome.runtime || {};
        });

        await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: 60000,
        });

        // 只断开 puppeteer 连接，Chrome 窗口保留给用户操作
        browser.disconnect();
        _xhsRealChromeLoginBrowser = null;

        return { ok: true };
      } catch (err) {
        _xhsRealChromeLoginBrowser = null;
        console.error("[xhs-chrome-login] 启动失败:", err?.message || err);
        return {
          ok: false,
          message: "启动真实浏览器失败: " + (err?.message || err),
        };
      }
    });

    ipcMain.handle("dialog:openVideoFile", async (event) => {
      const result = await dialog.showOpenDialog(
        BrowserWindow.fromWebContents(event.sender),
        {
          properties: ["openFile"],
          filters: [
            {
              name: "Video",
              extensions: ["mp4", "mov", "mkv", "avi", "webm", "m4v"],
            },
          ],
        }
      );
      if (
        result.canceled ||
        !result.filePaths ||
        result.filePaths.length === 0
      ) {
        return undefined;
      }
      return result.filePaths[0];
    });

    ipcMain.handle("dialog:openArticleFile", async (event) => {
      const result = await dialog.showOpenDialog(
        BrowserWindow.fromWebContents(event.sender),
        {
          properties: ["openFile"],
          filters: [
            {
              name: "Article",
              extensions: ["md", "txt"],
            },
          ],
        }
      );
      if (
        result.canceled ||
        !result.filePaths ||
        result.filePaths.length === 0
      ) {
        return undefined;
      }
      return result.filePaths[0];
    });

    ipcMain.handle("dialog:openImageFile", async (event) => {
      const result = await dialog.showOpenDialog(
        BrowserWindow.fromWebContents(event.sender),
        {
          properties: ["openFile"],
          filters: [
            {
              name: "Image",
              extensions: ["jpg", "jpeg", "png", "webp"],
            },
          ],
        }
      );
      if (
        result.canceled ||
        !result.filePaths ||
        result.filePaths.length === 0
      ) {
        return undefined;
      }
      return result.filePaths[0];
    });

    ipcMain.handle("dialog:openBatchDir", async (event) => {
      const result = await dialog.showOpenDialog(
        BrowserWindow.fromWebContents(event.sender),
        { properties: ["openDirectory"] }
      );
      if (result.canceled || !result.filePaths || result.filePaths.length === 0)
        return null;
      return result.filePaths[0];
    });

    ipcMain.handle("dialog:openBatchXlsx", async (event) => {
      const result = await dialog.showOpenDialog(
        BrowserWindow.fromWebContents(event.sender),
        {
          properties: ["openFile"],
          filters: [{ name: "Excel", extensions: ["xlsx", "xls"] }],
        }
      );
      if (result.canceled || !result.filePaths || result.filePaths.length === 0)
        return null;
      const filePath = result.filePaths[0];
      try {
        const workbook = xlsx.readFile(filePath);
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        const rows = xlsx.utils.sheet_to_json(sheet, { defval: "" });
        // 清洗 xlsx 单元格：去 BOM / 零宽 / NBSP / 换行 / 前后空白。
        // trim() 处理不了 ﻿ / ​ /  ，这些是从网页复制单元格最常踩的坑。
        const cleanCell = (v) =>
          String(v || "")
            .replace(/[﻿​‌‍ ]/g, "")
            .replace(/[\r\n\t]/g, "")
            .trim();
        // Normalize: support Chinese and semantic English column headers.
        // 列头本身也可能带不可见字符，做一份归一化映射。
        const normalizedRows = rows
          .map((row) => {
            const map = {};
            Object.keys(row).forEach((k) => {
              const key = cleanCell(k).toLowerCase();
              map[key] = row[k];
            });
            return {
              fileName: cleanCell(
                map["文件名"] != null
                  ? map["文件名"]
                  : map["filename"] != null
                  ? map["filename"]
                  : map["file"] || ""
              ),
              title: cleanCell(
                map["标题"] != null ? map["标题"] : map["title"] || ""
              ),
              description: cleanCell(
                map["简介"] != null
                  ? map["简介"]
                  : map["description"] != null
                  ? map["description"]
                  : ""
              ),
              shortTitle: cleanCell(
                map["视频号短标题"] != null
                  ? map["视频号短标题"]
                  : map["shorttitle"] != null
                  ? map["shorttitle"]
                  : ""
              ),
              tags: cleanCell(
                map["标签"] != null ? map["标签"] : map["tags"] || ""
              ),
            };
          })
          .filter((r) => r.fileName);
        return normalizedRows;
      } catch (e) {
        return { error: e && e.message ? e.message : String(e) };
      }
    });

    // 校验 + 解析批量发布的真实文件路径：
    // - 拼 dirPath + fileName
    // - 如果 fileName 没带后缀（或后缀对不上磁盘大小写），自动在目录里找匹配
    // - 返回每条 { fileName, resolvedPath, exists, matchedFileName }
    ipcMain.handle("resolveBatchFiles", async (event, payload) => {
      try {
        const dirPath = payload && payload.dirPath;
        const fileNames = (payload && payload.fileNames) || [];
        if (!dirPath) return { error: "缺少目录路径" };
        if (!fs.existsSync(dirPath)) return { error: "目录不存在: " + dirPath };
        const dirEntries = fs.readdirSync(dirPath);
        // 建立 normalize 后的索引：忽略大小写 + 去不可见字符 -> 实际文件名
        const norm = (s) =>
          String(s || "")
            .replace(/[﻿​‌‍ ]/g, "")
            .replace(/[\r\n\t]/g, "")
            .trim()
            .toLowerCase();
        const indexByName = new Map(); // 全名（含扩展名）
        const indexByStem = new Map(); // 仅文件名主干（不含扩展名）
        dirEntries.forEach((entry) => {
          indexByName.set(norm(entry), entry);
          const stem = entry.replace(/\.[^/.]+$/, "");
          if (!indexByStem.has(norm(stem))) {
            indexByStem.set(norm(stem), entry);
          }
        });
        const results = fileNames.map((rawName) => {
          const fileName = norm(rawName);
          let matched = null;
          if (indexByName.has(fileName)) {
            matched = indexByName.get(fileName);
          } else if (indexByStem.has(fileName)) {
            // 用户在 xlsx 里只写了文件名主干，自动补磁盘上的真实后缀
            matched = indexByStem.get(fileName);
          } else {
            // 退一步：xlsx 里写了 stem.mp4 但磁盘是 stem.MP4 / stem.mov 之类
            const stem = norm(String(rawName).replace(/\.[^/.]+$/, ""));
            if (indexByStem.has(stem)) {
              matched = indexByStem.get(stem);
            }
          }
          if (matched) {
            return {
              fileName: rawName,
              matchedFileName: matched,
              resolvedPath: path.join(dirPath, matched),
              exists: true,
            };
          }
          return {
            fileName: rawName,
            matchedFileName: "",
            resolvedPath: path.join(dirPath, rawName),
            exists: false,
          };
        });
        return { ok: true, results };
      } catch (e) {
        return { error: e && e.message ? e.message : String(e) };
      }
    });

    ipcMain.handle("dialog:downloadBatchTemplate", async () => {
      try {
        const workbook = xlsx.utils.book_new();
        const wsData = [
          ["文件名", "标题", "简介", "标签", "视频号短标题"],
          [
            "第01集.mp4",
            "精彩短剧第一集",
            "第一集剧情简介",
            "短剧,影视,追剧",
            "短剧第一集精彩看点",
          ],
          [
            "第02集.mp4",
            "精彩短剧第二集",
            "第二集剧情简介",
            "短剧,影视,追剧",
            "短剧第二集精彩看点",
          ],
        ];
        const ws = xlsx.utils.aoa_to_sheet(wsData);
        xlsx.utils.book_append_sheet(workbook, ws, "Sheet1");
        const downloadsDir = electronApp.getPath("downloads");
        const outPath = path.join(downloadsDir, "batch-publish-template.xlsx");
        xlsx.writeFile(workbook, outPath);
        shell.openPath(outPath);
        return { ok: true, path: outPath };
      } catch (e) {
        return { ok: false, error: e && e.message ? e.message : String(e) };
      }
    });

    ipcMain.handle("statr-server", async () => {
      try {
        const serveStatus = await Server.StatrServer();
        return serveStatus;
      } catch (error) {
        dialog.showErrorBox("错误", error);
      }
    });
    ipcMain.handle("stop-server", async (event, arg) => {
      try {
        const serveStatus = await Server.StopServer();
        return serveStatus;
      } catch (error) {
        // dialog.showErrorBox("错误", error);
      }
    });
    let childWin = null;
    let cidArray = [];
    ipcMain.handle("open-win", (event, arg) => {
      let cidJson = { id: null, url: "" };
      let data = cidArray.filter((currentValue) => {
        if (currentValue.url === arg.url) {
          return currentValue;
        }
      });
      if (data.length > 0) {
        //获取当前窗口
        let currentWindow = BrowserWindow.fromId(data[0].id);
        //聚焦窗口
        currentWindow.focus();
      } else {
        //获取主窗口ID
        let parentID = event.sender.id;
        //创建窗口
        childWin = new BrowserWindow({
          width: arg?.width || 842,
          height: arg?.height || 595,
          //width 和 height 将设置为 web 页面的尺寸(译注: 不包含边框), 这意味着窗口的实际尺寸将包括窗口边框的大小，稍微会大一点。
          useContentSize: true,
          //自动隐藏菜单栏，除非按了Alt键。
          autoHideMenuBar: true,
          //窗口大小是否可调整
          resizable: arg?.resizable ?? false,
          //窗口的最小高度
          minWidth: arg?.minWidth || 842,
          show: arg?.show ?? false,
          //窗口透明度
          opacity: arg?.opacity || 1.0,
          //当前窗口的父窗口ID
          parent: parentID,
          frame: IsUseSysTitle,
          webPreferences: {
            nodeIntegration: true,
            webSecurity: false,
            allowRunningInsecureContent: true,
            //使用webview标签 必须开启
            webviewTag: arg?.webview ?? false,
            // 如果是开发模式可以使用devTools
            devTools: process.env.NODE_ENV === "development",
            // 在macos中启用橡皮动画
            scrollBounce: process.platform === "darwin",
            // 临时修复打开新窗口报错
            contextIsolation: false,
          },
        });

        childWin.loadURL(winURL + `#${arg.url}`);
        cidJson.id = childWin?.id;
        cidJson.url = arg.url;
        cidArray.push(cidJson);
        childWin.webContents.once("dom-ready", () => {
          childWin.show();
          childWin.webContents.send("send-data", arg.sendData);
          if (arg.IsPay) {
            // 检查支付时候自动关闭小窗口
            const testUrl = setInterval(() => {
              const Url = childWin.webContents.getURL();
              if (Url.includes(arg.PayUrl)) {
                childWin.close();
              }
            }, 1200);
            childWin.on("close", () => {
              clearInterval(testUrl);
            });
          }
        });
        childWin.on("closed", () => {
          childWin = null;
          let index = cidArray.indexOf(cidJson);
          if (index > -1) {
            cidArray.splice(index, 1);
          }
        });
      }
      childWin.on("maximize", () => {
        if (cidJson.id != null) {
          BrowserWindow.fromId(cidJson.id).webContents.send("w-max", true);
        }
      });
      childWin.on("unmaximize", () => {
        if (cidJson.id != null) {
          BrowserWindow.fromId(cidJson.id).webContents.send("w-max", false);
        }
      });
    });
  },
};
