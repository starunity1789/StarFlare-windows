<template>
  <el-dialog
    title="发射台"
    :visible.sync="visible"
    width="1240px"
    top="4vh"
    append-to-body
    :close-on-click-modal="false"
    custom-class="launchpad-dialog"
    @close="onClose"
  >
    <!-- 视频文件：两栏共用，放最上面一条 -->
    <div class="lp-file">
      <span class="lp-file-label">视频</span>
      <span class="lp-file-path" :title="filePath">{{ filePath || "—" }}</span>
      <el-button size="mini" @click="copy(filePath, '视频路径')">复制路径</el-button>
      <el-button size="mini" @click="openFolder">打开所在文件夹</el-button>
    </div>
    <div class="lp-file-hint">
      在平台的「选择文件」窗口里，把路径粘进文件名栏回车，比一层层翻文件夹快。
    </div>

    <div class="lp-cols">
      <!-- 左栏：文案。整块可直接框选，Ctrl+C 复制 -->
      <section class="lp-col lp-col-text">
        <header class="lp-col-head">
          <span class="lp-col-title">文案</span>
          <span class="lp-col-sub">可直接框选后 Ctrl+C，也可点右侧「复制」</span>
        </header>

        <div v-for="f in fields" :key="f.key" class="lp-field">
          <div class="lp-field-head">
            <span class="lp-label">{{ f.label }}</span>
            <el-button
              size="mini"
              type="text"
              :disabled="!f.value"
              @click="copy(f.value, f.label)"
              >复制</el-button
            >
          </div>
          <div
            class="lp-value"
            :class="{ 'is-empty': !f.value, 'is-long': f.key === 'description' }"
          >{{ f.value || "（空）" }}</div>
        </div>
      </section>

      <!-- 右栏：平台 -->
      <section class="lp-col lp-col-pt">
        <header class="lp-col-head">
          <span class="lp-col-title">平台</span>
          <span class="lp-col-actions">
            <span class="lp-col-sub">
              <template v-if="warming">正在后台预热发布页…</template>
              <template v-else>{{ doneCount }} / {{ rows.length }} 已完成</template>
            </span>
            <el-checkbox
              :value="autoWarm"
              class="lp-warm-toggle"
              @change="setAutoWarm"
              >自动预热</el-checkbox
            >
            <el-button
              size="mini"
              :loading="openingAll"
              :disabled="!rows.length"
              @click="openAll()"
              >全部打开</el-button
            >
          </span>
        </header>

        <div v-for="row in rows" :key="row.id" class="lp-row" :class="{ done: row.done }">
          <div class="lp-row-main">
            <span class="lp-check">{{ row.done ? "✓" : "○" }}</span>
            <span class="lp-pt">{{ row.pt }}</span>
            <span class="lp-ws">{{ row.phone }}</span>
          </div>
          <div class="lp-row-state">
            <template v-if="row.done">已发布</template>
            <template v-else-if="row.opening">正在打开…</template>
            <template v-else-if="row.error">
              <span class="lp-row-error" :title="row.error">打开失败：{{ row.error }}</span>
            </template>
            <template v-else-if="row.opened">已打开，等待你发布</template>
            <template v-else>未开始</template>
          </div>
          <div class="lp-row-actions">
            <el-button size="mini" :loading="row.opening" @click="open(row)">
              {{ row.opened ? "重新打开" : "打开发布页" }}
            </el-button>
            <el-button
              size="mini"
              :type="row.done ? 'success' : 'primary'"
              :plain="!row.done"
              @click="toggleDone(row)"
            >
              {{ row.done ? "撤销" : "已发布" }}
            </el-button>
          </div>
        </div>

        <p class="lp-pt-tip">
          点「打开发布页」会用这个工作区专属的 Chrome 打开对应平台，账号身份不会串。
          在浏览器里手动上传发布完，回来点一下「已发布」。
          <br />
          开着「自动预热」时，发射台一弹出就在后台把这些页面拉起来了——平台后台页
          本身要几秒才出得来，趁你看文案的工夫先加载完。发完先别关浏览器窗口，
          留着的话再打开是秒开。
        </p>
      </section>
    </div>

    <div slot="footer" class="dialog-footer">
      <span class="lp-foot-hint">
        <template v-if="doneCount < rows.length">
          还有 {{ rows.length - doneCount }} 个平台未标记完成
        </template>
        <template v-else>全部完成，可以归档了</template>
      </span>
      <el-button @click="visible = false">关闭</el-button>
      <el-button
        type="primary"
        :disabled="doneCount === 0"
        :loading="saving"
        @click="finish"
        >完成并记录</el-button
      >
    </div>
  </el-dialog>
</template>

<script>
import { ipcRenderer, shell, clipboard } from "electron";
import path from "path";
import dataRequest from "@/utils/dataRequest";
import ptConfig from "@/utils/configUrl";
import { readSettings, writeSettings } from "@/utils/library";
import { buildPartition } from "../../shared/workspace.js";

/** 批量打开时各平台启动之间的错峰，避免同一瞬间冷启动多个 Chrome 抢磁盘 */
const OPEN_STAGGER_MS = 250;

/**
 * 发射台：全手动发布。
 *
 * 自动化替用户操作平台页面，绝大多数故障都出在那里——选择器会失效、页面状态
 * 会误判、时序会打架，而且每个平台改版一次就要重修一次。这里只做两件自动化
 * 真正可靠的事：把浏览器开到正确的账号身份上，以及把文案摊在手边。
 * 上传和发布交回给人。
 *
 * 布局上文案与平台左右分栏、不套内层滚动条：用户要靠鼠标框选 + Ctrl+C 取文案，
 * 一旦出现内部滚动条，拖选就会变成滚动，非常难用。
 */
export default {
  name: "LaunchPad",
  data() {
    return {
      visible: false,
      saving: false,
      openingAll: false,
      warming: false,
      autoWarm: true,
      filePath: "",
      text: { title: "", shortTitle: "", description: "", tags: [] },
      meta: {},
      rows: [],
    };
  },
  computed: {
    doneCount() {
      return this.rows.filter((r) => r.done).length;
    },
    fields() {
      const t = this.text;
      return [
        { key: "title", label: "标题", value: t.title },
        { key: "shortTitle", label: "视频号短标题", value: t.shortTitle },
        {
          key: "tags",
          label: "标签",
          value: (t.tags || [])
            .map((x) => (String(x).startsWith("#") ? x : `#${x}`))
            .join(" "),
        },
        { key: "description", label: "简介", value: t.description },
      ];
    },
  },
  methods: {
    /**
     * @param {object} payload
     * @param {string} payload.filePath 视频文件绝对路径
     * @param {object} payload.text 标题/短标题/简介/标签
     * @param {object[]} payload.platforms 勾选的账号节点
     * @param {object} [payload.meta] 归档时一并写进记录的补充字段
     */
    open_(payload = {}) {
      this.filePath = payload.filePath || "";
      this.text = {
        title: "",
        shortTitle: "",
        description: "",
        tags: [],
        ...(payload.text || {}),
      };
      this.meta = payload.meta || {};
      this.rows = (payload.platforms || []).map((p) => ({
        id: p.id,
        pt: p.pt,
        wsId: p.wsId,
        phone: p.phone,
        opened: false,
        opening: false,
        done: false,
        error: "",
      }));
      this.saving = false;
      this.visible = true;

      // 设置读回来之前先不预热：默认值猜错就是凭空弹出几个浏览器窗口
      readSettings()
        .then((s) => {
          this.autoWarm = s.launchpadAutoWarm !== false;
          if (this.autoWarm && this.visible && this.rows.length) {
            this.warmUp();
          }
        })
        .catch((e) => console.error("[launchpad] 读取预热设置失败:", e));
    },
    copy(value, label) {
      if (!value) return;
      try {
        clipboard.writeText(String(value));
        this.$message.success(`已复制${label}`);
      } catch (e) {
        this.$message.error("复制失败：" + ((e && e.message) || e));
      }
    },
    openFolder() {
      if (!this.filePath) return;
      // 直接定位到文件本身，省得再在文件夹里找
      shell.showItemInFolder(this.filePath);
    },
    /** @param {boolean} [silent] 批量打开时不逐条弹提示，失败原因留在行上 */
    async open(row, silent = false) {
      const cfg = ptConfig[row.pt];
      if (!cfg || !cfg.upload) {
        row.error = "没有这个平台的发布页地址";
        if (!silent) this.$message.error(`没有${row.pt}的发布页地址`);
        return false;
      }
      row.opening = true;
      row.error = "";
      try {
        const res = await ipcRenderer.invoke("launchpad:open", {
          wsId: row.wsId,
          pt: row.pt,
          url: cfg.upload,
        });
        if (!res || !res.ok) {
          row.error = (res && res.message) || "未知原因";
          if (!silent) {
            this.$message.error(`${row.pt} 打开失败：${row.error}`);
          }
          return false;
        }
        row.opened = true;
        if (!silent) {
          this.$message.success(
            `已用「${row.phone}」的浏览器打开${row.pt}发布页`
          );
        }
        return true;
      } finally {
        row.opening = false;
      }
    },
    /**
     * 一次性把所有平台的发布页都拉起来。
     *
     * 慢的不是 Chrome —— 实测冷启动到窗口出现约 0.3 秒。慢的是平台后台页自己：
     * 首字节 0.5~2.5 秒（快手偶尔到 6 秒），之后还有几 MB JS。这段时间应用改不了，
     * 只能让它们并行地流逝，而不是一个等完再等下一个。
     *
     * 所以这里齐头并进，只在「启动」之间留很小的错峰，避免同一瞬间冷启动多个
     * Chrome 抢磁盘。原来每个之间干等 1200ms，4 个平台白白多花 3.6 秒。
     */
    async openAll(silent = false) {
      const pending = this.rows.filter((r) => !r.done);
      if (!pending.length) {
        if (!silent) this.$message.info("没有待发布的平台");
        return 0;
      }
      this.openingAll = true;
      let ok = 0;
      try {
        const results = await Promise.all(
          pending.map((row, i) =>
            new Promise((r) => setTimeout(r, i * OPEN_STAGGER_MS)).then(() =>
              this.open(row, true)
            )
          )
        );
        ok = results.filter(Boolean).length;
      } finally {
        this.openingAll = false;
      }
      const failed = pending.length - ok;
      if (failed) {
        this.$message.error(
          `${failed} 个平台没打开，看平台列表里的原因`
        );
      } else if (ok && !silent) {
        this.$message.success(`已打开 ${ok} 个平台的发布页`);
      }
      return ok;
    },
    /**
     * 预热：发射台一弹出就在后台把发布页拉起来。
     *
     * 用户读文案、复制标题这几十秒，平台页面已经在加载了；等他真要去传视频时
     * 页面通常已经就绪。这不是省时间，是把等待挪到用户本来就在忙的时段。
     */
    async warmUp() {
      this.warming = true;
      try {
        await this.openAll(true);
      } finally {
        this.warming = false;
      }
    },
    async setAutoWarm(value) {
      this.autoWarm = !!value;
      try {
        await writeSettings({ launchpadAutoWarm: this.autoWarm });
      } catch (e) {
        console.error("[launchpad] 保存预热设置失败:", e);
      }
    },
    toggleDone(row) {
      row.done = !row.done;
    },
    async finish() {
      const done = this.rows.filter((r) => r.done);
      if (!done.length) return;
      this.saving = true;
      const currentDate = new Date().toISOString().slice(0, 10);
      const selectedFile = this.filePath ? path.basename(this.filePath) : "";
      let ok = 0;
      let failed = "";
      try {
        for (const row of done) {
          const cfg = ptConfig[row.pt] || {};
          const res = await dataRequest({
            type: "add",
            fileName: "pushData",
            item: {
              ...this.meta,
              pt: row.pt,
              phone: row.phone,
              partition: buildPartition(row.wsId, row.pt),
              selectedFile,
              filePath: this.filePath,
              bt: this.text.title,
              title: this.text.title,
              description: this.text.description,
              shortTitle: this.text.shortTitle,
              tags: this.text.tags,
              url: cfg.listIndex || "",
              uploadUrl: cfg.upload || "",
              date: currentDate,
              publishMode: "manual",
              publishStatus: "success",
              publishSuccessCount: 1,
              publishFailCount: 0,
              publishAttemptCount: 1,
              republishCount: 0,
              lastPublishMessage: "手动发布",
              lastPublishAt: Date.now(),
            },
          });
          if (res && res.success === false) {
            failed = res.message || "写入失败";
            break;
          }
          ok += 1;
        }
      } catch (e) {
        failed = (e && e.message) || String(e);
      } finally {
        this.saving = false;
      }
      if (failed) {
        this.$message.error(`记录写入失败：${failed}`);
        return;
      }
      this.$message.success(`已归档 ${ok} 条发布记录`);
      this.visible = false;
      this.$emit("finished", { count: ok });
    },
    onClose() {
      this.$emit("closed");
    },
  },
};
</script>

<style>
/* 不加 scoped：要改的是 el-dialog 自身的容器 */
.launchpad-dialog {
  max-width: 96vw;
}
.launchpad-dialog .el-dialog__body {
  padding: 16px 22px 8px;
}
</style>

<style scoped>
.lp-file {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border: 1px solid var(--line);
  border-radius: 5px;
}
.lp-file-label {
  flex: none;
  font-size: 12.5px;
  color: var(--ink-3);
}
.lp-file-path {
  flex: 1;
  min-width: 0;
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--ink-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}
.lp-file-hint {
  font-size: 11.5px;
  color: var(--ink-3);
  margin: 6px 2px 14px;
  line-height: 1.6;
}

.lp-cols {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}
.lp-col {
  border: 1px solid var(--line);
  border-radius: 5px;
  padding: 12px 14px;
}
.lp-col-text {
  flex: 1.35;
  min-width: 0;
}
.lp-col-pt {
  flex: 1;
  min-width: 0;
}
.lp-col-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line-soft);
}
.lp-col-title {
  font-size: 13px;
  font-weight: 600;
}
.lp-col-sub {
  font-size: 11.5px;
  color: var(--ink-3);
}
.lp-col-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
/* 表头里的复选框：Element 默认给 label 的行高会把这一行顶歪 */
.launchpad-dialog .lp-warm-toggle {
  margin: 0;
  line-height: 1;
}
.launchpad-dialog .lp-warm-toggle .el-checkbox__label {
  font-size: 11.5px;
  color: var(--ink-3);
  padding-left: 5px;
}

.lp-field {
  margin-bottom: 12px;
}
.lp-field:last-child {
  margin-bottom: 0;
}
.lp-field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 3px;
}
.lp-label {
  font-size: 12px;
  color: var(--ink-3);
}
/* 关键：不设 max-height、不设 overflow，否则拖选会变成滚动 */
.lp-value {
  font-size: 13px;
  line-height: 1.75;
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
  cursor: text;
  background: var(--surface-2);
  border: 1px solid var(--line-soft);
  border-radius: 4px;
  padding: 8px 10px;
}
.lp-value.is-long {
  min-height: 120px;
}
.lp-value.is-empty {
  color: var(--ink-3);
}

.lp-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px solid var(--line-soft);
}
.lp-row:last-of-type {
  border-bottom: none;
}
.lp-row-main {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  width: 168px;
}
.lp-check {
  flex: none;
  width: 16px;
  text-align: center;
  color: var(--ink-3);
}
.lp-row.done .lp-check {
  color: var(--good, #3fb27f);
  font-weight: 700;
}
.lp-pt {
  font-size: 13px;
  font-weight: 500;
}
.lp-ws {
  font-size: 11.5px;
  color: var(--ink-3);
}
.lp-row-state {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  color: var(--ink-3);
}
.lp-row-error {
  color: var(--bad);
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lp-row-actions {
  flex: none;
  display: flex;
  gap: 6px;
}
.lp-pt-tip {
  margin: 12px 0 0;
  padding-top: 10px;
  border-top: 1px solid var(--line-soft);
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--ink-3);
}

.lp-foot-hint {
  float: left;
  font-size: 12px;
  color: var(--ink-3);
  line-height: 32px;
}
</style>
