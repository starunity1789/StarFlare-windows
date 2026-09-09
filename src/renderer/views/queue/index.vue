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
          随机间隔 {{ pacing.minGapMinutes }}–{{ pacing.maxGapMinutes }} 分钟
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
        <el-tag type="warning" size="small">进行中</el-tag>
        <span class="muted">队列中还有 {{ queued }} 个任务</span>
      </div>
    </el-card>

    <p class="foot-note">
      逐平台的实时时间线、预检清单与倒计时确认属于 P3 / P4 的内容，尚未接入。
      当前这一页只反映策略与队列的整体状态。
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
      return this.running ? "有任务正在执行" : "空闲";
    },
  },
  async created() {
    const s = await readSettings();
    if (s.pacing) this.pacing = { ...this.pacing, ...s.pacing };
    if (s.humanize) this.humanize = { ...this.humanize, ...s.humanize };
    this.refresh();
    this.timer = setInterval(this.refresh, 3000);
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
      } catch (_) {
        /* 主进程还没起来时忽略 */
      }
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
.page-shell {
  padding: 20px 24px 32px;
  overflow-y: auto;
  height: 100%;
  box-sizing: border-box;
  max-width: 900px;
}
.page-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 16px;
}
.page-title { margin: 0; font-size: 18px; font-weight: 700; }
.page-desc { margin: 4px 0 0; font-size: 12.5px; color: var(--ink-2); max-width: 62ch; }
.section-card { margin-bottom: 14px; }
.card-header { display: flex; align-items: center; gap: 10px; font-weight: 600; font-size: 13px; }
.muted { color: var(--ink-3); font-size: 12px; font-weight: 400; margin-left: auto; }
.chips { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.empty { padding: 28px 0; text-align: center; color: var(--ink-3); font-size: 13px; line-height: 1.9; }
.running { display: flex; align-items: center; gap: 10px; }
.foot-note {
  font-size: 11.5px;
  color: var(--ink-3);
  line-height: 1.7;
  border-left: 2px solid var(--line);
  padding-left: 11px;
}
</style>
