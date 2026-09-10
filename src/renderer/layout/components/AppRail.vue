<template>
  <nav class="app-rail">
    <!-- 工作区切换：只有一个工作区时整块隐藏，单号用户感觉不到这个概念 -->
    <div v-if="wsStore.showSwitcher" class="rail-ws">
      <div class="rail-cap">
        工作区
        <span class="rail-cap-right">{{ wsStore.list.length }} / {{ maxWorkspaces }}</span>
      </div>
      <button
        v-for="w in wsStore.list"
        :key="w.id"
        class="ws-item"
        :aria-current="String(w.id === wsStore.activeId)"
        @click="switchWorkspace(w.id)"
      >
        <span class="ws-dot" :style="{ background: w.color }"></span>
        <span class="ws-name">{{ w.name }}</span>
        <span class="ws-count">{{ countOf(w.id) }}</span>
      </button>
    </div>

    <div class="rail-cap">日常</div>
    <button
      v-for="item in dailyNav"
      :key="item.path"
      class="rail-item"
      :aria-current="String(isActive(item.path))"
      @click="go(item.path)"
    >
      <span class="rail-ic">{{ item.icon }}</span>
      {{ item.title }}
    </button>

    <div class="rail-cap">配置</div>
    <button
      v-for="item in configNav"
      :key="item.path"
      class="rail-item"
      :aria-current="String(isActive(item.path))"
      @click="go(item.path)"
    >
      <span class="rail-ic">{{ item.icon }}</span>
      {{ item.title }}
      <span v-if="item.path === '/accounts' && expiringCount" class="rail-badge">
        {{ expiringCount }}
      </span>
    </button>

    <div class="rail-foot">
      <div>{{ chromeLabel }}</div>
      <div>串行 · 同平台间隔 · 熔断开</div>
    </div>
  </nav>
</template>

<script>
import { ipcRenderer } from "electron";
import { useWorkspaceStore } from "@/store/workspace";
import { useAccountsStore } from "@/store/accounts";
import { MAX_WORKSPACES } from "../../../shared/workspace.js";

export default {
  name: "AppRail",
  data() {
    return {
      maxWorkspaces: MAX_WORKSPACES,
      chromeLabel: "Chrome 未配置",
      dailyNav: [
        { path: "/publish", title: "发布台", icon: "✎" },
        { path: "/queue", title: "发布队列", icon: "≡" },
        { path: "/history", title: "发布历史", icon: "◷" },
      ],
      configNav: [
        { path: "/accounts", title: "账号中心", icon: "◉" },
        { path: "/risk", title: "风控设置", icon: "⛨" },
      ],
    };
  },
  computed: {
    wsStore() {
      return useWorkspaceStore();
    },
    accountsStore() {
      return useAccountsStore();
    },
    /** 登录态已失效或临近过期的账号数，提示到账号中心处理 */
    expiringCount() {
      const map = this.accountsStore.loginState || {};
      let n = 0;
      for (const a of this.accountsStore.list) {
        const st = map[a.partition];
        if (st && st.loggedIn === false) n += 1;
      }
      return n;
    },
  },
  async mounted() {
    try {
      const res = await ipcRenderer.invoke("chrome:getPath");
      this.chromeLabel =
        res && res.path
          ? `Chrome ${res.displayName || "已连接"}`
          : "Chrome 未配置";
    } catch (_) {
      this.chromeLabel = "Chrome 未配置";
    }
  },
  methods: {
    isActive(path) {
      return this.$route.path === path;
    },
    go(path) {
      if (this.$route.path !== path) this.$router.push(path);
    },
    countOf(wsId) {
      return this.accountsStore.list.filter((a) => a.wsId === wsId).length;
    },
    async switchWorkspace(id) {
      await this.wsStore.setActive(id);
    },
  },
};
</script>

<style lang="scss" scoped>
.app-rail {
  width: 196px;
  border-right: 1px solid var(--line);
  flex: none;
  background: var(--rail);
  padding: 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
}

.rail-cap {
  font-family: Consolas, "Courier New", monospace;
  font-size: 9px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--ink-3);
  padding: 12px 8px 5px;
  display: flex;
  align-items: center;
}
.rail-cap-right {
  margin-left: auto;
  letter-spacing: 0;
}

.rail-ws {
  background: rgba(255, 255, 255, 0.05);
  border-radius: 5px;
  padding: 4px 7px 7px;
  margin-bottom: 6px;
}
.rail-ws .rail-cap {
  padding: 6px 4px 5px;
}

.ws-item,
.rail-item {
  all: unset;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border-radius: 4px;
  color: var(--ink-2);
  font-size: 13px;
  cursor: pointer;
  box-sizing: border-box;
  width: 100%;
}
.ws-item {
  padding: 6px 7px;
  font-size: 12.5px;
}
.ws-item:hover,
.rail-item:hover {
  background: rgba(255, 255, 255, 0.05);
  color: #fff;
}
.ws-item:focus-visible,
.rail-item:focus-visible {
  outline: 2px solid var(--flare);
  outline-offset: -2px;
}
.ws-item[aria-current="true"],
.rail-item[aria-current="true"] {
  background: rgba(255, 255, 255, 0.09);
  color: #fff;
  font-weight: 500;
}
.rail-item[aria-current="true"] .rail-ic {
  color: var(--flare);
}

.ws-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}
.ws-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ws-count {
  margin-left: auto;
  font-family: Consolas, monospace;
  font-size: 10px;
  color: var(--ink-3);
}

.rail-ic {
  width: 15px;
  display: grid;
  place-items: center;
  color: var(--ink-3);
  flex: none;
}

.rail-badge {
  margin-left: auto;
  font-family: Consolas, monospace;
  font-size: 10px;
  background: var(--bad);
  color: #fff;
  padding: 0 5px;
  border-radius: 8px;
  font-weight: 600;
}

.rail-foot {
  margin-top: auto;
  padding: 10px 10px 2px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
  font-family: Consolas, monospace;
  font-size: 10px;
  color: var(--ink-3);
  line-height: 1.7;
}
</style>
