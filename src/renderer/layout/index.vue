<template>
  <div class="app-wrapper">
    <div class="title-strip" :style="{ background: activeColor }"></div>
    <div class="layout-body">
      <AppRail />
      <div class="main-container">
        <app-main />
      </div>
    </div>
    <PublishHud />
  </div>
</template>

<script>
import AppMain from "./components/AppMain";
import AppRail from "./components/AppRail";
import PublishHud from "@/components/PublishHud.vue";
import { useWorkspaceStore } from "@/store/workspace";
import { useAccountsStore } from "@/store/accounts";

export default {
  name: "AppLayout",
  components: { AppMain, AppRail, PublishHud },
  computed: {
    /** 顶部那道色条取当前工作区的身份色，用来防止发错号 */
    activeColor() {
      const ws = useWorkspaceStore();
      return (ws.active && ws.active.color) || "#2F6BD8";
    },
  },
  async created() {
    const ws = useWorkspaceStore();
    if (!ws.loaded) await ws.load();
    const accounts = useAccountsStore();
    if (!accounts.loaded) await accounts.load();
  },
};
</script>

<style lang="scss" scoped>
.app-wrapper {
  height: 100%;
  width: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.title-strip {
  height: 3px;
  flex: none;
}
.layout-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.main-container {
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--bg);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
</style>
