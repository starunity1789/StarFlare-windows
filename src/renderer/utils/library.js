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
 *
 * 这里要读每一期的 post.yaml。原来为了「列表页要快」只扫目录、拿文件夹名当标题，
 * 结果是列表显示的标题永远停在**新建那一刻**：新建一期是整份复制上一期，文件夹
 * 名当场就用继承来的标题定死了，之后在编辑器里改标题不会改文件夹名。于是工作区
 * 第一期恒显示「（未命名）」，后面几期恒显示上一期的名字。
 *
 * post.yaml 是标题的唯一真源，列表就该读它。实测每期几十 KB，上百期也就几十毫秒。
 * `folderTitle` 仍然保留，改名逻辑要拿它跟真标题比对。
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
      const hasPost = fs.existsSync(path.join(full, POST_FILE));
      return {
        name,
        dir: full,
        date: parsed.date,
        folderTitle: parsed.title,
        title: hasPost ? readPost(full).title : "",
        hasPost,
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

/** 两个路径是否指向同一个文件夹。Windows 不区分大小写，只改大小写时得认出来 */
function isSameFolder(a, b) {
  try {
    // native 版在 Windows 上返回磁盘上真实的大小写，普通版不一定
    const real = fs.realpathSync.native || fs.realpathSync;
    return real(a) === real(b);
  } catch (_) {
    return false;
  }
}

/**
 * 把一期的文件夹改名成 `<日期> <当前标题>`，让资源管理器里看到的也是真标题。
 *
 * 三条约束：
 *
 * 1. **比的是文件夹名，不是标题**。`episodeFolderName` 会清洗 Windows 非法字符
 *    并截到 40 字，直接拿标题比会把「清洗后本来就一样」误判成需要改名，每次保存
 *    都白改一遍。
 * 2. **文件夹名不带日期就不动它**。用户手工建的、命名规则之外的目录，不该被改。
 * 3. **改不动就算了，绝不阻断保存**。文件夹被资源管理器占着、视频正被播放器读着，
 *    Windows 上 rename 就会 EPERM/EBUSY。文案已经写进 post.yaml 了，列表也已经
 *    改成读 post.yaml，文件夹名对不上只是难看，不影响用。
 *
 * @param {string} episodeDir
 * @param {string} title
 * @returns {{ ok: boolean, renamed: boolean, dir: string, name: string, message?: string }}
 */
export function renameEpisodeToTitle(episodeDir, title) {
  const currentName = path.basename(episodeDir);
  const stay = () => ({
    ok: true,
    renamed: false,
    dir: episodeDir,
    name: currentName,
  });

  const parsed = parseEpisodeFolderName(currentName);
  if (!parsed.date) return stay();

  const wanted = episodeFolderName(parsed.date, title);
  if (wanted === currentName) return stay();

  const parent = path.dirname(episodeDir);
  let target = path.join(parent, wanted);
  // 同一天同标题已经有一期了就加序号，别覆盖人家的内容
  let n = 2;
  while (fs.existsSync(target) && !isSameFolder(target, episodeDir)) {
    target = path.join(parent, `${wanted} (${n++})`);
  }

  try {
    fs.renameSync(episodeDir, target);
    return { ok: true, renamed: true, dir: target, name: path.basename(target) };
  } catch (e) {
    return {
      ok: false,
      renamed: false,
      dir: episodeDir,
      name: currentName,
      message: e.message,
    };
  }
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
