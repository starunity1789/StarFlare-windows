"use strict";

/**
 * 工作区（上游称「分组」）。
 *
 * 一个工作区代表一个自媒体号，下面挂着该号在各平台的账号。
 * 三个不相干的号（例如 ALAN / ATHOS / LUAN）就是三个工作区，
 * 彼此的登录态、浏览器身份、素材目录完全隔离。
 *
 * 历史包袱：账号记录里的 `phone` 字段存的其实是工作区名，不是手机号；
 * 而且带 "-<时间戳>" 后缀。partition 一直由它派生：
 *
 *     persist:<工作区><平台>      例如 persist:ALAN抖音
 *
 * 这个格式原先在 12 个地方各拼各的，现在统一收到本模块。
 */

import { VIDEO_PUBLISH_PLATFORM_DOCS } from "./publishPlatforms.js";

/** 工作区数量上限 */
export const MAX_WORKSPACES = 4;

/** 平台中文名 → 短代号，用于目录命名 */
const PLATFORM_CODES = VIDEO_PUBLISH_PLATFORM_DOCS.reduce((acc, item) => {
  acc[item.name] = item.code;
  return acc;
}, {});

/**
 * 从账号记录的 phone 字段取出工作区名。
 * 上游会往里塞 "-<时间戳>" 后缀，取第一段才是真正的工作区名。
 *
 * @param {string} raw phone 字段原始值
 * @returns {string}
 */
export function workspaceIdOf(raw) {
  return String(raw || "").split("-")[0];
}

/**
 * 构造 Electron session partition。
 * 这是登录态的唯一标识，格式改动会导致所有账号需要重新登录。
 *
 * @param {string} workspace 工作区名（可带 - 后缀，内部会剥掉）
 * @param {string} platform 平台中文名
 * @returns {string}
 */
export function buildPartition(workspace, platform) {
  return "persist:" + workspaceIdOf(workspace) + String(platform || "");
}

/**
 * 从 partition 反解出工作区与平台。
 * 因为两段之间没有分隔符，只能按已知平台名后缀匹配。
 *
 * @param {string} partition
 * @returns {{ workspace: string, platform: string }}
 */
export function parsePartition(partition) {
  const body = String(partition || "").replace(/^persist:/, "");
  for (const item of VIDEO_PUBLISH_PLATFORM_DOCS) {
    if (body.endsWith(item.name)) {
      return {
        workspace: body.slice(0, body.length - item.name.length),
        platform: item.name,
      };
    }
  }
  return { workspace: body, platform: "" };
}

/**
 * 真实 Chrome 的持久化 profile 目录名。
 *
 * 上游只有一个写死的 chrome-xhs-profile，所有账号共用，多账号会互相顶掉登录。
 * 这里按「工作区 × 平台」隔离，每个账号一个独立浏览器身份。
 *
 * @param {string} workspace 工作区名
 * @param {string} platform 平台中文名
 * @returns {string} 相对目录名，调用方拼到 userData 下
 */
export function chromeProfileDirName(workspace, platform) {
  const ws = sanitizeForPath(workspaceIdOf(workspace)) || "default";
  const code = PLATFORM_CODES[platform] || sanitizeForPath(platform) || "unknown";
  return `profiles/${ws}-${code}`;
}

/** 目录名里去掉路径分隔符与保留字符，避免拼出非法路径 */
function sanitizeForPath(raw) {
  return String(raw || "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, "_")
    .trim();
}
