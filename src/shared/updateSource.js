"use strict";

/**
 * 更新源 —— 主进程与渲染进程共用，避免两边各写一个地址又走散。
 *
 * 上游 MatrixMedia 的更新通道是 Gitee 的 `gzlingyi_0/pubtw`。fork 之后这个指向
 * 一直没改，于是闪星者每天都在问上游「有没有新版」。一旦上游的版本号超过本地，
 * 主进程会**不经确认直接下载**上游的安装包，弹一个只有「安装」的框——而 Element
 * 的 $alert 回调按 ESC 或点 X 也会触发。也就是说：上游发一个 0.13.0，闪星者就会
 * 把 MatrixMedia 装回来，把已经废弃掉的全自动发布流程原样带回来。
 *
 * 当时没出事，只是因为闪星者的版本号一直领先上游（0.12.x vs 0.11.3）——护栏是
 * 「每次打包升版本号」那条规矩碰巧撑住的，不是设计。
 *
 * 现在指向自己的 GitHub Release。仓库还没有任何 Release 时 GitHub 返回 404，
 * 更新检查拿到空结果就当作「没有新版」，是安全的失败方向。
 */

export const UPDATE_REPO = "starunity1789-bot/StarFlare";

export const UPDATE_API_HOST = "api.github.com";

/** GitHub API 强制要求 User-Agent，缺了会被 403 */
export const UPDATE_USER_AGENT = "StarFlare";

export const UPDATE_LATEST_PATH = `/repos/${UPDATE_REPO}/releases/latest`;

export const UPDATE_LIST_PATH = `/repos/${UPDATE_REPO}/releases?page=1&per_page=20`;

/** 渲染进程取更新说明用 */
export const UPDATE_LATEST_URL = `https://${UPDATE_API_HOST}${UPDATE_LATEST_PATH}`;

/**
 * 上游 MatrixMedia 的发布通道 —— **只用来看看上游有没有动静**。
 *
 * 这个地址曾经是闪星者自己的更新源，会不经确认就下载安装（见本文件开头）。
 * 现在它只服务账号中心那个「检测更新」按钮：查一下、报个信，仅此而已。
 * 要不要跟进上游的改动，由人自己判断、自己动手。
 *
 * **永远不要在这个地址上恢复任何下载或安装动作。**
 */
export const UPSTREAM_REPO = "gzlingyi_0/pubtw";

export const UPSTREAM_LATEST_URL = `https://gitee.com/api/v5/repos/${UPSTREAM_REPO}/releases/latest`;
