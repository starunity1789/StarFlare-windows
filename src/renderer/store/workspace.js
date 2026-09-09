import { defineStore } from "pinia";
import dataRequest from "@/utils/dataRequest";
import {
  MAX_WORKSPACES,
  emptyWorkspaceState,
  normalizeWorkspaceState,
  addWorkspace,
  renameWorkspace,
  removeWorkspace,
} from "../../shared/workspace.js";

/** 工作区配置存在 <文档>/MatrixMedia/data/workspace/config.json */
const FILE_NAME = "workspace";

function readConfig() {
  return dataRequest({
    fileName: FILE_NAME,
    type: "config",
    item: { action: "get" },
  });
}

function writeConfig(state) {
  return dataRequest({
    fileName: FILE_NAME,
    type: "config",
    item: { action: "update", data: state },
  });
}

export const useWorkspaceStore = defineStore({
  id: "workspace",
  state: () => ({
    ...emptyWorkspaceState(),
    loaded: false,
    /** 非空表示上次读取磁盘失败，此时界面上的列表并不代表磁盘真实内容 */
    loadError: "",
  }),
  getters: {
    /** 当前工作区对象，没有则为 null */
    active(state) {
      return state.list.find((w) => w.id === state.activeId) || null;
    },
    /** 当前工作区显示名 */
    activeName() {
      return this.active ? this.active.name : "";
    },
    /** 只有 0 或 1 个工作区时隐藏切换器，让单号用户感觉不到这个概念 */
    showSwitcher(state) {
      return state.list.length > 1;
    },
    canAdd(state) {
      return state.list.length < MAX_WORKSPACES;
    },
    remaining(state) {
      return MAX_WORKSPACES - state.list.length;
    },
  },
  actions: {
    apply(next) {
      const s = normalizeWorkspaceState(next);
      this.list = s.list;
      this.nextSeq = s.nextSeq;
      this.activeId = s.activeId;
    },

    /**
     * 从磁盘加载。首次运行没有任何配置时自动建一个工作区，
     * 避免界面空转 —— 名字随后可以零代价改。
     */
    async load() {
      let raw = null;
      let readOk = true;
      let message = "";
      try {
        const r = await readConfig();
        if (r && r.success === false) {
          readOk = false;
          message = r.message || "读取失败";
        } else {
          raw = r && r.data ? r.data : null;
        }
      } catch (e) {
        readOk = false;
        message = (e && e.message) || "读取失败";
      }
      if (!readOk) console.error("[workspace] 读取配置失败:", message);
      this.apply(raw);
      this.loaded = true;
      this.loadError = readOk ? "" : message;

      // 只有确认读成功、且磁盘上确实还没有配置时才自动建一个。
      // 读失败时绝不能建：那会拿一份空配置覆盖掉磁盘上真实存在的工作区。
      if (readOk && this.list.length === 0) {
        const r = addWorkspace(this.$state, "ALAN");
        if (r.ok) {
          this.apply(r.state);
          await this.persist();
        }
      }
      return this.$state;
    },

    async persist() {
      let message = "";
      try {
        const r = await writeConfig({
          list: this.list,
          nextSeq: this.nextSeq,
          activeId: this.activeId,
        });
        if (r && r.success === false) message = r.message || "保存失败";
      } catch (e) {
        message = (e && e.message) || "保存失败";
      }
      if (message) console.error("[workspace] 保存配置失败:", message);
      return { ok: !message, message };
    },

    async create(name) {
      const r = addWorkspace(this.$state, name);
      if (!r.ok) return r;
      this.apply(r.state);
      const saved = await this.persist();
      if (!saved.ok) return { ok: false, message: "未能写入磁盘：" + saved.message };
      return r;
    },

    async rename(id, name) {
      const r = renameWorkspace(this.$state, id, name);
      if (!r.ok) return r;
      this.apply(r.state);
      const saved = await this.persist();
      if (!saved.ok) return { ok: false, message: "未能写入磁盘：" + saved.message };
      return r;
    },

    async remove(id) {
      const r = removeWorkspace(this.$state, id);
      if (!r.ok) return r;
      this.apply(r.state);
      const saved = await this.persist();
      if (!saved.ok) return { ok: false, message: "未能写入磁盘：" + saved.message };
      return r;
    },

    async setActive(id) {
      if (!this.list.some((w) => w.id === id)) return false;
      this.activeId = id;
      const saved = await this.persist();
      return saved.ok;
    },
  },
});
