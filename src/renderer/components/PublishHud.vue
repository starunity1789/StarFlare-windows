<template>
  <div v-if="visible" class="publish-hud">
    <span class="hud-dot" :class="{ waiting: phase === 'gap' }"></span>
    <span class="hud-main">
      <template v-if="phase === 'gap'">
        同平台间隔等待 {{ formatMs(snapshot.remainMs) }}后开始
        <strong>{{ snapshot.platform }}</strong>
      </template>
      <template v-else>
        <strong>{{ snapshot.platform || "发布中" }}</strong>
        <span v-if="snapshot.step" class="hud-step">· {{ snapshot.step }}</span>
      </template>
    </span>
    <span class="hud-time">{{ formatMs(snapshot.elapsedMs) }}</span>
    <span v-if="queued" class="hud-queued">还有 {{ queued }} 个</span>
  </div>
</template>

<script>
import { ipcRenderer } from "electron";

/**
 * 常驻发布状态条。
 *
 * 「发布队列」页也显示这些信息，但发布期间「确认发布账号」弹窗一直开着，
 * 用户根本切不过去 —— 等于把进度放在了发布时唯一到不了的地方。
 * 这条固定在右下角，层级压过弹窗，在哪一页都看得见。
 */
export default {
  name: "PublishHud",
  data() {
    return {
      snapshot: { phase: "idle", platform: "", step: "" },
      queued: 0,
      timer: null,
    };
  },
  computed: {
    phase() {
      return this.snapshot.phase;
    },
    visible() {
      return this.phase === "running" || this.phase === "gap";
    },
  },
  mounted() {
    this.timer = setInterval(this.refresh, 1000);
    this.refresh();
  },
  beforeDestroy() {
    if (this.timer) clearInterval(this.timer);
  },
  methods: {
    async refresh() {
      try {
        const res = await ipcRenderer.invoke("publish:queueStatus");
        if (!res) return;
        this.queued = res.queued || 0;
        if (res.running) this.snapshot = res.running;
      } catch (_) {
        /* 主进程未就绪时忽略 */
      }
    },
    formatMs(ms) {
      const total = Math.max(0, Math.round((ms || 0) / 1000));
      const m = Math.floor(total / 60);
      const s = total % 60;
      return m ? `${m} 分 ${s} 秒` : `${s} 秒`;
    },
  },
};
</script>

<style scoped>
.publish-hud {
  position: fixed;
  right: 18px;
  bottom: 18px;
  /* el-dialog 的遮罩是 2000+，必须压过它 */
  z-index: 4000;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 560px;
  padding: 9px 14px;
  border-radius: 6px;
  background: var(--surface-2, #1b2230);
  border: 1px solid var(--line, #2c3647);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
  font-size: 12.5px;
  color: var(--ink, #e6ecf5);
  pointer-events: none;
}
.hud-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
  background: var(--flare, #f0b429);
  animation: hud-pulse 1.4s ease-in-out infinite;
}
.hud-dot.waiting {
  background: var(--ink-3, #8794a6);
  animation: none;
}
@keyframes hud-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.25;
  }
}
.hud-main {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hud-step {
  color: var(--flare, #f0b429);
  margin-left: 4px;
}
.hud-time,
.hud-queued {
  flex: none;
  font-family: var(--mono, Consolas, monospace);
  font-size: 11px;
  color: var(--ink-3, #8794a6);
}
</style>
