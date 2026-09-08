"use strict";

/**
 * 发布节奏与熔断。
 *
 * 两件事：
 *
 * 1. 平台之间插入随机间隔。单账号在同一时刻向多个平台发起上传是明显的异常
 *    信号；固定间隔同样可疑，所以每次在区间内取随机值，并把落在整点/半点
 *    附近的时刻错开。
 *
 * 2. 熔断。连续失败到阈值就停下整个队列，不再自动重试 —— 反复失败重试是
 *    风控眼里最典型的机器人特征，真人失败两次就去查原因了。
 *
 * 「等待人工确认」不是失败，不计入熔断计数。
 */

/** 默认配置，与设计稿一致 */
export const DEFAULT_PACING = {
  enabled: true,
  minGapMs: 3 * 60 * 1000,
  maxGapMs: 8 * 60 * 1000,
  avoidRoundClock: true,
  /** 整点/半点前后这个范围内视为「扎堆时刻」 */
  roundClockWindowMs: 90 * 1000,
  /** 连续失败多少次熔断 */
  breakerThreshold: 2,
};

export function normalizePacing(raw) {
  const cfg = { ...DEFAULT_PACING, ...(raw && typeof raw === "object" ? raw : {}) };
  cfg.minGapMs = Math.max(0, Number(cfg.minGapMs) || 0);
  cfg.maxGapMs = Math.max(cfg.minGapMs, Number(cfg.maxGapMs) || cfg.minGapMs);
  cfg.breakerThreshold = Math.max(0, Number(cfg.breakerThreshold) || 0);
  return cfg;
}

/**
 * 落点是否贴着整点或半点。大量账号都倾向于在整点发，扎堆本身就是特征。
 */
export function isRoundClock(timestamp, windowMs) {
  const d = new Date(timestamp);
  const msIntoHalfHour =
    (d.getMinutes() % 30) * 60000 + d.getSeconds() * 1000 + d.getMilliseconds();
  const halfHour = 30 * 60000;
  return msIntoHalfHour <= windowMs || halfHour - msIntoHalfHour <= windowMs;
}

/**
 * 算出下一个平台该等多久。
 *
 * @param {object} [config]
 * @param {number} [now] 当前时间，便于测试注入
 * @param {() => number} [random] 随机源，便于测试注入
 * @returns {number} 毫秒
 */
export function nextGapMs(config, now = Date.now(), random = Math.random) {
  const cfg = normalizePacing(config);
  if (!cfg.enabled) return 0;
  if (cfg.maxGapMs <= 0) return 0;

  let gap =
    cfg.minGapMs + Math.floor(random() * (cfg.maxGapMs - cfg.minGapMs + 1));

  if (cfg.avoidRoundClock) {
    // 最多推几次，避免极端配置下死循环
    for (let i = 0; i < 8; i++) {
      if (!isRoundClock(now + gap, cfg.roundClockWindowMs)) break;
      gap += cfg.roundClockWindowMs + Math.floor(random() * 60000);
    }
  }
  return gap;
}

/**
 * 熔断器。只数「连续」失败，成功一次就清零。
 */
export function createBreaker(config) {
  const cfg = normalizePacing(config);
  let consecutive = 0;
  let tripped = false;
  let reason = "";

  return {
    get threshold() {
      return cfg.breakerThreshold;
    },
    get consecutive() {
      return consecutive;
    },
    get tripped() {
      return tripped;
    },
    get reason() {
      return reason;
    },
    /** 一次成功 */
    success() {
      consecutive = 0;
    },
    /**
     * 一次失败。返回是否因此熔断。
     * @param {string} [message]
     */
    failure(message) {
      if (cfg.breakerThreshold <= 0) return false;
      consecutive += 1;
      if (consecutive >= cfg.breakerThreshold && !tripped) {
        tripped = true;
        reason =
          `连续 ${consecutive} 次失败，已熔断并停止后续平台。` +
          (message ? `最后一次原因：${message}` : "");
        return true;
      }
      return false;
    },
    /** 等待人工确认之类的中间状态，既不算成功也不算失败 */
    neutral() {},
    reset() {
      consecutive = 0;
      tripped = false;
      reason = "";
    },
    snapshot() {
      return { consecutive, tripped, threshold: cfg.breakerThreshold, reason };
    },
  };
}

/**
 * 从一次发布回执里判断成败。
 * 注意「发布异常」是上游用来表示「可能没发出去，请人工确认」的中间态，
 * 按失败计入熔断更安全 —— 连着两次拿不准，本来就该停下来。
 */
export function outcomeOfReply(payload) {
  if (!payload || typeof payload !== "object") return "unknown";
  if (payload.skipped) return "neutral";
  if (payload.status === false) return "failure";
  if (payload.publishAbnormal) return "failure";
  if (payload.status === true) return "success";
  return "unknown";
}

/** 人看的时长文案 */
export function formatGap(ms) {
  if (ms <= 0) return "无间隔";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m} 分 ${rest} 秒` : `${m} 分钟`;
}
