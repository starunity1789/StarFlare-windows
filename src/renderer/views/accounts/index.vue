<template>
  <div class="page-shell">
    <div class="page-header">
      <div>
        <h1 class="page-title">账号中心</h1>
        <p class="page-desc">
          工作区在这里增删改名。每个「工作区 × 平台」一个独立浏览器身份，
          互不共享 Cookie 与缓存。
        </p>
      </div>
      <div class="header-actions">
        <el-button size="small" :loading="checking" @click="checkAll">
          检测全部登录态
        </el-button>
        <el-button type="primary" size="small" @click="openAdd">
          添加账号
        </el-button>
      </div>
    </div>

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
        <el-table-column label="登录状态" width="140">
          <template slot-scope="s">
            <el-tag v-if="stateOf(s.row) === null" size="mini" type="info">未检测</el-tag>
            <el-tag v-else-if="stateOf(s.row).loggedIn" size="mini" type="success"
              >已登录</el-tag
            >
            <el-tag v-else size="mini" type="danger">已掉线</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="Cookie 预计有效" width="140">
          <template slot-scope="s">
            <span class="mono">{{ expiryText(s.row) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="浏览器身份" min-width="180">
          <template slot-scope="s">
            <code class="mono small">{{ profileOf(s.row) }}</code>
          </template>
        </el-table-column>
        <el-table-column label="发布设置" width="200">
          <template slot-scope="s">
            <el-tag v-if="s.row.useRealBrowser" size="mini" type="success"
              >真实浏览器</el-tag
            >
            <el-tag v-else size="mini" type="info">内置窗口</el-tag>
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
              <el-button size="mini" @click="openLogin(s.row)">登录窗口</el-button>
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
        新增后先打开登录窗口扫码。部分平台首次进上传页会有新手引导，需要手动关掉。
      </p>
      <template #footer>
        <el-button @click="showAdd = false">取消</el-button>
        <el-button type="primary" @click="addAccount">新增</el-button>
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
import AccountSettingsDialog from "@/components/AccountSettingsDialog.vue";

export default {
  name: "AccountsCenter",
  components: { AccountSettingsDialog },
  data() {
    return {
      maxWorkspaces: MAX_WORKSPACES,
      checking: false,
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
    stateOf(row) {
      return this.accountsStore.stateOf(row);
    },
    profileOf(row) {
      return chromeProfileDirName(row.wsId, row.pt);
    },
    expiryText(row) {
      const st = this.stateOf(row);
      if (!st || !st.loggedIn) return "—";
      if (!st.expiresAt) return "会话级";
      const days = Math.round((st.expiresAt - Date.now()) / 86400000);
      return days <= 0 ? "即将过期" : `${days} 天`;
    },
    async checkAll() {
      this.checking = true;
      try {
        await this.accountsStore.checkAllLogins();
      } finally {
        this.checking = false;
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
      await dataRequest({
        type: "add",
        fileName: "account",
        item: {
          wsId: ws.id,
          phone: ws.name,
          pt: this.addPt,
          url: ptConfig[this.addPt].index,
        },
      });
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
      await this.accountsStore.remove(row);
      this.$message.success("已删除");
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
}
.page-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 16px;
}
.page-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}
.page-desc {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--ink-2);
  max-width: 60ch;
}
.header-actions {
  display: flex;
  gap: 8px;
}
.section-card {
  margin-bottom: 16px;
}
.card-header {
  display: flex;
  align-items: center;
  gap: 10px;
}
.muted {
  color: var(--ink-3);
  font-size: 12px;
}
.dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  display: inline-block;
  flex: none;
}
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
.mono {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--ink-3);
}
.mono.small {
  font-size: 11px;
}
.row-actions {
  margin-left: auto;
  display: flex;
  gap: 6px;
  flex-wrap: nowrap;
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
.empty {
  padding: 28px 0;
  text-align: center;
  color: var(--ink-3);
  font-size: 13px;
}
</style>
