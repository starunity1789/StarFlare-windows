"use strict";

/**
 * 应用级设置的读取（主进程侧）。
 *
 * 渲染层的「风控设置」页把配置写进 data/settings/config.json，
 * 这里同步读出来给发布队列用。之所以每次现读而不是启动时缓存一次：
 * 改完设置立刻生效，不必重启应用。
 */

import { changeData } from "../server/utils";
import { normalizePacing, DEFAULT_PACING } from "./pacing.js";

/** 读出整份设置，读失败返回空对象 */
export function readSettings() {
  try {
    const res = changeData({
      fileName: "settings",
      type: "config",
      item: { action: "get" },
    });
    return (res && res.data) || {};
  } catch (e) {
    console.warn("[settings] 读取失败:", (e && e.message) || e);
    return {};
  }
}

/**
 * 发布节奏与熔断配置。
 * 界面上以「分钟」和「次」为单位，这里换算成毫秒并做兜底。
 */
export function readPacingConfig() {
  const s = readSettings();
  const p = (s && s.pacing) || {};
  const minMinutes = Number(p.minGapMinutes);
  const maxMinutes = Number(p.maxGapMinutes);
  return normalizePacing({
    enabled: p.enabled !== false,
    minGapMs: Number.isFinite(minMinutes)
      ? Math.max(0, minMinutes) * 60000
      : DEFAULT_PACING.minGapMs,
    maxGapMs: Number.isFinite(maxMinutes)
      ? Math.max(0, maxMinutes) * 60000
      : DEFAULT_PACING.maxGapMs,
    avoidRoundClock: p.avoidRoundClock !== false,
    breakerThreshold: Number.isFinite(Number(p.breakerThreshold))
      ? Number(p.breakerThreshold)
      : DEFAULT_PACING.breakerThreshold,
  });
}

/** 拟人化输入配置，供发布任务读取 */
export function readHumanizeConfig() {
  const s = readSettings();
  const h = (s && s.humanize) || {};
  return {
    enabled: h.enabled !== false,
    speed: ["fast", "normal", "slow"].includes(h.speed) ? h.speed : "normal",
    mouseTrail: h.mouseTrail !== false,
  };
}
