import { defineStore } from "pinia";
import { ipcRenderer } from "electron";
import dataRequest from "@/utils/dataRequest";
import ptConfig from "@/utils/configUrl";
import { buildPartition } from "../../shared/workspace.js";
import { normalizeAccountPublishSettings } from "../../shared/accountPublishSettings.js";
import {
  setAccountLoginFlag,
  clearAccountLoginFlag,
} from "@/utils/accountLoginFlag";
import { useWorkspaceStore } from "./workspace";

/**
 * 账号数据。
 *
 * 上游把账号列表和「为每个账号生成一条路由」耦合在 permission.js 里，
 * 于是侧栏只能是一棵账号树。新外壳用固定的五个导航项，账号改由本 store 提供，
 * 由「账号中心」一张表呈现。
 *
 * 登录态轮询原本也长在路由生成里，一并搬到这里。
 */

const cookieHandlers = new Map();
let cookieListenerBound = false;

function ensureCookieListener() {
  if (cookieListenerBound) return;
  cookieListenerBound = true;
  ipcRenderer.on("getCookie-done", (event, data) => {
    const handler = cookieHandlers.get(data && data.taskId);
    if (!handler) return;
    cookieHandlers.delete(data.taskId);
    handler(data);
  });
}

export const useAccountsStore = defineStore({
  id: "accounts",
  state: () => ({
    /** 扁平的账号列表，每项含 wsId / pt / id / date / 设置 / 登录态 */
    list: [],
    loading: false,
    loaded: false,
    /** 非空表示上次读盘失败，此时空列表并不代表「没有账号」 */
    loadError: "",
    /** partition → { loggedIn, expiresAt, checkedAt } */
    loginState: {},
  }),
  getters: {
    /** 当前工作区下的账号 */
    ofActiveWorkspace(state) {
      const ws = useWorkspaceStore();
      return state.list.filter((a) => a.wsId === ws.activeId);
    },
    /** 已接入的平台名集合，用于「添加账号」时排除重复 */
    usedPlatforms() {
      return new Set(this.ofActiveWorkspace.map((a) => a.pt));
    },
    /** 按工作区分组，供账号中心分段展示 */
    groupedByWorkspace(state) {
      const ws = useWorkspaceStore();
      return ws.list.map((w) => ({
        workspace: w,
        accounts: state.list.filter((a) => a.wsId === w.id),
      }));
    },
  },
  actions: {
    /** 从本地数据服务读出全部账号 */
    async load() {
      this.loading = true;
      try {
        const res = await dataRequest({
          type: "get",
          fileName: "account",
          pageSize: 9999,
        });
        // 读失败时不能静默显示空列表——那和「确实没有账号」看起来一模一样
        if (!res || res.success === false) {
          this.loadError = (res && res.message) || "数据服务无响应";
          return this.list;
        }
        this.loadError = "";
        const raw =
          res && res.data && typeof res.data === "object" ? res.data : {};
        const flat = [];
        for (const date of Object.keys(raw)) {
          for (const row of raw[date] || []) {
            // 没有 wsId 的是上游旧格式账号，不再归属任何工作区
            if (!row || !row.wsId) continue;
            const settings = normalizeAccountPublishSettings(row);
            flat.push({
              id: row.id,
              date: row.date || date,
              wsId: row.wsId,
              pt: row.pt,
              url: row.url || (ptConfig[row.pt] && ptConfig[row.pt].index) || "",
              createTime: row.createTime || 0,
              partition: buildPartition(row.wsId, row.pt),
              ...settings,
              proxy: row.proxy || null,
            });
          }
        }
        flat.sort(
          (a, b) =>
            a.wsId.localeCompare(b.wsId) || String(a.pt).localeCompare(b.pt)
        );
        this.list = flat;
        this.loaded = true;
      } catch (e) {
        console.error("[accounts] 加载账号失败:", e);
      } finally {
        this.loading = false;
      }
      return this.list;
    },

    /**
     * 检查一个账号的登录态。
     * 走主进程读 Electron session 的 cookie，与发布时用的是同一份 partition。
     */
    checkLogin(account) {
      return new Promise((resolve) => {
        if (!account || !account.pt) return resolve(false);
        const cfg = ptConfig[account.pt];
        if (!cfg) return resolve(false);

        ensureCookieListener();
        const taskId = `${Date.now()}-${Math.random()}`;
        const ws = useWorkspaceStore();
        const wsName = (ws.list.find((w) => w.id === account.wsId) || {}).name;
        const flagName = `${wsName || account.wsId}${account.pt}登录`;

        cookieHandlers.set(taskId, (data) => {
          const ok = !!(data && data.success && data.result);
          if (ok) setAccountLoginFlag(flagName, data.loginExpiresAtMs);
          else clearAccountLoginFlag(flagName);
          this.loginState = {
            ...this.loginState,
            [account.partition]: {
              loggedIn: ok,
              expiresAt: (data && data.loginExpiresAtMs) || null,
              checkedAt: Date.now(),
            },
          };
          resolve(ok);
        });

        ipcRenderer.send("getCookie", {
          taskId,
          partition: account.partition,
          url: cfg.index,
          pt: account.pt,
          name: flagName,
        });
      });
    },

    /** 逐个检查，避免一次性打开太多 session 读取 */
    async checkAllLogins() {
      for (const account of this.list) {
        // eslint-disable-next-line no-await-in-loop
        await this.checkLogin(account);
      }
      return this.loginState;
    },

    /** 某账号的登录态，未检查过时返回 null */
    stateOf(account) {
      if (!account) return null;
      return this.loginState[account.partition] || null;
    },

    async remove(account) {
      const res = await dataRequest({
        type: "delete",
        fileName: "account",
        item: { id: account.id, date: account.date },
      });
      if (!res || res.success === false) {
        return { ok: false, message: (res && res.message) || "数据服务无响应" };
      }
      await this.load();
      return { ok: true };
    },

    /** 更新账号的发布设置并落盘 */
    async updateSettings(account, patch) {
      const settings = normalizeAccountPublishSettings({
        ...account,
        ...patch,
      });
      const res = await dataRequest({
        type: "update",
        fileName: "account",
        item: { id: account.id, date: account.date, ...settings },
      });
      if (!res || res.success === false) {
        return { ok: false, message: (res && res.message) || "保存失败" };
      }
      await this.load();
      return { ok: true, settings };
    },
  },
});
