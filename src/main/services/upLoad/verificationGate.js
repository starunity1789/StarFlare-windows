"use strict";

/**
 * 人工验证闸门。
 *
 * 平台在点击发布后经常弹出「接收短信验证码」「人脸识别」「安全验证」这类要求，
 * 人正在手机上收验证码的时候，页面地址当然不会变。
 * 上游只等 5 秒就判定「发布异常」，于是把一次正在进行的发布记成失败，
 * 还会连带触发熔断。
 *
 * 这里在判定异常之前先看一眼页面上有没有验证界面：
 * 有的话就把等待时间放长，安静地等人做完，而不是在旁边宣布失败。
 *
 * 这是 P3「确认闸门」的雏形 —— 机器不确定的时候，交给人，并且等得起。
 */

/** 页面上出现这些字样，说明正在要求人工验证 */
const VERIFY_KEYWORDS = [
  "短信验证码",
  "接收短信",
  "验证码",
  "人脸",
  "安全验证",
  "本人操作",
  "请完成验证",
  "滑块",
  "拖动滑块",
  "身份验证",
  "扫码验证",
];

/** 出现这些字样说明只是普通提示，不算验证 */
const NEGATIVE_KEYWORDS = ["验证码已发送至", "重新获取"];

/**
 * 页面上是否正在要求人工验证。
 * 只看可见元素，避免命中隐藏在 DOM 里的模板。
 *
 * @param {import("puppeteer-core").Page} page
 * @returns {Promise<{ present: boolean, hint: string }>}
 */
export async function detectVerification(page) {
  if (!page || typeof page.evaluate !== "function") {
    return { present: false, hint: "" };
  }
  try {
    return await page.evaluate(
      (keywords, negatives) => {
        const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
        const visible = (el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return false;
          const s = window.getComputedStyle(el);
          return s.visibility !== "hidden" && s.display !== "none";
        };

        // 只在弹窗类容器里找，减少误判
        const containers = document.querySelectorAll(
          '[role="dialog"], [class*="modal"], [class*="Modal"], ' +
            '[class*="dialog"], [class*="Dialog"], [class*="captcha"], ' +
            '[class*="verify"], [class*="Verify"]'
        );
        for (const box of containers) {
          if (!visible(box)) continue;
          const text = clean(box.textContent).slice(0, 400);
          if (!text) continue;
          if (negatives.some((n) => text.includes(n) && text.length < 30)) continue;
          const hit = keywords.find((k) => text.includes(k));
          if (hit) return { present: true, hint: text.slice(0, 120) };
        }
        return { present: false, hint: "" };
      },
      VERIFY_KEYWORDS,
      NEGATIVE_KEYWORDS
    );
  } catch (_) {
    return { present: false, hint: "" };
  }
}

/**
 * 检测到人工验证时，安静地等人做完。
 *
 * 每隔一段时间看一次：地址变了（发布走通了）就返回 changed；
 * 验证界面消失且地址没变，再多等一小会儿确认；超时则返回 timeout。
 *
 * @param {object} options
 * @param {import("puppeteer-core").Page} options.page
 * @param {string} options.urlBefore
 * @param {(url: string) => boolean} options.isUrlChanged
 * @param {number} [options.maxWaitMs] 最长等待，默认 5 分钟
 * @param {number} [options.intervalMs]
 * @param {(info: object) => void} [options.onTick] 用于对外播报进度
 * @returns {Promise<"changed"|"cleared"|"timeout">}
 */
export async function waitForHumanVerification({
  page,
  urlBefore,
  isUrlChanged,
  maxWaitMs = 5 * 60 * 1000,
  intervalMs = 3000,
  onTick,
}) {
  const started = Date.now();
  let sawVerification = true;

  while (Date.now() - started < maxWaitMs) {
    await new Promise((r) => setTimeout(r, intervalMs));

    let url = "";
    try {
      url = String(page.url() || "");
    } catch (_) {
      // 页面已销毁，交回上层按原逻辑判定
      return "cleared";
    }
    if (isUrlChanged(url)) return "changed";

    const { present, hint } = await detectVerification(page);
    if (typeof onTick === "function") {
      onTick({ elapsedMs: Date.now() - started, present, hint });
    }
    if (!present && sawVerification) {
      // 验证界面刚消失：可能正在提交，多给一轮时间确认地址是否变化
      sawVerification = false;
      continue;
    }
    if (!present && !sawVerification) return "cleared";
    sawVerification = true;
  }
  return "timeout";
}
