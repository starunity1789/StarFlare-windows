"use strict";

/**
 * 上游 MatrixMedia 的发布动态 —— 只看，不动。
 *
 * 账号中心的「检测更新」按钮用这里的逻辑判断「上游有没有出新版」，然后**只提示**。
 * 下载、安装、跟进哪些改动，全部由人自己决定、自己动手。
 *
 * ## 为什么比的是 tag 而不是版本号大小
 *
 * 闪星者的版本号早就和上游岔开了：闪星者在 0.12.x，上游还在 0.11.3。拿版本号比
 * 大小的话，上游哪怕真的发了 0.11.4，也会因为「比 0.12.7 小」而被判成没有更新 ——
 * 恰好把最该提示的情况漏掉。
 *
 * 我们要回答的问题不是「上游比我新吗」，而是「**上游动了吗**」。所以记住上次看到
 * 的 tag，和这次取到的比一比：不一样就是动了。
 *
 * 本模块只做纯数据处理，不发请求、不碰存储。
 */

/**
 * 把接口返回的任意数据整理成需要的四个字段。
 * 字段缺失、结构不对、tag 为空，一律当作「没取到」返回 null，交给上层报错，
 * 而不是造一个看起来正常的空对象出来。
 *
 * @param {any} raw
 * @returns {{ tag: string, name: string, publishedAt: string, body: string } | null}
 */
export function normalizeUpstreamRelease(raw) {
  if (!raw || typeof raw !== "object") return null;
  const tag = String(raw.tag_name == null ? "" : raw.tag_name).trim();
  const name = String(raw.name == null ? "" : raw.name).trim();
  // tag 是身份，没有 tag 就没法判断「动没动」，退回用 name 兜一下
  const identity = tag || name;
  if (!identity) return null;
  return {
    tag: identity,
    name,
    publishedAt: String(
      raw.created_at || raw.published_at || ""
    ).trim(),
    body: String(raw.body == null ? "" : raw.body).trim(),
  };
}

/**
 * 判断该给用户报什么。
 *
 *   - `unknown` 没取到上游信息（网络失败、接口变了、仓库空了）
 *   - `first`   第一次查，没有基线可比。记下当前 tag 当基线，这次不算「有更新」
 *   - `same`    和上次看到的一样，上游没动静
 *   - `new`     tag 变了，上游发新版了
 *
 * @param {ReturnType<typeof normalizeUpstreamRelease>} release
 * @param {string} seenTag 上次已知的上游 tag
 * @returns {"unknown"|"first"|"same"|"new"}
 */
export function compareUpstream(release, seenTag) {
  if (!release || !release.tag) return "unknown";
  const seen = String(seenTag == null ? "" : seenTag).trim();
  if (!seen) return "first";
  return seen === release.tag ? "same" : "new";
}

/**
 * 上游发布说明是**别人写的内容**，只能当纯文本显示，绝不能按 HTML 渲染。
 * 这里顺手把过长的正文截断，免得一个对话框撑满整个屏幕。
 *
 * @param {string} body
 * @param {number} [max]
 * @returns {string}
 */
export function trimReleaseBody(body, max = 2000) {
  const text = String(body == null ? "" : body).trim();
  if (!text) return "";
  if (text.length <= max) return text;
  return text.slice(0, max) + "\n…（更新说明过长，其余请到上游仓库查看）";
}
