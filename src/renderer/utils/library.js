/**
 * 素材库 —— post.yaml 的读写与一期内容的目录管理。
 *
 * 磁盘布局：
 *
 *     <素材根目录>/<工作区名>/<YYYY-MM-DD 标题>/{video.mp4, cover.jpg, post.yaml}
 *
 * 素材根目录与应用数据目录分开放，方便你直接扔进网盘同步或用 Git 管版本；
 * Chrome 的 profile 不放这里 —— 那是几十 GB 的缓存，会把同步撑爆。
 *
 * 主窗口开了 nodeIntegration，这里直接用 fs，不再绕 IPC。
 */

import fs from "fs";
import path from "path";
import os from "os";
import { load as yamlLoad, dump as yamlDump } from "js-yaml";
import dataRequest from "@/utils/dataRequest";
import {
  POST_FILE,
  VIDEO_FILE,
  COVER_FILE,
  emptyPost,
  normalizePost,
  derivePostFromLast,
  episodeFolderName,
  parseEpisodeFolderName,
  sanitizeFolderName,
} from "../../shared/postFile.js";

const SETTINGS_FILE = "settings";

/** 默认素材根目录：和代码放一起，一眼能找到；桌面不存在时退回用户目录 */
export function defaultLibraryRoot() {
  const desktop = path.join(os.homedir(), "Desktop");
  const base = fs.existsSync(desktop) ? desktop : os.homedir();
  return path.join(base, "Starburner", "素材");
}

export async function readSettings() {
  try {
    const r = await dataRequest({
      fileName: SETTINGS_FILE,
      type: "config",
      item: { action: "get" },
    });
    return (r && r.data) || {};
  } catch (e) {
    console.error("[library] 读取设置失败:", e);
    return {};
  }
}

export async function writeSettings(patch) {
  const cur = await readSettings();
  const next = { ...cur, ...patch };
  await dataRequest({
    fileName: SETTINGS_FILE,
    type: "config",
    item: { action: "update", data: next },
  });
  return next;
}

/** 素材根目录，没配过就用默认值 */
export async function getLibraryRoot() {
  const s = await readSettings();
  return String(s.libraryRoot || "") || defaultLibraryRoot();
}

export async function setLibraryRoot(dir) {
  const value = String(dir || "").trim();
  if (!value) return { ok: false, message: "目录不能为空" };
  try {
    fs.mkdirSync(value, { recursive: true });
  } catch (e) {
    return { ok: false, message: `无法创建目录：${e.message}` };
  }
  await writeSettings({ libraryRoot: value });
  return { ok: true, value };
}

/** 某个工作区的素材目录，按需创建 */
export async function workspaceDir(workspaceName) {
  const root = await getLibraryRoot();
  const dir = path.join(root, sanitizeFolderName(workspaceName) || "未命名");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * 列出该工作区下的所有期，按文件夹名倒序（日期在前，所以就是按时间倒序）。
 * 只做目录扫描，不读 post.yaml，列表页要快。
 */
export async function listEpisodes(workspaceName) {
  const dir = await workspaceDir(workspaceName);
  let names = [];
  try {
    names = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("."))
      .map((d) => d.name);
  } catch (e) {
    return [];
  }
  return names
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
    .map((name) => {
      const full = path.join(dir, name);
      const parsed = parseEpisodeFolderName(name);
      return {
        name,
        dir: full,
        date: parsed.date,
        folderTitle: parsed.title,
        hasPost: fs.existsSync(path.join(full, POST_FILE)),
        hasVideo: fs.existsSync(path.join(full, VIDEO_FILE)),
        hasCover: fs.existsSync(path.join(full, COVER_FILE)),
      };
    });
}

/** 读一期的 post.yaml；文件不存在或坏了都返回空白结构，不抛异常 */
/** 一期的视频文件路径，不存在时返回空串 */
export function episodeVideoPath(episodeDir) {
  const full = path.join(episodeDir, VIDEO_FILE);
  return fs.existsSync(full) ? full : "";
}

export function readPost(episodeDir) {
  const file = path.join(episodeDir, POST_FILE);
  try {
    if (!fs.existsSync(file)) return emptyPost();
    return normalizePost(yamlLoad(fs.readFileSync(file, "utf-8")));
  } catch (e) {
    console.error("[library] post.yaml 解析失败:", episodeDir, e.message);
    return emptyPost();
  }
}

/**
 * 写回 post.yaml。先写临时文件再改名，避免写到一半崩溃留下半截文件。
 */
export function writePost(episodeDir, post) {
  const file = path.join(episodeDir, POST_FILE);
  const tmp = file + ".tmp";
  const text =
    "# 这个文件由闪星者自动维护，也可以直接用编辑器改。\n" +
    "# 平台段里只写与公共层不同的字段，没写的自动继承。\n\n" +
    yamlDump(normalizePost(post), { lineWidth: -1, noRefs: true });
  fs.mkdirSync(episodeDir, { recursive: true });
  fs.writeFileSync(tmp, text, "utf-8");
  fs.renameSync(tmp, file);
  return file;
}

/** 该工作区最近一期（用于「复制上期」与差异化检查） */
export async function lastEpisode(workspaceName) {
  const list = await listEpisodes(workspaceName);
  return list.find((e) => e.hasPost) || null;
}

/**
 * 新建一期。按约定完整复制上一期，一个字段都不清空；
 * 没有上一期时用空白结构。
 */
export async function createEpisode(workspaceName, options = {}) {
  const { date = new Date(), title = "" } = options;
  const wsDir = await workspaceDir(workspaceName);

  const last = await lastEpisode(workspaceName);
  const post = last ? derivePostFromLast(readPost(last.dir)) : emptyPost();
  if (title) post.title = title;

  let folder = episodeFolderName(date, post.title);
  let full = path.join(wsDir, folder);
  // 同一天同标题再建一期时加序号，不覆盖已有内容
  let n = 2;
  while (fs.existsSync(full)) {
    full = path.join(wsDir, `${folder} (${n++})`);
  }
  fs.mkdirSync(full, { recursive: true });
  writePost(full, post);

  return {
    ok: true,
    dir: full,
    name: path.basename(full),
    post,
    inheritedFrom: last ? last.name : "",
  };
}

/** 把外部文件复制进这一期，统一改成固定文件名 */
export function importAsset(episodeDir, sourcePath, kind) {
  const target = path.join(
    episodeDir,
    kind === "cover" ? COVER_FILE : VIDEO_FILE
  );
  try {
    fs.mkdirSync(episodeDir, { recursive: true });
    fs.copyFileSync(sourcePath, target);
    return { ok: true, path: target };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

/** 把发布结果写回 post.yaml，作为这一期的事实记录 */
export function recordResult(episodeDir, platformKey, result) {
  const post = readPost(episodeDir);
  post.result = post.result || {};
  post.result[platformKey] = {
    ...(result || {}),
    at: new Date().toISOString(),
  };
  writePost(episodeDir, post);
  return post;
}
