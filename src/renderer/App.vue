<template>
  <div id="app">
    <c-header></c-header>
    <div class="app-body">
      <transition name="fade" mode="out-in">
        <router-view></router-view>
      </transition>
    </div>
  </div>
</template>

<script setup>
import CHeader from "./components/title";
</script>

<style>
#app {
  background: var(--bg);
  color: var(--ink);
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
}

.app-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  /* 标题栏是 position: fixed，不占文档流。原先没有让位，正文一直被它盖着一截。 */
  padding-top: 38px;
  box-sizing: border-box;
}

.app-body > * {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
</style>
