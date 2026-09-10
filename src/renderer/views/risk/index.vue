<template>
  <div class="page-shell">
    <div class="page-header">
      <div>
        <h1 class="page-title">风控设置</h1>
        <p class="page-desc">
          这几组是相对上游新增的核心改造。默认按最保守配置，改完立即生效，不用重启。
        </p>
      </div>
      <el-button size="small" @click="restoreDefaults">恢复保守默认</el-button>
    </div>

    <el-card class="section-card" shadow="never">
      <div slot="header" class="card-header">
        <span class="idx">1</span><span>发布节奏</span>
        <span class="muted">对应措施 ②</span>
      </div>

      <div class="opt">
        <div class="opt-text">
          <div class="opt-title">同平台多账号之间随机等待</div>
          <div class="opt-desc">
            仅在连续两个任务落在<strong>同一平台</strong>时生效：同一平台的多个账号
            在几分钟内从同一台机器发布，站内是能关联上的。不同平台之间互相看不到
            对方的时间，所以一批里换平台会直接连发，不再干等。
          </div>
        </div>
        <div class="opt-ctl">
          <el-input-number
            v-model="form.pacing.minGapMinutes"
            :min="0"
            :max="60"
            :step="1"
            size="mini"
            controls-position="right"
            style="width: 96px"
          />
          <span class="sep">–</span>
          <el-input-number
            v-model="form.pacing.maxGapMinutes"
            :min="form.pacing.minGapMinutes"
            :max="120"
            :step="1"
            size="mini"
            controls-position="right"
            style="width: 96px"
          />
          <span class="unit">分钟</span>
        </div>
      </div>

      <div class="opt">
        <div class="opt-text">
          <div class="opt-title">避开整点与半点</div>
          <div class="opt-desc">
            自动把落在 :00 / :30 前后 90 秒的时刻错开。大量账号都倾向于整点发，
            扎堆本身就是特征。
          </div>
        </div>
        <div class="opt-ctl">
          <el-switch v-model="form.pacing.avoidRoundClock" />
        </div>
      </div>

      <div class="opt">
        <div class="opt-text">
          <div class="opt-title">启用随机间隔</div>
          <div class="opt-desc">
            关掉后同平台的多个账号也会连续执行。只用一个工作区、每个平台一个账号时，
            这一项本来就不会触发。
          </div>
        </div>
        <div class="opt-ctl">
          <el-switch v-model="form.pacing.enabled" />
        </div>
      </div>
    </el-card>

    <el-card class="section-card" shadow="never">
      <div slot="header" class="card-header">
        <span class="idx">2</span><span>失败处理</span>
        <span class="muted">对应措施 ⑧⑩</span>
      </div>

      <div class="opt">
        <div class="opt-text">
          <div class="opt-title">熔断阈值</div>
          <div class="opt-desc">
            连续失败达到次数后停止整个队列。反复重试是最典型的机器人特征。
            设为 0 表示不熔断。
          </div>
        </div>
        <div class="opt-ctl">
          <el-input-number
            v-model="form.pacing.breakerThreshold"
            :min="0"
            :max="10"
            size="mini"
            controls-position="right"
            style="width: 96px"
          />
          <span class="unit">次</span>
        </div>
      </div>

      <div class="opt">
        <div class="opt-text">
          <div class="opt-title">保存失败现场</div>
          <div class="opt-desc">
            判定发布异常时保存整页截图与页面 HTML 到本机。平台改版导致的失败，
            这份现场是修复的唯一依据。
          </div>
        </div>
        <div class="opt-ctl">
          <el-tag size="mini" type="success">始终开启</el-tag>
          <el-button size="mini" @click="openForensics">打开目录</el-button>
        </div>
      </div>
    </el-card>

    <el-card class="section-card" shadow="never">
      <div slot="header" class="card-header">
        <span class="idx">3</span><span>操作拟人化</span>
        <span class="muted">对应措施 ⑦</span>
      </div>

      <div class="opt">
        <div class="opt-text">
          <div class="opt-title">逐字符输入</div>
          <div class="opt-desc">
            标题与正文按字符输入并带随机停顿，不整段赋值。发布器内部直接操作 DOM
            的部分绕不过去，覆盖的是填标题、正文、标签这些主要输入动作。
          </div>
        </div>
        <div class="opt-ctl">
          <el-select v-model="form.humanize.speed" size="mini" style="width: 110px">
            <el-option label="快" value="fast" />
            <el-option label="中" value="normal" />
            <el-option label="慢" value="slow" />
          </el-select>
          <el-switch v-model="form.humanize.enabled" />
        </div>
      </div>

      <div class="opt">
        <div class="opt-text">
          <div class="opt-title">鼠标移动轨迹</div>
          <div class="opt-desc">
            点击前先把指针移到目标附近并停留，落点在中心附近抖动，
            不每次精确命中正中心。
          </div>
        </div>
        <div class="opt-ctl">
          <el-switch v-model="form.humanize.mouseTrail" />
        </div>
      </div>
    </el-card>

    <el-card class="section-card" shadow="never">
      <div slot="header" class="card-header">
        <span class="idx">4</span><span>浏览器身份</span>
        <span class="muted">对应措施 ⑤⑥</span>
      </div>
      <p class="section-tip">
        「使用真实浏览器」是<strong>每个账号</strong>独立的开关，在
        <el-link type="primary" :underline="false" @click="$router.push('/accounts')"
          >账号中心</el-link
        >
        里逐个设置 —— 有的平台走真实 Chrome 更稳，有的反而是内置窗口更稳，
        这个只能按平台实测决定。
      </p>
      <p class="section-tip">
        每个「工作区 × 平台」使用各自独立的 Chrome profile，登录态互不影响。
        启动前会自动修正上一次的退出状态并清理残留锁文件。
      </p>
    </el-card>

    <div class="footer-bar">
      <span class="muted">{{ savedHint }}</span>
      <el-button type="primary" :loading="saving" @click="save">保存设置</el-button>
    </div>
  </div>
</template>

<script>
import { ipcRenderer } from "electron";
import { readSettings, writeSettings } from "@/utils/library";

/** 与主进程 settingsStore.js 的默认值保持一致 */
function defaultForm() {
  return {
    pacing: {
      enabled: true,
      minGapMinutes: 3,
      maxGapMinutes: 8,
      avoidRoundClock: true,
      breakerThreshold: 2,
    },
    humanize: {
      enabled: true,
      speed: "normal",
      mouseTrail: true,
    },
  };
}

export default {
  name: "RiskSettings",
  data() {
    return {
      saving: false,
      savedHint: "",
      form: defaultForm(),
    };
  },
  async created() {
    const s = await readSettings();
    const d = defaultForm();
    this.form = {
      pacing: { ...d.pacing, ...(s.pacing || {}) },
      humanize: { ...d.humanize, ...(s.humanize || {}) },
    };
  },
  methods: {
    async save() {
      if (this.form.pacing.maxGapMinutes < this.form.pacing.minGapMinutes) {
        this.$message.warning("间隔上限不能小于下限");
        return;
      }
      this.saving = true;
      try {
        await writeSettings({
          pacing: this.form.pacing,
          humanize: this.form.humanize,
        });
        this.savedHint = `已保存 ${new Date().toLocaleTimeString()}，立即生效`;
        this.$message.success("设置已保存");
      } catch (e) {
        this.$message.error("保存失败：" + (e && e.message));
      } finally {
        this.saving = false;
      }
    },
    restoreDefaults() {
      this.form = defaultForm();
      this.$message.info("已恢复默认值，记得点保存");
    },
    async openForensics() {
      try {
        const res = await ipcRenderer.invoke("app:openForensics");
        if (res && !res.ok) {
          this.$message.warning(`打不开目录：${res.message || ""}`);
        }
      } catch (e) {
        this.$message.warning("打不开目录：" + (e && e.message));
      }
    },
  },
};
</script>

<style lang="scss" scoped>
/* 设置项说明是长句，限制行宽便于阅读 */
.page-shell {
  max-width: 900px;
}
.idx {
  font-family: var(--mono);
  font-size: 10px;
  color: var(--flare);
  border: 1px solid var(--flare-line);
  background: var(--flare-soft);
  padding: 1px 6px;
  border-radius: 3px;
}
.opt {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line-soft);
}
.opt:last-child {
  border-bottom: none;
}
.opt-text {
  flex: 1;
  min-width: 0;
}
.opt-title {
  font-size: 13px;
  font-weight: 500;
}
.opt-desc {
  font-size: 11.5px;
  color: var(--ink-3);
  margin-top: 3px;
  line-height: 1.6;
  max-width: 58ch;
}
.opt-ctl {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 2px;
}
.sep,
.unit {
  color: var(--ink-3);
  font-size: 12px;
}
.footer-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: flex-end;
  padding-top: 8px;
}
</style>
