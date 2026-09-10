<template>
  <div class="page-shell">
    <div class="page-header">
      <div>
        <h1 class="page-title">发布队列</h1>
        <p class="page-desc">
          串行执行，一次只操作一个平台。队列只在这台电脑运行，窗口关闭或系统休眠会中断。
        </p>
      </div>
      <el-button size="small" type="danger" plain :disabled="!running" @click="abort">
        中止全部
      </el-button>
    </div>

    <el-card class="section-card" shadow="never">
      <div slot="header" class="card-header"><span>当前策略</span></div>
      <div class="chips">
        <el-tag size="small">串行</el-tag>
        <el-tag size="small">
          同平台间隔 {{ pacing.minGapMinutes }}–{{ pacing.maxGapMinutes }} 分钟
        </el-tag>
        <el-tag v-if="pacing.avoidRoundClock" size="small">避开整点</el-tag>
        <el-tag v-if="humanize.enabled" size="small">
          逐字输入 · {{ speedLabel }}
        </el-tag>
        <el-tag v-if="humanize.mouseTrail" size="small">鼠标轨迹</el-tag>
        <el-tag size="small" :type="breaker.tripped ? 'danger' : 'success'">
          熔断 {{ breaker.consecutive }} / {{ breaker.threshold }}
        </el-tag>
        <el-button
          v-if="breaker.tripped"
          size="mini"
          style="margin-left: auto"
          @click="resetBreaker"
          >解除熔断</el-button
        >
      </div>
    </el-card>

    <el-card class="section-card" shadow="never">
      <div slot="header" class="card-header">
        <span>运行状态</span>
        <span class="muted">{{ statusText }}</span>
      </div>
      <div v-if="!running" class="empty">
        当前没有正在执行的发布任务。<br />
        到「发布台」选视频发布后，这里会显示各平台的进度。
      </div>
      <div v-else class="running">
        <template v-if="snapshot.phase === 'gap'">
          <el-tag type="info" size="small">间隔等待</el-tag>
          <span class="run-line">
            同平台连发，按风控设置等待 {{ formatMs(snapshot.remainMs) }}后开始
            <strong>{{ snapshot.platform }}</strong>
          </span>
        </template>
        <template v-else-if="snapshot.phase === 'running'">
          <el-tag type="warning" size="small">进行中</el-tag>
          <span class="run-line">
            正在执行 <strong>{{ snapshot.platform }}</strong>
            <template v-if="snapshot.step">
              · <span class="step-text">{{ snapshot.step }}</span>
            </template>
            ，已运行 {{ formatMs(snapshot.elapsedMs) }}
            <span class="muted">
              （超过 {{ Math.round((snapshot.watchdogMs || 0) / 60000) }}
              分钟无回执会自动跳过，不会卡住后面的平台）
            </span>
          </span>
        </template>
        <template v-else>
          <el-tag type="warning" size="small">进行中</el-tag>
        </template>
        <span class="muted queued-count">队列中还有 {{ queued }} 个任务</span>
      </div>
    </el-card>

    <p class="foot-note">
      这里显示当前平台、已运行时长与间隔倒计时。逐平台的完整时间线、预检清单与
      倒计时确认属于 P3 / P4 的内容，尚未接入。
    </p>
  </div>
</template>

<script>
import { ipcRenderer } from "electron";
import { readSettings } from "@/utils/library";

export default {
  name: "PublishQueue",
  data() {
    return {
      running: false,
      queued: 0,
      breaker: { consecutive: 0, threshold: 2, tripped: false },
      snapshot: { phase: "idle", platform: "" },
      pacing: { minGapMinutes: 3, maxGapMinutes: 8, avoidRoundClock: true },
      humanize: { enabled: true, speed: "normal", mouseTrail: true },
      timer: null,
    };
  },
  computed: {
    speedLabel() {
      return { fast: "快", normal: "中", slow: "慢" }[this.humanize.speed] || "中";
    },
    statusText() {
      if (this.breaker.tripped) return "已熔断，后续平台被跳过";
      if (this.snapshot.phase === "gap") return "平台间隔等待中";
      return this.running ? "有任务正在执行" : "空闲";
    },
  },
  async created() {
    const s = await readSettings();
    if (s.pacing) this.pacing = { ...this.pacing, ...s.pacing };
    if (s.humanize) this.humanize = { ...this.humanize, ...s.humanize };
    this.refresh();
    this.timer = setInterval(this.refresh, 1000);
  },
  beforeDestroy() {
    if (this.timer) clearInterval(this.timer);
  },
  methods: {
    async refresh() {
      try {
        const res = await ipcRenderer.invoke("publish:queueStatus");
        if (!res) return;
        this.running = !!res.busy;
        this.queued = res.queued || 0;
        if (res.breaker) this.breaker = res.breaker;
        if (res.running) this.snapshot = res.running;
      } catch (_) {
        /* 主进程还没起来时忽略 */
      }
    },
    formatMs(ms) {
      const total = Math.max(0, Math.round((ms || 0) / 1000));
      const m = Math.floor(total / 60);
      const sec = total % 60;
      return m ? `${m} 分 ${sec} 秒` : `${sec} 秒`;
    },
    async resetBreaker() {
      try {
        await ipcRenderer.invoke("publish:resetBreaker");
        this.$message.success("已解除熔断");
        this.refresh();
      } catch (e) {
        this.$message.error("解除失败：" + (e && e.message));
      }
    },
    abort() {
      ipcRenderer.send("puppeteerFile:cancelAll", { reason: "用户中止全部" });
      this.$message.info("已发出中止指令");
      setTimeout(this.refresh, 500);
    },
  },
};
</script>

<style lang="scss" scoped>
/* 同上 */
.step-text {
  color: var(--flare);
}
.run-line {
  font-size: 13px;
  line-height: 1.7;
}
.queued-count {
  margin-left: auto;
}
.page-shell {
  max-width: 900px;
}
.chips { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.running { display: flex; align-items: center; gap: 10px; }
.foot-note {
  font-size: 11.5px;
  color: var(--ink-3);
  line-height: 1.7;
  border-left: 2px solid var(--line);
  padding-left: 11px;
}
</style>
