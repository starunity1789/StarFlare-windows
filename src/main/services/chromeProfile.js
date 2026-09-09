"use strict";

/**
 * 真实 Chrome profile 的清场工作。
 *
 * 上游为了释放 userDataDir 的 profile 锁，每次发布前用 process.kill 强杀上一个
 * Chrome 进程。强杀会让 Chrome 把该 profile 标记为「崩溃退出」，下次启动时：
 *
 *   - 弹出「要恢复页面吗？Chrome 未正确关闭」气泡
 *   - profile 进入恢复态，页面加载明显变慢甚至停在骨架屏
 *
 * 以前只有小红书走真实浏览器，一天杀一次无所谓；现在 5 个平台每次发布都杀一遍，
 * profile 就一直脏着。这里在启动前把退出状态改回正常，并清掉残留的锁文件。
 */

import fs from "fs";
import path from "path";

/** Chrome 在 userDataDir 下可能存放 Preferences 的位置 */
function preferenceFiles(profileDir) {
  return [
    path.join(profileDir, "Default", "Preferences"),
    path.join(profileDir, "Preferences"),
  ];
}

/**
 * 把 profile 的退出状态改成正常，避免下次启动弹恢复气泡。
 * 任何异常都只记日志 —— 清场失败不该阻断发布。
 *
 * @param {string} profileDir userDataDir
 * @returns {{ patched: number, cleared: number }}
 */
export function markProfileCleanExit(profileDir) {
  let patched = 0;
  for (const file of preferenceFiles(profileDir)) {
    try {
      if (!fs.existsSync(file)) continue;
      const raw = fs.readFileSync(file, "utf-8");
      const json = JSON.parse(raw);
      const profile = json.profile || (json.profile = {});
      const dirty =
        profile.exit_type !== "Normal" || profile.exited_cleanly !== true;
      if (!dirty) continue;
      profile.exit_type = "Normal";
      profile.exited_cleanly = true;
      fs.writeFileSync(file, JSON.stringify(json), "utf-8");
      patched += 1;
    } catch (e) {
      console.warn(
        "[chrome-profile] 修正退出状态失败:",
        file,
        (e && e.message) || e
      );
    }
  }

  // Chrome 异常退出后残留的单实例锁，会让新实例打不开该 profile
  let cleared = 0;
  for (const name of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
    const p = path.join(profileDir, name);
    try {
      if (fs.existsSync(p) || fs.lstatSync(p)) {
        fs.rmSync(p, { force: true, recursive: false });
        cleared += 1;
      }
    } catch (_) {
      /* 不存在或是失效的符号链接，忽略 */
    }
  }

  if (patched || cleared) {
    console.log(
      `[chrome-profile] 已清场：修正退出状态 ${patched} 处，清理锁文件 ${cleared} 个`
    );
  }
  return { patched, cleared };
}

/**
 * 优雅关闭上一次留下的 Chrome。
 *
 * 先尝试 browser.close()，让 Chrome 自己写好退出状态；
 * 失败再退回 process.kill，并在之后由 markProfileCleanExit 收拾。
 *
 * @param {object|null} browser 上一次的 puppeteer Browser（可能已 disconnect）
 * @param {number|null} pid
 * @returns {Promise<"closed"|"killed"|"gone">}
 */
export async function closePreviousChrome(browser, pid) {
  if (browser) {
    try {
      if (typeof browser.isConnected === "function" && browser.isConnected()) {
        await browser.close();
        return "closed";
      }
    } catch (e) {
      console.warn(
        "[chrome-profile] 优雅关闭失败，改用结束进程:",
        (e && e.message) || e
      );
    }
  }
  if (pid) {
    try {
      process.kill(pid);
      return "killed";
    } catch (_) {
      return "gone";
    }
  }
  return "gone";
}
