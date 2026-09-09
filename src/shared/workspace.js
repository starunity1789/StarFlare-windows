"use strict";

/**
 * 工作区。
 *
 * 一个工作区代表一个自媒体号，下面挂着该号在各平台的账号。
 * 三个不相干的号（ALAN / ATHOS / LUAN）就是三个工作区，
 * 彼此的登录态、浏览器身份、素材目录完全隔离。
 *
 * ── 为什么工作区要有内部 id ──
 * 上游用「分组名」直接派生 partition（persist:<分组><平台>），
 * 于是改个名字就等于换了一个 session，该分组下所有平台都要重新扫码。
 * 这里把显示名和身份拆开：
 *
 *     id    ws1 / ws2 …   创建后永不变，partition 与 profile 目录都由它派生
 *     name  ALAN / …      纯显示用，随便改，改名不影响任何登录态
 *
 * partition 格式为 `persist:<id>:<平台>`，中间的冒号让反解不再依赖后缀匹配。
 */

import { VIDEO_PUBLISH_PLATFORM_DOCS } from "./publishPlatforms.js";

/** 工作区数量上限 */
export const MAX_WORKSPACES = 4;

/** 工作区名称长度上限 */
export const MAX_WORKSPACE_NAME = 20;

/** 新建工作区时可选的身份色，用于在界面上区分，防止发错号 */
export const WORKSPACE_COLORS = [
  "#2F6BD8",
  "#0F8A72",
  "#7A4BD0",
  "#C2544C",
  "#B8871B",
  "#4C7A2E",
];

/** 平台中文名 → 短代号，用于目录命名 */
const PLATFORM_CODES = VIDEO_PUBLISH_PLATFORM_DOCS.reduce((acc, item) => {
  acc[item.name] = item.code;
  return acc;
}, {});

/** 空状态：一个工作区都还没有 */
export function emptyWorkspaceState() {
  return { list: [], nextSeq: 1, activeId: "" };
}

/**
 * 把任意来源的数据整理成合法的工作区状态。
 * 存储层可能返回 null / 缺字段 / 超上限的数据，这里统一兜底。
 *
 * @param {any} raw
 * @returns {{ list: Array, nextSeq: number, activeId: string }}
 */
export function normalizeWorkspaceState(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const list = Array.isArray(src.list) ? src.list : [];

  const cleaned = [];
  const usedIds = new Set();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.id || "").trim();
    if (!id || usedIds.has(id)) continue;
    usedIds.add(id);
    cleaned.push({
      id,
      name: String(item.name || id).slice(0, MAX_WORKSPACE_NAME),
      color: item.color || WORKSPACE_COLORS[cleaned.length % WORKSPACE_COLORS.length],
      createTime: Number(item.createTime) || 0,
    });
    if (cleaned.length >= MAX_WORKSPACES) break;
  }

  // nextSeq 必须大于所有已用序号，避免删除后新建撞到旧 profile 目录
  let maxSeq = 0;
  for (const w of cleaned) {
    const m = /^ws(\d+)$/.exec(w.id);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
  }
  const nextSeq = Math.max(Number(src.nextSeq) || 1, maxSeq + 1);

  let activeId = String(src.activeId || "");
  if (!cleaned.some((w) => w.id === activeId)) {
    activeId = cleaned.length ? cleaned[0].id : "";
  }

  return { list: cleaned, nextSeq, activeId };
}

/**
 * 校验工作区名是否可用。
 *
 * @param {string} name
 * @param {Array} list 现有工作区
 * @param {string} [selfId] 改名时排除自己
 * @returns {{ ok: boolean, message?: string, value?: string }}
 */
export function validateWorkspaceName(name, list, selfId) {
  const value = String(name || "").trim();
  if (!value) return { ok: false, message: "工作区名称不能为空" };
  if (value.length > MAX_WORKSPACE_NAME) {
    return { ok: false, message: `名称不能超过 ${MAX_WORKSPACE_NAME} 个字` };
  }
  const clash = (list || []).some(
    (w) => w && w.id !== selfId && String(w.name).trim() === value
  );
  if (clash) return { ok: false, message: "已有同名工作区" };
  return { ok: true, value };
}

/**
 * 新建一个工作区，返回新状态。不做 I/O。
 *
 * @param {object} state 当前状态
 * @param {string} name 显示名
 * @returns {{ ok: boolean, message?: string, state?: object, created?: object }}
 */
export function addWorkspace(state, name) {
  const cur = normalizeWorkspaceState(state);
  if (cur.list.length >= MAX_WORKSPACES) {
    return { ok: false, message: `最多只能有 ${MAX_WORKSPACES} 个工作区` };
  }
  const check = validateWorkspaceName(name, cur.list);
  if (!check.ok) return { ok: false, message: check.message };

  const created = {
    id: `ws${cur.nextSeq}`,
    name: check.value,
    color: WORKSPACE_COLORS[cur.list.length % WORKSPACE_COLORS.length],
    createTime: Date.now(),
  };
  return {
    ok: true,
    created,
    state: {
      list: [...cur.list, created],
      nextSeq: cur.nextSeq + 1,
      activeId: created.id,
    },
  };
}

/**
 * 重命名。因为 partition 由 id 派生，改名不影响任何登录态。
 */
export function renameWorkspace(state, id, name) {
  const cur = normalizeWorkspaceState(state);
  if (!cur.list.some((w) => w.id === id)) {
    return { ok: false, message: "工作区不存在" };
  }
  const check = validateWorkspaceName(name, cur.list, id);
  if (!check.ok) return { ok: false, message: check.message };
  return {
    ok: true,
    state: {
      ...cur,
      list: cur.list.map((w) => (w.id === id ? { ...w, name: check.value } : w)),
    },
  };
}

/**
 * 删除工作区。id 不回收，避免新建的工作区撞上旧的 profile 目录。
 */
export function removeWorkspace(state, id) {
  const cur = normalizeWorkspaceState(state);
  if (!cur.list.some((w) => w.id === id)) {
    return { ok: false, message: "工作区不存在" };
  }
  const list = cur.list.filter((w) => w.id !== id);
  return {
    ok: true,
    state: {
      list,
      nextSeq: cur.nextSeq,
      activeId: cur.activeId === id ? (list[0] ? list[0].id : "") : cur.activeId,
    },
  };
}

/**
 * 构造 Electron session partition。这是登录态的唯一标识。
 *
 * @param {string} workspaceId 工作区 id（ws1 …）
 * @param {string} platform 平台中文名
 * @returns {string} 形如 persist:ws1:抖音
 */
export function buildPartition(workspaceId, platform) {
  const ws = String(workspaceId || "").trim();
  if (!ws) {
    // 空 id 会拼出 persist::平台 —— 登录态存在别处、Chrome profile 变成空目录，
    // 现象是「明明登录了却一直掉线」。这类调用一定是上游数据没带 wsId，
    // 必须当场喊出来，而不是悄悄产生一个错误的 partition。
    console.error(
      `[workspace] buildPartition 收到空的工作区 id（平台=${platform}）。` +
        `调用方的数据缺少 wsId，这会导致登录态对不上。`
    );
  }
  return `persist:${ws}:${String(platform || "")}`;
}

/**
 * 从 partition 反解出工作区 id 与平台。
 * 同时兼容上游的旧格式 persist:<分组名><平台>（无分隔符，靠平台名后缀匹配）。
 *
 * @param {string} partition
 * @returns {{ workspaceId: string, platform: string, legacy: boolean }}
 */
export function parsePartition(partition) {
  const body = String(partition || "").replace(/^persist:/, "");
  const idx = body.indexOf(":");
  if (idx > 0) {
    return {
      workspaceId: body.slice(0, idx),
      platform: body.slice(idx + 1),
      legacy: false,
    };
  }
  for (const item of VIDEO_PUBLISH_PLATFORM_DOCS) {
    if (body.endsWith(item.name)) {
      return {
        workspaceId: body.slice(0, body.length - item.name.length),
        platform: item.name,
        legacy: true,
      };
    }
  }
  return { workspaceId: body, platform: "", legacy: true };
}

/**
 * 真实 Chrome 的持久化 profile 目录名（相对 userData）。
 *
 * 上游只有一个写死的 chrome-xhs-profile，所有账号共用，多账号会互相顶掉登录。
 * 这里按「工作区 × 平台」隔离，每个账号一个独立浏览器身份。
 */
export function chromeProfileDirName(workspaceId, platform) {
  const ws = sanitizeForPath(workspaceId) || "default";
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
