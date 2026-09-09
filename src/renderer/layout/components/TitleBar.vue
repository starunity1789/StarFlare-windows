<template>
  <div class="title-bar">
    <img class="brand-avatar" :src="avatar" alt="" />
    <span class="brand-name">闪星者 StarFlare</span>
    <span class="brand-ver">v{{ version }}</span>

    <span v-if="active" class="ws-chip">
      <span class="dot" :style="{ background: active.color }"></span>
      {{ active.name }}
    </span>
  </div>
</template>

<script>
import avatar from "@/assets/avatar.jpg";
import { useWorkspaceStore } from "@/store/workspace";
const pkg = require("../../../../package.json");

export default {
  name: "TitleBar",
  data() {
    return { avatar, version: pkg.version };
  },
  computed: {
    active() {
      return useWorkspaceStore().active;
    },
  },
};
</script>

<style lang="scss" scoped>
.title-bar {
  height: 38px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 14px;
  background: var(--surface-2);
  border-bottom: 1px solid var(--line);
  -webkit-app-region: drag;
  user-select: none;
}
.brand-avatar {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  flex: none;
  object-fit: cover;
}
.brand-name {
  font-size: 12.5px;
  font-weight: 500;
  letter-spacing: 0.02em;
  color: var(--ink);
}
.brand-ver {
  font-family: var(--mono);
  font-size: 10.5px;
  color: var(--ink-3);
}
.ws-chip {
  margin-left: 6px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--ink);
  padding: 2px 10px 2px 8px;
  border-radius: 12px;
  background: var(--surface-3);
}
.ws-chip .dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
}
</style>
