<template>
  <div class="page-shell">
    <div class="page-header">
      <div>
        <h1 class="page-title">账号中心</h1>
        <p class="page-desc">
          工作区在这里增删改名。每个「工作区 × 平台」一个独立的真实 Chrome 身份，
          互不共享 Cookie 与缓存。登录和发布用的是同一个浏览器，
          登没登录以那个浏览器里看到的为准。
        </p>
      </div>
      <div class="header-actions">
        <el-button size="small" :loading="checkingUpstream" @click="checkUpstream">
          检测更新
        </el-button>
        <el-button type="primary" size="small" @click="openAdd">
          添加账号
        </el-button>
      </div>
    </div>

    <el-alert
      v-if="dataError"
      :title="'本地数据服务异常：' + dataError"
      description="此时列表内容不代表磁盘上的真实数据，请勿在这个状态下增删账号或工作区。"
      type="error"
      :closable="false"
      show-icon
      style="margin-bottom: 16px"
    />

    <!-- 工作区管理 -->
    <el-card class="section-card" shadow="never">
      <div slot="header" class="card-header">
        <span>工作区</span>
        <span class="muted">{{ wsStore.list.length }} / {{ maxWorkspaces }}</span>
      </div>
      <div v-for="w in wsStore.list" :key="w.id" class="ws-row">
        <span class="dot" :style="{ background: w.color }"></span>
        <el-input
          v-if="editingId === w.id"
          ref="renameInput"
          v-model="editingName"
          size="mini"
          maxlength="20"
          style="width: 160px"
          @keyup.enter.native="submitRename"
          @blur="submitRename"
        />
        <span v-else class="ws-name">{{ w.name }}</span>
        <el-tag v-if="w.id === wsStore.activeId" size="mini" type="success">当前</el-tag>
        <code class="ws-id">{{ w.id }}</code>
        <span class="muted">{{ countOf(w.id) }} 个账号</span>
        <div class="row-actions">
          <el-button
            v-if="w.id !== wsStore.activeId"
            size="mini"
            @click="wsStore.setActive(w.id)"
            >设为当前</el-button
          >
          <el-button size="mini" @click="startRename(w)">重命名</el-button>
          <el-button size="mini" type="danger" plain @click="removeWs(w)"
            >删除</el-button
          >
        </div>
      </div>
      <div class="ws-create">
        <el-input
          v-model="newWsName"
          size="small"
          maxlength="20"
          :disabled="!wsStore.canAdd"
          :placeholder="
            wsStore.canAdd ? '新工作区名称' : '已达 ' + maxWorkspaces + ' 个上限'
          "
          style="width: 220px"
          @keyup.enter.native="createWs"
        />
        <el-button
          type="primary"
          size="small"
          :disabled="!wsStore.canAdd"
          @click="createWs"
          >新建工作区</el-button
        >
      </div>
    </el-card>

    <!-- 账号表 -->
    <el-card
      v-for="group in accountsStore.groupedByWorkspace"
      :key="group.workspace.id"
      class="section-card"
      shadow="never"
    >
      <div slot="header" class="card-header">
        <span class="dot" :style="{ background: group.workspace.color }"></span>
        <span>{{ group.workspace.name }}</span>
        <span class="muted">{{ group.accounts.length }} 个平台</span>
      </div>

      <el-table
        v-if="group.accounts.length"
        :data="group.accounts"
        border
        size="small"
        style="width: 100%"
      >
        <el-table-column label="平台" width="130">
          <template slot-scope="s">
            <span class="pt-name">{{ s.row.pt }}</span>
          </template>
        </el-table-column>
        <el-table-column label="浏览器身份" min-width="180">
          <template slot-scope="s">
            <code class="mono small">{{ profileOf(s.row) }}</code>
          </template>
        </el-table-column>
        <el-table-column label="发布设置" width="200">
          <template slot-scope="s">
            <el-tag v-if="s.row.defaultPublishToDraft" size="mini" type="warning"
              >默认草稿</el-tag
            >
            <el-tag v-if="s.row.pt === '哔哩哔哩'" size="mini"
              >分区 {{ s.row.blblCategory }}</el-tag
            >
          </template>
        </el-table-column>
        <el-table-column label="操作" width="230" align="right">
          <template slot-scope="s">
            <div class="row-actions">
              <el-button size="mini" @click="openLogin(s.row)">打开浏览器登录</el-button>
              <el-button size="mini" type="primary" @click="openSettings(s.row)"
                >设置</el-button
              >
              <el-button size="mini" type="danger" plain @click="removeAccount(s.row)"
                >删除</el-button
              >
            </div>
          </template>
        </el-table-column>
      </el-table>

      <div v-else class="empty">
        这个工作区还没有账号。点右上角「添加账号」。
      </div>
    </el-card>

    <div v-if="!wsStore.list.length" class="empty">
      还没有工作区。先在上面新建一个。
    </div>

    <!-- 添加账号 -->
    <el-dialog :visible.sync="showAdd" title="添加账号" width="480px" append-to-body>
      <el-form label-width="72px" size="small">
        <el-form-item label="工作区">
          <el-select v-model="addWsId" placeholder="选择工作区" style="width: 100%">
            <el-option v-for="w in wsStore.list" :key="w.id" :label="w.name" :value="w.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="平台">
          <el-select v-model="addPt" placeholder="选择平台" style="width: 100%">
            <el-option
              v-for="p in platformOptions"
              :key="p.value"
              :label="p.value"
              :value="p.value"
              :disabled="p.disabled"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <p class="muted">
        新增后点「打开浏览器登录」，在弹出的 Chrome 里扫码。
        部分平台首次进上传页会有新手引导，需要手动关掉。
      </p>
      <template #footer>
        <el-button @click="showAdd = false">取消</el-button>
        <el-button type="primary" @click="addAccount">新增</el-button>
      </template>
    </el-dialog>

    <!-- 上游有新版：只报信，不下载不安装 -->
    <el-dialog
      title="上游 MatrixMedia 有新版本"
      :visible.sync="showUpstream"
      width="640px"
      append-to-body
    >
      <p class="upstream-line">
        <strong>{{ upstream.tag }}</strong>
        <span v-if="upstream.name && upstream.name !== upstream.tag">
          · {{ upstream.name }}
        </span>
        <span v-if="upstream.publishedAt" class="muted">
          · {{ upstream.publishedAt }}
        </span>
      </p>
      <p class="muted">
        闪星者不会自动下载或安装任何东西。要不要跟进这次改动，由你自己判断、
        自己动手 —— 上游是全自动发布流程，直接装回来会把这个项目变回去。
      </p>
      <!-- 上游发布说明是别人写的内容，只能当纯文本显示，绝不按 HTML 渲染 -->
      <pre v-if="upstream.body" class="upstream-body">{{ upstream.body }}</pre>
      <p v-else class="muted">（这次没有更新说明）</p>
      <template #footer>
        <el-button @click="showUpstream = false">先放着</el-button>
        <el-button type="primary" @click="markUpstreamSeen">
          知道了，记为已读
        </el-button>
      </template>
    </el-dialog>

    <!-- 单账号发布设置 -->
    <AccountSettingsDialog
      ref="settingsDialog"
      @saved="accountsStore.load()"
    />
  </div>
</template>

<script>
import { ipcRenderer } from "electron";
import dataRequest from "@/utils/dataRequest";
import ptConfig from "@/utils/configUrl";
import openLoginWindow from "@/utils/openLoginWindow";
import { useWorkspaceStore } from "@/store/workspace";
import { useAccountsStore } from "@/store/accounts";
import { MAX_WORKSPACES, chromeProfileDirName } from "../../../shared/workspace.js";
import { UPSTREAM_LATEST_URL } from "../../../shared/updateSource.js";
import {
  normalizeUpstreamRelease,
  compareUpstream,
  trimReleaseBody,
} from "../../../shared/upstreamRelease.js";
import { readSettings, writeSettings } from "@/utils/library";
import AccountSettingsDialog from "@/components/AccountSettingsDialog.vue";

export default {
  name: "AccountsCenter",
  components: { AccountSettingsDialog },
  data() {
    return {
      maxWorkspaces: MAX_WORKSPACES,
      checkingUpstream: false,
      showUpstream: false,
      upstream: { tag: "", name: "", publishedAt: "", body: "" },
      editingId: "",
      editingName: "",
      newWsName: "",
      showAdd: false,
      addWsId: "",
      addPt: "",
    };
  },
  computed: {
    wsStore() {
      return useWorkspaceStore();
    },
    accountsStore() {
      return useAccountsStore();
    },
    dataError() {
      return this.accountsStore.loadError || this.wsStore.loadError || "";
    },
    platformOptions() {
      const used = new Set(
        this.accountsStore.list
          .filter((a) => a.wsId === this.addWsId)
          .map((a) => a.pt)
      );
      return Object.keys(ptConfig).map((k) => ({
        value: k,
        disabled: used.has(k),
      }));
    },
  },
  async created() {
    if (!this.wsStore.loaded) await this.wsStore.load();
    await this.accountsStore.load();
  },
  methods: {
    countOf(wsId) {
      return this.accountsStore.list.filter((a) => a.wsId === wsId).length;
    },
    profileOf(row) {
      return chromeProfileDirName(row.wsId, row.pt);
    },
    /**
     * 查一下上游 MatrixMedia 有没有出新版 —— **只提示，不下载不安装**。
     *
     * 闪星者的版本号早就和上游岔开了（这边 0.12.x，上游 0.11.3），所以比的是
     * tag 变没变，不是版本号大小；否则上游发 0.11.4 会因为「比 0.12.7 小」
     * 被判成没更新，恰好漏掉最该提示的情况。见 shared/upstreamRelease.js。
     */
    async checkUpstream() {
      this.checkingUpstream = true;
      try {
        const res = await fetch(UPSTREAM_LATEST_URL);
        if (!res.ok) {
          this.$message.warning(`查不到上游信息：接口返回 ${res.status}`);
          return;
        }
        const release = normalizeUpstreamRelease(await res.json());
        const settings = await readSettings();
        const status = compareUpstream(release, settings.upstreamSeenTag);

        if (status === "unknown") {
          this.$message.warning("查不到上游信息：返回的内容里没有版本号");
          return;
        }
        if (status === "first") {
          // 第一次查没有基线，记下当前版本，这次不算「有更新」
          await writeSettings({ upstreamSeenTag: release.tag });
          this.$message.success(
            `上游当前是 ${release.tag}，已记为基线。以后上游有新版会提示。`
          );
          return;
        }
        if (status === "same") {
          this.$message.success(`无更新，上游仍是 ${release.tag}`);
          return;
        }

        this.upstream = { ...release, body: trimReleaseBody(release.body) };
        this.showUpstream = true;
      } catch (e) {
        this.$message.error("检测失败：" + ((e && e.message) || e));
      } finally {
        this.checkingUpstream = false;
      }
    },
    async markUpstreamSeen() {
      try {
        await writeSettings({ upstreamSeenTag: this.upstream.tag });
        this.showUpstream = false;
        this.$message.success("已记为已读，下次不再提示这一版");
      } catch (e) {
        this.$message.error("记录失败：" + ((e && e.message) || e));
      }
    },
    startRename(w) {
      this.editingId = w.id;
      this.editingName = w.name;
    },
    async submitRename() {
      if (!this.editingId) return;
      const id = this.editingId;
      const name = this.editingName;
      this.editingId = "";
      const cur = this.wsStore.list.find((w) => w.id === id);
      if (!name || (cur && cur.name === name)) return;
      const r = await this.wsStore.rename(id, name);
      if (!r.ok) this.$message.warning(r.message);
    },
    async createWs() {
      const name = String(this.newWsName || "").trim();
      if (!name) return;
      const r = await this.wsStore.create(name);
      if (!r.ok) {
        this.$message.warning(r.message);
        return;
      }
      this.newWsName = "";
      this.$message.success(`已新建工作区 ${r.created.name}`);
    },
    async removeWs(w) {
      const n = this.countOf(w.id);
      const warn = n
        ? `工作区「${w.name}」下有 ${n} 个平台账号，删除后这些账号会一并移除，且需要重新扫码登录。`
        : `确定删除工作区「${w.name}」吗？`;
      try {
        await this.$confirm(warn, "删除工作区", {
          confirmButtonText: "确定删除",
          cancelButtonText: "取消",
          type: "warning",
        });
      } catch (e) {
        return;
      }
      for (const a of this.accountsStore.list.filter((x) => x.wsId === w.id)) {
        await this.accountsStore.remove(a);
      }
      const r = await this.wsStore.remove(w.id);
      if (!r.ok) this.$message.warning(r.message);
      else this.$message.success("已删除");
    },
    openAdd() {
      this.addWsId = this.wsStore.activeId;
      this.addPt = "";
      this.showAdd = true;
    },
    async addAccount() {
      if (!this.addWsId) return this.$message.warning("请选择工作区");
      if (!this.addPt) return this.$message.warning("请选择平台");
      const ws = this.wsStore.list.find((w) => w.id === this.addWsId);
      // 必须检查返回值：数据服务是本地 HTTP 服务，写失败时同样会正常返回，
      // 不检查就会出现「提示添加成功但列表里什么都没有」。
      const res = await dataRequest({
        type: "add",
        fileName: "account",
        item: {
          wsId: ws.id,
          phone: ws.name,
          pt: this.addPt,
          url: ptConfig[this.addPt].index,
        },
      });
      if (!res || res.success === false) {
        this.$message.error(
          "添加失败：" + ((res && res.message) || "数据服务无响应")
        );
        return;
      }
      this.showAdd = false;
      await this.accountsStore.load();
      this.$message.success("添加成功");
    },
    async openLogin(row) {
      const ws = this.wsStore.list.find((w) => w.id === row.wsId);
      try {
        await openLoginWindow({
          ...row,
          phone: (ws && ws.name) || row.wsId,
          title: (ws && ws.name) || row.wsId,
        });
      } catch (e) {
        this.$message.error("打开登录窗口失败：" + (e && e.message));
      }
    },
    openSettings(row) {
      this.$refs.settingsDialog.open(row);
    },
    async removeAccount(row) {
      try {
        await this.$confirm(
          `删除「${row.pt}」账号后需要重新扫码登录，确定吗？`,
          "删除账号",
          { type: "warning", confirmButtonText: "确定删除", cancelButtonText: "取消" }
        );
      } catch (e) {
        return;
      }
      const res = await this.accountsStore.remove(row);
      if (res && res.ok === false) {
        this.$message.error("删除失败：" + (res.message || "数据服务无响应"));
        return;
      }
      this.$message.success("已删除");
    },
  },
};
</script>

<style lang="scss" scoped>
.ws-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 0;
  border-bottom: 1px solid var(--line-soft);
}
.ws-row:last-of-type {
  border-bottom: none;
}
.ws-name {
  font-weight: 500;
  font-size: 13px;
}
.ws-id,
.mono.small {
  font-size: 11px;
}
.ws-create {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}
.pt-name {
  font-weight: 500;
}
</style>
