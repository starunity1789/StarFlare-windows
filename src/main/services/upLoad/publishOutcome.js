import maybeClosePublishWindow from "./closeWindow.js";
import { captureFailureScene } from "../forensics.js";
import {
  detectVerification,
  waitForHumanVerification,
} from "./verificationGate.js";

/** 点击发布后等待页面跳转的时长：平台发布成功会自动跳到成功页/列表页 */
export const PUBLISH_NAVIGATE_WAIT_MS = 5000;

export const PUBLISH_ABNORMAL_MESSAGE =
  "发布异常：点击发布后页面地址未变化、也没出现成功标志，可能未真正发布，请到平台确认";

/**
 * 页面内成功标志的等待上限。
 * 连同点击后固定等待的 5 秒，成功态最迟在点击后约 15 秒内出现即可判定成功。
 */
export const IN_PAGE_SUCCESS_WAIT_MS = 10 * 1000;

/**
 * 有些平台发布成功后并不跳转，而是就地把页面换成成功态
 * （哔哩哔哩就是如此：地址始终停在 /platform/upload/video/frame/，
 * 页面上出现「稿件投递成功」）。只看地址变化会把这类平台永远误判成异常，
 * 再叠加熔断，就会因为一次误判掐掉整轮发布。
 */
async function waitInPageSuccess(page, markers, timeoutMs) {
  if (!Array.isArray(markers) || !markers.length) return false;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = await page
      .evaluate((ms) => {
        const text = document.body ? document.body.innerText || "" : "";
        return ms.some((m) => text.includes(m));
      }, markers)
      .catch(() => false);
    if (hit) return true;
    await delay(page, 1000);
  }
  return false;
}

/** 安全读取当前页面地址，页面已销毁时返回空串 */
export function readPageUrl(page) {
  try {
    if (!page || typeof page.url !== "function") return "";
    return String(page.url() || "");
  } catch (_) {
    return "";
  }
}

/** 忽略末尾斜杠等无意义差异，避免把同一地址判成已跳转 */
function normalizeUrl(url) {
  return String(url || "")
    .trim()
    .replace(/[#?]$/, "")
    .replace(/\/$/, "");
}

function delay(page, ms) {
  if (page && typeof page.waitForTimeout === "function") {
    return page.waitForTimeout(ms).catch(() => {});
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 点击发布/存草稿后统一回执：
 * 等待 5 秒，若为发布模式且页面地址没有变化（未跳成功页），
 * 视为「发布异常」上报，避免把疑似失败记成成功。
 *
 * 注意：这里始终以 status: true 上报，异常通过 publishAbnormal 标记，
 * 因为 status: false 会触发上层的自动重试，导致重复发布。
 *
 * @param {object} options
 * @param {import("puppeteer-core").Page} options.page
 * @param {object} options.data 平台任务数据
 * @param {import("electron").BrowserWindow} options.window
 * @param {{ reply: Function }} options.event
 * @param {string} options.urlBefore 点击发布前的页面地址
 * @param {boolean} [options.isDraftMode] 存草稿不跳转，跳过地址校验
 * @param {string} [options.successMessage]
 * @param {object} [options.extraPayload] 额外回执字段（如 publishMode）
 * @param {object} [options.closeWindowData] 覆盖关窗判断用的数据
 * @param {number} [options.waitMs]
 */
export async function replyPublishOutcome({
  page,
  data,
  window,
  event,
  urlBefore,
  isDraftMode = false,
  successMessage = "上传成功",
  extraPayload = {},
  closeWindowData,
  waitMs = PUBLISH_NAVIGATE_WAIT_MS,
  successMarkers = [],
  successWaitMs = IN_PAGE_SUCCESS_WAIT_MS,
}) {
  await delay(page, waitMs);

  let urlAfter = readPageUrl(page);
  const changed = (url) =>
    !!urlBefore && !!url && normalizeUrl(url) !== normalizeUrl(urlBefore);

  // 地址没变时，先看看是不是平台在要求人工验证（短信验证码 / 人脸 / 滑块）。
  // 人正在手机上收验证码，页面当然不会跳转 —— 这时候宣布「发布异常」既不准确，
  // 又会连带触发熔断。检测到验证界面就安静地等人做完。
  if (!isDraftMode && !changed(urlAfter)) {
    const { present, hint } = await detectVerification(page);
    if (present) {
      console.log(
        `[verify] ${data.pt} 平台要求人工验证，暂停判定并等待：${hint}`
      );
      try {
        event.reply("puppeteerFile-progress", {
          ...data,
          awaitingHuman: true,
          message: `${data.pt} 需要人工验证，请在窗口中完成`,
        });
      } catch (_) {}

      const result = await waitForHumanVerification({
        page,
        urlBefore,
        isUrlChanged: changed,
        onTick({ elapsedMs, present: still }) {
          if (still && elapsedMs % 30000 < 3200) {
            console.log(
              `[verify] ${data.pt} 仍在等待人工验证（已等 ${Math.round(
                elapsedMs / 1000
              )} 秒）`
            );
          }
        },
      });
      console.log(`[verify] ${data.pt} 等待结束：${result}`);
      urlAfter = readPageUrl(page);
    }
  }

  // 读不到地址（窗口已关/页面销毁）时不做异常判定，避免误报
  const urlUnchanged = !!urlBefore && !!urlAfter && !changed(urlAfter);

  // 地址没变时再看页面内有没有成功标志，别急着宣布异常
  let inPageSuccess = false;
  if (!isDraftMode && urlUnchanged && successMarkers.length) {
    inPageSuccess = await waitInPageSuccess(page, successMarkers, successWaitMs);
    if (inPageSuccess) {
      console.log(`[publish] ${data.pt} 页面内出现成功标志，判定为发布成功`);
    }
  }

  const abnormal = !isDraftMode && urlUnchanged && !inPageSuccess;

  const payload = {
    ...data,
    ...extraPayload,
    status: true,
    publishPageUrl: urlAfter,
    message: abnormal ? PUBLISH_ABNORMAL_MESSAGE : successMessage,
  };
  if (abnormal) {
    payload.publishAbnormal = true;
    payload.outcome = "publish_abnormal";
    payload.needsAttention = true;
    console.warn(
      `[publish] ${data.pt} ${PUBLISH_ABNORMAL_MESSAGE}（地址：${urlAfter}）`
    );
    // 现场只在此刻还在，页面随后可能被关闭，必须同步抓完再继续
    try {
      const dir = await captureFailureScene({
        page,
        platform: data.pt,
        reason: PUBLISH_ABNORMAL_MESSAGE,
        extra: { urlBefore, urlAfter, publishMode: data.publishMode },
      });
      if (dir) payload.forensicsDir = dir;
    } catch (e) {
      console.warn("[forensics] 取证失败:", e && e.message ? e.message : e);
    }
  }

  try {
    event.reply("puppeteerFile-done", payload);
  } catch (e) {
    console.error("发布回执发送失败:", e && e.message ? e.message : e);
  }
  maybeClosePublishWindow(closeWindowData || data, window);
}
