<!--  -->
<template>
  <div class="window-title" v-if="!IsUseSysTitle && !IsWeb">
    <!-- 品牌区：头像 + 应用名 + 当前工作区 -->
    <div class="brand" :style="{ marginLeft: !isNotMac ? 'auto' : '' }">
      <img class="brand-avatar" src="@/assets/avatar.jpg" alt="" />
      <span class="brand-name">闪星者 StarFlare</span>
      <span class="brand-ver">v{{ appVersion }}</span>
      <span v-if="activeWorkspace" class="ws-chip">
        <span class="ws-dot" :style="{ background: activeWorkspace.color }"></span>
        {{ activeWorkspace.name }}
      </span>
    </div>
    <div style="-webkit-app-region: drag" class="title"></div>
    <div class="controls-container" v-if="isNotMac">
      <div class="windows-icon-bg" @click="Mini">
        <svg-icon icon-class="mini" class-name="icon-size"></svg-icon>
      </div>
      <div class="windows-icon-bg" @click="MixOrReduction">
        <svg-icon
          v-if="mix"
          icon-class="reduction"
          class-name="icon-size"
        ></svg-icon>
        <svg-icon v-else icon-class="mix" class-name="icon-size"></svg-icon>
      </div>
      <div class="windows-icon-bg close-icon" @click="Close">
        <svg-icon icon-class="close" class-name="icon-size"></svg-icon>
      </div>
    </div>
    <el-dialog
      title="自动更新"
      :visible.sync="dialogVisible"
      :show-close="false"
      :close-on-press-escape="false"
      :close-on-click-modal="false"
      center
      width="60%"
      top="10vh"
    >
      <el-tabs v-model="activeUpdateTab">
        <el-tab-pane label="更新记录" name="releaseNotes">
          <div v-if="releaseNoteTitle" class="release-notes-title">
            {{ releaseNoteTitle }}
          </div>
          <pre class="release-notes-body">{{
            releaseNoteBody || "暂无更新记录"
          }}</pre>
        </el-tab-pane>
        <el-tab-pane label="安装提示" name="installTips">
          <div style="color: red">提示未知来源请手动允许安装！！</div>
          <div>
            <el-image
              style="width: 50%"
              v-for="(item, index) in srcList"
              :key="index"
              :src="item"
              z-index="999999999"
              :preview-src-list="srcList"
            >
            </el-image>
          </div>
        </el-tab-pane>
      </el-tabs>

      <div v-if="percentage == 100">等待文件处理就绪...</div>
      <div class="conten">
        <el-progress
          :stroke-width="20"
          :percentage="percentage"
          :color="colors"
          :status="progressStaus"
        ></el-progress>
      </div>
    </el-dialog>
  </div>
</template>

<script>
import { useWorkspaceStore } from "@/store/workspace";
import { ipcRenderer } from "electron";
import { shouldRunDailyUpdateCheck } from "./updateCheckPolicy";
import { UPDATE_LATEST_URL } from "../../../shared/updateSource";
export default {
  computed: {
    /** 当前工作区，用于标题栏上那个色点 —— 防止发错号 */
    activeWorkspace() {
      try {
        return useWorkspaceStore().active;
      } catch (_) {
        return null;
      }
    },
  },
  data: () => ({
    appVersion: require("../../../../package.json").version,
    mix: false,
    IsUseSysTitle: false,
    isNotMac: process.platform !== "darwin",
    IsWeb: process.env.IS_WEB,
    dialogVisible: false,
    activeUpdateTab: "releaseNotes",
    releaseNoteTitle: "",
    releaseNoteBody: "",
    progressStaus: null,
    filePath: "",
    srcList:
      process.platform === "darwin"
        ? [require("@/assets/mac1.png"), require("@/assets/mac2.png")]
        : [require("@/assets/i1.png"), require("@/assets/i2.png")],
    colors: [
      { color: "#f56c6c", percentage: 20 },
      { color: "#e6a23c", percentage: 40 },
      { color: "#6f7ad3", percentage: 60 },
      { color: "#1989fa", percentage: 80 },
      { color: "#5cb87a", percentage: 100 },
    ],
    percentage: 0,
  }),

  components: {},
  created() {
    this.checkForUpdates();
    ipcRenderer.invoke("IsUseSysTitle").then((res) => {
      this.IsUseSysTitle = res;
    });
    // 下载进度
    ipcRenderer.on("download-progress", this._onDownloadProgress);
    // 下载报错
    ipcRenderer.on("download-error", this._onDownloadError);
    // 下载暂停提示
    ipcRenderer.on("download-paused", this._onDownloadPaused);
    // 下载成功
    ipcRenderer.on("download-done", this._onDownloadDone);
  },

  mounted() {
    ipcRenderer.on("w-max", (event, state) => {
      this.mix = state;
    });
  },

  methods: {
    fetchReleaseNotes() {
      // 这里原来拉的是上游 MatrixMedia 的更新说明，等于把别人的变更记录
      // 显示给闪星者的用户看
      fetch(UPDATE_LATEST_URL, {
        headers: { Accept: "application/vnd.github+json" },
      })
        .then((res) => res.json())
        .then((res) => {
          this.releaseNoteTitle = res.name || res.tag_name || "";
          this.releaseNoteBody = res.body || "";
        })
        .catch(() => {
          this.releaseNoteTitle = "";
          this.releaseNoteBody = "";
        });
    },
    checkForUpdates(options = {}) {
      if (!options.force && !shouldRunDailyUpdateCheck()) {
        return Promise.resolve({ skipped: true });
      }
      this.fetchReleaseNotes();
      return ipcRenderer.invoke("check-for-updates").then((res) => {
        if (res && res.hasUpdate) {
          this.activeUpdateTab = "releaseNotes";
        }
        return res;
      });
    },
    _defaultProgressColors() {
      return [
        { color: "#f56c6c", percentage: 20 },
        { color: "#e6a23c", percentage: 40 },
        { color: "#6f7ad3", percentage: 60 },
        { color: "#1989fa", percentage: 80 },
        { color: "#5cb87a", percentage: 100 },
      ];
    },
    resetDownloadUi() {
      this.percentage = 0;
      this.progressStaus = null;
      this.colors = this._defaultProgressColors();
      this.dialogVisible = false;
    },
    _onDownloadProgress(event, arg) {
      this.percentage = Number(arg);
      this.dialogVisible = Boolean(this.percentage);
    },
    _onDownloadError(event, arg) {
      if (arg) {
        this.progressStaus = "exception";
        this.percentage = 40;
        this.colors = "#d81e06";
      }
    },
    _onDownloadPaused(event, arg) {
      if (arg) {
        this.progressStaus = "warning";
        this.$alert("下载由于未知原因被中断！", "提示", {
          confirmButtonText: "重试",
          callback: () => {
            this.resetDownloadUi();
            this.checkForUpdates({ force: true });
          },
        });
      }
    },
    _onDownloadDone(event, age) {
      this.filePath = age.filePath;
      this.progressStaus = "success";
      this.dialogVisible = false;
      // 这里原来用 $alert：它的 callback 在**任何方式关闭时**都会触发 ——
      // 按 ESC、点右上角 X，都会把安装程序跑起来。$confirm 只在点「安装」时 resolve。
      this.$confirm("更新已下载完成，现在安装吗？安装会先关闭闪星者。", "提示", {
        confirmButtonText: "安装",
        cancelButtonText: "稍后",
        type: "info",
      })
        .then(() => {
          ipcRenderer.invoke("launch-installer", this.filePath);
        })
        .catch(() => {
          /* 取消 / ESC / 关闭 —— 什么都不做，安装包留在本地 */
        });
    },
    Mini() {
      ipcRenderer.invoke("windows-mini");
    },
    MixOrReduction() {
      ipcRenderer.invoke("window-max").then((res) => {
        this.mix = res.status;
      });
    },
    Close() {
      ipcRenderer.invoke("windows-mini");
    },
  },
  destroyed() {
    ipcRenderer.removeAllListeners("w-max");
    ipcRenderer.removeListener("download-progress", this._onDownloadProgress);
    ipcRenderer.removeListener("download-error", this._onDownloadError);
    ipcRenderer.removeListener("download-paused", this._onDownloadPaused);
    ipcRenderer.removeListener("download-done", this._onDownloadDone);
  },
};
</script>
<style rel="stylesheet/scss" lang="scss" scoped>
.window-title {
  width: 100%;
  height: 38px;
  line-height: 38px;
  display: flex;
  align-items: center;
  -webkit-app-region: drag;
  position: fixed;
  top: 0;
  // 原先是 #0c3c78 到白色的横向渐变，和暗色界面完全不搭
  background: var(--surface-2);
  border-bottom: 1px solid var(--line);
  z-index: 99999;
  .title {
    flex: 1;
    text-align: center;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    padding-left: 14px;
    -webkit-app-region: drag;
  }
  .brand-avatar {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    object-fit: cover;
    flex: none;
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
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 22px;
    line-height: 22px;
    font-size: 12px;
    color: var(--ink);
    padding: 0 10px 0 8px;
    border-radius: 12px;
    background: var(--surface-3);
    margin-left: 4px;
  }
  .ws-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: none;
  }
  .controls-container {
    display: flex;
    flex-grow: 0;
    flex-shrink: 0;
    text-align: center;
    position: relative;
    z-index: 3000;
    -webkit-app-region: no-drag;
    height: 100%;
    width: 138px;
    margin-left: auto;
    .windows-icon-bg {
      display: inline-block;
      -webkit-app-region: no-drag;
      height: 100%;
      width: 33.34%;
      color: var(--ink-3);
      .icon-size {
        width: 12px;
        height: 15px;
      }
    }
    .windows-icon-bg:hover {
      background-color: rgba(255, 255, 255, 0.08);
      color: var(--ink);
    }
    .close-icon:hover {
      background-color: rgba(232, 17, 35, 0.9);
      color: #fff;
    }
  }
}
.release-notes-title {
  margin-bottom: 8px;
  font-weight: 600;
}
.release-notes-body {
  box-sizing: border-box;
  width: 100%;
  max-height: 240px;
  padding: 12px;
  margin: 0;
  overflow: auto;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  text-align: left;
  background: #f7f8fa;
  border: 1px solid #e4e7ed;
  border-radius: 4px;
  color: #303133;
  font-family: inherit;
}
</style>
