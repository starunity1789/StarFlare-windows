"use strict";

/**
 * 哔哩哔哩投稿分区。上游把它写死成了「影视」，任何内容都投到影视区，
 * 对非影视账号等于自断推荐。做成账号级设置：日更账号的分区本来就是固定的。
 */
export const BLBL_CATEGORIES = [
  "资讯",
  "知识",
  "科技",
  "生活",
  "美食",
  "游戏",
  "动画",
  "音乐",
  "舞蹈",
  "运动",
  "汽车",
  "时尚",
  "娱乐",
  "影视",
  "纪录片",
  "动物圈",
  "鬼畜",
];

export const DEFAULT_BLBL_CATEGORY = "影视";

export function normalizeAccountPublishSettings(settings = {}) {
  const category = String(settings.blblCategory || "").trim();
  return {
    defaultPublishToDraft: Boolean(settings.defaultPublishToDraft),
    useRealBrowser: Boolean(settings.useRealBrowser),
    blblCategory: BLBL_CATEGORIES.includes(category)
      ? category
      : DEFAULT_BLBL_CATEGORY,
  };
}

export function isDefaultPublishToDraftEnabled(account = {}) {
  return Boolean(account.defaultPublishToDraft);
}

export function resolveEffectivePublishMode(requestDraftMode, account = {}) {
  // 使用真实浏览器时，仍然尊重用户主动选择的草稿模式和账号级别的默认草稿设置。
  // 真实浏览器同样支持点击"暂存离开"按钮进行草稿发布，不应静默覆盖用户意图。
  const publishToDraft =
    Boolean(requestDraftMode) || isDefaultPublishToDraftEnabled(account);
  return {
    publishMode: publishToDraft ? "draft" : "publish",
    publishToDraft,
  };
}

function normalizePhone(value) {
  return String(value || "").split("-")[0];
}

export function updateAccountTreePublishSettings(accountTree = {}, patch = {}) {
  const targetPhone = normalizePhone(patch.phone);
  const targetPt = String(patch.pt || "");
  const nextTree = JSON.parse(JSON.stringify(accountTree || {}));
  if (!targetPhone || !targetPt) return nextTree;

  Object.keys(nextTree).forEach((phoneKey) => {
    const group = nextTree[phoneKey];
    const children = Array.isArray(group && group.children)
      ? group.children
      : [];
    children.forEach((child) => {
      // accountTree children 结构为 { meta: { phone, pt, ... }, ... }
      const meta = (child && child.meta) || child || {};
      const samePhone = normalizePhone(meta.phone) === targetPhone;
      const samePt = String(meta.pt || "") === targetPt;
      if (samePhone && samePt) {
        if (!child.meta) child.meta = {};
        child.meta.defaultPublishToDraft = Boolean(patch.defaultPublishToDraft);
        if (typeof patch.useRealBrowser === "boolean") {
          child.meta.useRealBrowser = patch.useRealBrowser;
        }
        if (patch.blblCategory) {
          child.meta.blblCategory = patch.blblCategory;
        }
      }
    });
  });

  return nextTree;
}
