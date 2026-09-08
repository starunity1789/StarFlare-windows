"use strict";

/**
 * post.yaml —— 一期内容的唯一真源。
 *
 * 磁盘布局：
 *
 *     <素材根目录>/
 *       <工作区名>/
 *         2026-09-08 医保改革个人账户/
 *           video.mp4
 *           cover.jpg
 *           post.yaml
 *
 * 三条约定：
 *
 * 1. 文件名固定（video.mp4 / cover.jpg / post.yaml），不用标题命名。
 *    标题里的标点和 emoji 在 Windows 上容易出问题，而且复制文件夹改标题时
 *    不用连带改文件名。
 *
 * 2. 「公共层 + 平台覆写」。平台段里只写与公共层不同的字段，
 *    没写的自动继承。这样改一处标题，没覆写的平台全跟着变。
 *
 * 3. 新建一期 = 完整复制上一期，一个字段都不清空。
 *    因此预检里有一条「标题与上期完全相同」的拦截，防止忘改标题就发出去。
 *
 * 本模块只做纯数据处理，不碰文件系统。
 */

import { VIDEO_PUBLISH_PLATFORM_DOCS } from "./publishPlatforms.js";

/** 固定文件名 */
export const POST_FILE = "post.yaml";
export const VIDEO_FILE = "video.mp4";
export const COVER_FILE = "cover.jpg";

/** 平台短代号列表，post.yaml 的 platforms 段用它做 key */
export const PLATFORM_KEYS = VIDEO_PUBLISH_PLATFORM_DOCS.map((p) => p.code);

/** 短代号 → 中文名 */
export const PLATFORM_NAME_BY_KEY = VIDEO_PUBLISH_PLATFORM_DOCS.reduce(
  (acc, p) => {
    acc[p.code] = p.name;
    return acc;
  },
  {}
);

/** 各平台独有的必填字段，预检会用到 */
export const PLATFORM_REQUIRED_FIELDS = {
  blbl: [{ key: "category", label: "分区" }],
  sph: [{ key: "shortTitle", label: "短标题" }],
};

/** 一期内容的空白结构 */
export function emptyPost() {
  const platforms = {};
  for (const key of PLATFORM_KEYS) platforms[key] = { enabled: true };
  return {
    title: "",
    desc: "",
    tags: [],
    video: VIDEO_FILE,
    cover: COVER_FILE,
    platforms,
    result: {},
  };
}

/**
 * 把读进来的任意数据整理成合法结构。
 * 手写坏的 yaml、缺字段、平台段被删了，都在这里兜住。
 */
export function normalizePost(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const base = emptyPost();

  const out = {
    title: String(src.title == null ? "" : src.title),
    desc: String(src.desc == null ? "" : src.desc),
    tags: Array.isArray(src.tags)
      ? src.tags.map((t) => String(t)).filter(Boolean)
      : [],
    video: String(src.video || VIDEO_FILE),
    cover: String(src.cover || COVER_FILE),
    platforms: {},
    result: src.result && typeof src.result === "object" ? src.result : {},
  };

  const rawPlatforms =
    src.platforms && typeof src.platforms === "object" ? src.platforms : {};
  for (const key of PLATFORM_KEYS) {
    const p = rawPlatforms[key];
    const item = p && typeof p === "object" ? { ...p } : {};
    // enabled 缺省视为开启，写死成布尔值免得后面到处判断
    item.enabled = item.enabled !== false;
    if (Array.isArray(item.tags)) {
      item.tags = item.tags.map((t) => String(t)).filter(Boolean);
    } else if ("tags" in item) {
      delete item.tags;
    }
    out.platforms[key] = item;
  }
  void base;
  return out;
}

/**
 * 求某平台最终生效的字段值：平台覆写优先，没写则继承公共层。
 *
 * @param {object} post 已 normalize 的一期内容
 * @param {string} key 平台短代号
 * @returns {{ title, desc, tags, cover, enabled, extras }}
 */
export function resolveForPlatform(post, key) {
  const p = (post.platforms && post.platforms[key]) || {};
  const extras = {};
  for (const field of PLATFORM_REQUIRED_FIELDS[key] || []) {
    extras[field.key] = p[field.key] == null ? "" : String(p[field.key]);
  }
  return {
    enabled: p.enabled !== false,
    title: p.title == null || p.title === "" ? post.title : String(p.title),
    desc: p.desc == null || p.desc === "" ? post.desc : String(p.desc),
    tags: Array.isArray(p.tags) && p.tags.length ? p.tags : post.tags,
    cover: p.cover || post.cover,
    extras,
    // 便于界面上标出「已覆写」
    overridden: {
      title: p.title != null && p.title !== "",
      desc: p.desc != null && p.desc !== "",
      tags: Array.isArray(p.tags) && p.tags.length > 0,
      cover: !!p.cover,
    },
  };
}

/**
 * 由上一期派生新一期。按约定完整复制，一个字段都不清空，
 * 只把上一期的发布结果丢掉 —— 那是上一期的事实，不该带到新一期。
 */
export function derivePostFromLast(lastPost) {
  const src = normalizePost(lastPost);
  return { ...src, result: {} };
}

/**
 * 一期文件夹名：日期在前保证按时间排序，标题在后方便认。
 * 日期用 YYYY-MM-DD，因为它是唯一「字典序 == 时间序」的写法。
 */
export function episodeFolderName(date, title) {
  const d = formatDate(date);
  const t = sanitizeFolderName(title).slice(0, 40);
  return t ? `${d} ${t}` : d;
}

/** 从文件夹名里把日期和标题拆回来 */
export function parseEpisodeFolderName(name) {
  const m = /^(\d{4}-\d{2}-\d{2})(?:\s+(.*))?$/.exec(String(name || "").trim());
  if (!m) return { date: "", title: String(name || "") };
  return { date: m[1], title: m[2] || "" };
}

function formatDate(date) {
  const d = date instanceof Date ? date : new Date(date || Date.now());
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Windows 下的非法字符、首尾空格与句点都要处理掉 */
export function sanitizeFolderName(raw) {
  return String(raw || "")
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .trim();
}

/**
 * 标题与上一期是否完全一致 —— 因为新建一期是整份复制，
 * 忘改标题会把上期的标题发到新视频上。预检据此拦截。
 */
export function titleUnchangedFromLast(post, lastPost) {
  if (!lastPost) return false;
  const a = String((post && post.title) || "").trim();
  const b = String((lastPost && lastPost.title) || "").trim();
  return !!a && a === b;
}

/**
 * 标题重复度（0-1），用于差异化检查。
 * 用字符二元组的 Dice 系数，对中文比编辑距离更贴合直觉。
 */
export function titleSimilarity(a, b) {
  const s1 = String(a || "").replace(/\s+/g, "");
  const s2 = String(b || "").replace(/\s+/g, "");
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return s1 === s2 ? 1 : 0;

  const bigrams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) || 0) + 1);
    }
    return m;
  };
  const m1 = bigrams(s1);
  const m2 = bigrams(s2);
  let hit = 0;
  for (const [g, c] of m1) hit += Math.min(c, m2.get(g) || 0);
  return (2 * hit) / (s1.length - 1 + (s2.length - 1));
}
