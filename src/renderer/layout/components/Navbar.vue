<template>
  <div class="navbar-header-fixed">
    <div class="top-right">
      <el-menu
        class="main-nav flex1"
        :default-active="activeIndex"
        mode="horizontal"
        @select="selectFn"
      >
        <el-menu-item index="/">项目详情</el-menu-item>
        <el-menu-item index="/video-manager">视频管理</el-menu-item>
        <el-menu-item :index="mediaMenuItemIndex">媒体平台管理</el-menu-item>
      </el-menu>
      <div class="account-actions">
        <el-button size="small" plain @click="openWorkspaceDialog">
          <span
            v-if="wsStore.active"
            class="ws-dot"
            :style="{ background: wsStore.active.color }"
          ></span>
          {{ wsStore.activeName || "工作区" }}
        </el-button>
        <el-button type="primary" size="small" @click="showDialog = true">
          添加媒体账号
        </el-button>
      </div>
    </div>
    <el-dialog
      :visible.sync="showWsDialog"
      title="工作区"
      width="620px"
      append-to-body
      :close-on-click-modal="false"
    >
      <p class="tips-content" style="margin-bottom: 12px">
        一个工作区代表一个自媒体号。登录态、浏览器身份与素材目录按工作区隔离，互不影响。
        名字随时可改，不会影响任何平台的登录状态。
      </p>

      <el-table :data="wsStore.list" border size="small" style="width: 100%">
        <el-table-column label="工作区" min-width="200">
          <template slot-scope="scope">
            <div class="ws-row">
              <span class="ws-dot" :style="{ background: scope.row.color }"></span>
              <el-input
                v-if="editingWsId === scope.row.id"
                ref="wsNameInput"
                v-model="editingWsName"
                size="mini"
                maxlength="20"
                style="width: 150px"
                @keyup.enter.native="submitRename"
                @blur="submitRename"
              />
              <span v-else class="ws-name">{{ scope.row.name }}</span>
              <el-tag v-if="scope.row.id === wsStore.activeId" size="mini" type="success"
                >当前</el-tag
              >
            </div>
          </template>
        </el-table-column>
        <el-table-column label="标识" width="80">
          <template slot-scope="scope">
            <code class="ws-id">{{ scope.row.id }}</code>
          </template>
        </el-table-column>
        <el-table-column label="账号" width="70" align="center">
          <template slot-scope="scope">{{ wsAccountCount(scope.row.id) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="270" align="right">
          <template slot-scope="scope">
            <div class="ws-actions">
              <el-button
                v-if="scope.row.id !== wsStore.activeId"
                size="mini"
                @click="wsStore.setActive(scope.row.id)"
                >设为当前</el-button
              >
              <el-button size="mini" @click="startRename(scope.row)"
                >重命名</el-button
              >
              <el-button size="mini" type="danger" plain @click="removeWs(scope.row)"
                >删除</el-button
              >
            </div>
          </template>
        </el-table-column>
      </el-table>

      <div class="ws-create">
        <el-input
          v-model="newWsName"
          size="small"
          maxlength="20"
          :disabled="!wsStore.canAdd"
          :placeholder="
            wsStore.canAdd
              ? '新工作区名称，例如 ATHOS'
              : '已达 ' + maxWorkspaces + ' 个上限'
          "
          style="width: 240px"
          @keyup.enter.native="createWs"
        />
        <el-button
          type="primary"
          size="small"
          :disabled="!wsStore.canAdd"
          @click="createWs"
          >新建工作区</el-button
        >
        <span class="tips-content"
          >上限 {{ maxWorkspaces }} 个，还可新建 {{ wsStore.remaining }} 个</span
        >
      </div>
    </el-dialog>

    <el-dialog
      :visible.sync="showDialog"
      title="添加媒体账号"
      width="560px"
      append-to-body
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      custom-class="add-account-dialog"
    >
      <el-form ref="form" :model="pushData" label-width="88px">
        <el-form-item label="工作区">
          <el-select
            ref="groupSelect"
            v-model="pushData.wsId"
            filterable
            allow-create
            default-first-option
            clearable
            :placeholder="
              wsStore.canAdd
                ? '选择工作区，或输入名称后回车新建'
                : '选择工作区（已达 ' + maxWorkspaces + ' 个上限）'
            "
            :no-data-text="
              wsStore.canAdd ? '输入名称后回车新建工作区' : '已达工作区数量上限'
            "
            style="width: 100%"
          >
            <el-option
              v-for="w in wsStore.list"
              :key="w.id"
              :label="w.name"
              :value="w.id"
            />
          </el-select>
          <div class="tips-content" style="margin-top: 6px">
            一个工作区代表一个自媒体号，登录态与浏览器身份互相隔离。最多
            {{ maxWorkspaces }} 个，当前还可新建 {{ wsStore.remaining }} 个。
          </div>
        </el-form-item>
        <el-form-item label="平台">
          <el-select v-model="pushData.pt" placeholder="请选择平台">
            <el-option
              v-for="item in platformOptions"
              :key="item.key"
              :value="item.key"
              :label="item.key"
              :disabled="item.disabled"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="说明">
          <div class="tips-content">
            新增账号后，建议先到对应平台上传页走一遍流程并取消上传，部分平台会有新手引导需要手动关闭。
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showDialog = false">取消</el-button>
        <el-button type="primary" @click="addAccount">新增</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script>
import { useAppStore } from "@/store/app";
import dataRequest from "@/utils/dataRequest";
import ptConfig from "@/utils/configUrl";
import { usePermissionStore } from "@/store/permission";
import { useWorkspaceStore } from "@/store/workspace";
import { MAX_WORKSPACES } from "../../../shared/workspace.js";

const MEDIA_MENU_NO_ACCOUNT = "__media_no_account__";

export default {
  name: "Navbar",
  data() {
    return {
      activeIndex: "/",
      getAccoutIndex: "",
      ptConfig,
      maxWorkspaces: MAX_WORKSPACES,
      showWsDialog: false,
      newWsName: "",
      editingWsId: "",
      editingWsName: "",
      showDialog: false,
      groupOptions: [],
      pushData: {
        wsId: "",
        pt: "",
        url: "",
      },
    };
  },
  computed: {
    // Pinia store 必须放在 computed 里。放进 data 会被 Vue 2 的 observer 遍历，
    // store 上的 getter（activeName 等）会被快照，改名后顶栏不刷新。
    wsStore() {
      return useWorkspaceStore();
    },
    mediaMenuItemIndex() {
      return this.getAccoutIndex || MEDIA_MENU_NO_ACCOUNT;
    },
    // 当前工作区已占用的平台，避免同一工作区重复添加
    usedPtsForGroup() {
      const wsId = String(this.pushData.wsId || "").trim();
      if (!wsId) return new Set();
      try {
        const tree = JSON.parse(localStorage.getItem("accountTree") || "{}");
        const group = tree[wsId];
        if (!group || !Array.isArray(group.children)) return new Set();
        return new Set(
          group.children
            .map((c) => (c.meta && c.meta.pt) || c.path || (c.meta && c.meta.title))
            .filter(Boolean)
        );
      } catch (e) {
        return new Set();
      }
    },
    platformOptions() {
      return Object.keys(this.ptConfig).map((key) => ({
        key,
        disabled: this.usedPtsForGroup.has(key),
      }));
    },
  },
  created() {
    this.refreshAccountMenuIndex();
    this.activeIndex = this.$route.path;
    this.applyIsRouteFromPath(this.$route.path);
  },
  watch: {
    "$route.path"(path) {
      this.applyIsRouteFromPath(path);
      this.syncActiveIndexToCurrentRoute();
    },
    "pushData.wsId"() {
      // 工作区变更后，已选平台若对该工作区不可用则清空
      if (this.pushData.pt && this.usedPtsForGroup.has(this.pushData.pt)) {
        this.pushData.pt = "";
      }
    },
    showDialog(open) {
      if (open) this.refreshGroupOptions();
    },
  },
  methods: {
    refreshGroupOptions() {
      try {
        const tree = JSON.parse(localStorage.getItem("accountTree") || "{}");
        this.groupOptions = Object.keys(tree).filter(Boolean);
      } catch (e) {
        this.groupOptions = [];
      }
    },
    refreshAccountMenuIndex() {
      const hit = this.$router
        .getRoutes()
        .find(
          (r) =>
            typeof r.path === "string" && r.path.startsWith("/accountManager")
        );
      this.getAccoutIndex = hit ? hit.path : "";
    },
    applyIsRouteFromPath(pathStr) {
      const parts = (pathStr || "").split("/").filter(Boolean);
      if (parts.length === 0) {
        useAppStore().setData("isRoute", "/");
        return;
      }
      if (parts[0] === "accountManager") {
        useAppStore().setData("isRoute", "accountManager");
        return;
      }
      useAppStore().setData("isRoute", "/");
    },
    syncActiveIndexToCurrentRoute() {
      const p = this.$route.path;
      if (p === "/") {
        this.activeIndex = "/";
      } else if (p.startsWith("/accountManager") && this.getAccoutIndex) {
        this.activeIndex = this.getAccoutIndex;
      } else {
        this.activeIndex = p;
      }
    },
    selectFn(index) {
      if (index === MEDIA_MENU_NO_ACCOUNT) {
        this.showDialog = true;
        this.syncActiveIndexToCurrentRoute();
        return;
      }
      this.activeIndex = index;
      if (index !== this.$route.path) {
        this.$router.push(index).catch(() => {});
      }
      this.applyIsRouteFromPath(index);
    },
    openWorkspaceDialog() {
      this.editingWsId = "";
      this.newWsName = "";
      this.showWsDialog = true;
    },
    /** 该工作区下已添加的平台数，取自侧栏缓存的账号树 */
    wsAccountCount(wsId) {
      try {
        const tree = JSON.parse(localStorage.getItem("accountTree") || "{}");
        const group = tree[wsId];
        return group && Array.isArray(group.children) ? group.children.length : 0;
      } catch (e) {
        return 0;
      }
    },
    startRename(row) {
      this.editingWsId = row.id;
      this.editingWsName = row.name;
      this.$nextTick(() => {
        const el = this.$refs.wsNameInput;
        if (el && el.focus) el.focus();
      });
    },
    async submitRename() {
      if (!this.editingWsId) return;
      const id = this.editingWsId;
      const name = this.editingWsName;
      this.editingWsId = "";
      if (!name || name === (this.wsStore.list.find((w) => w.id === id) || {}).name) {
        return;
      }
      const r = await this.wsStore.rename(id, name);
      if (!r.ok) {
        this.$message.warning(r.message);
        return;
      }
      // 侧栏标题取的是工作区名，改完要重建路由才会刷新
      await usePermissionStore().GenerateRoutes();
      this.$message.success("已重命名");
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
    async removeWs(row) {
      const count = this.wsAccountCount(row.id);
      const warn = count
        ? `工作区「${row.name}」下有 ${count} 个平台账号，删除后这些账号会一并移除，且需要重新扫码登录。`
        : `确定删除工作区「${row.name}」吗？`;
      try {
        await this.$confirm(warn, "删除工作区", {
          confirmButtonText: "确定删除",
          cancelButtonText: "取消",
          type: "warning",
        });
      } catch (e) {
        return;
      }

      if (count) await this.removeAccountsOfWorkspace(row.id);

      const r = await this.wsStore.remove(row.id);
      if (!r.ok) {
        this.$message.warning(r.message);
        return;
      }
      await usePermissionStore().GenerateRoutes();
      this.refreshAccountMenuIndex();
      this.$message.success("已删除");
    },
    /** 删掉该工作区名下的全部账号记录，避免留下无归属的孤儿数据 */
    async removeAccountsOfWorkspace(wsId) {
      let records = [];
      try {
        const tree = JSON.parse(localStorage.getItem("accountTree") || "{}");
        const group = tree[wsId];
        records = group && Array.isArray(group.children)
          ? group.children.map((c) => c.meta).filter(Boolean)
          : [];
      } catch (e) {
        records = [];
      }
      for (const meta of records) {
        try {
          await dataRequest({
            type: "delete",
            fileName: "account",
            item: { id: meta.id, date: meta.date },
          });
        } catch (e) {
          console.error("[workspace] 删除账号失败:", e);
        }
      }
    },
    async addAccount() {
      // 下拉里 allow-create 时，值可能是「已有工作区 id」，也可能是用户新输入的名字
      const typed =
        this.$refs.groupSelect && this.$refs.groupSelect.query
          ? String(this.$refs.groupSelect.query).trim()
          : "";
      const picked = String(this.pushData.wsId || "").trim() || typed;
      if (!picked) {
        this.$message.warning("请选择工作区，或输入名称新建一个");
        return;
      }
      if (!this.pushData.pt) {
        this.$message.warning("请选择平台");
        return;
      }

      let ws = this.wsStore.list.find((w) => w.id === picked);
      if (!ws) {
        // 输入的是新名字：先把工作区真正建出来
        const created = await this.wsStore.create(picked);
        if (!created.ok) {
          this.$message.warning(created.message);
          return;
        }
        ws = created.created;
        this.pushData.wsId = ws.id;
      }

      if (this.usedPtsForGroup.has(this.pushData.pt)) {
        this.$message.warning("该工作区已添加过此平台，请勿重复添加");
        return;
      }

      dataRequest({
        type: "add",
        fileName: "account",
        item: {
          ...this.pushData,
          // wsId 是身份，改名不影响；phone 仅留作显示兜底
          wsId: ws.id,
          phone: ws.name,
          url: this.ptConfig[this.pushData.pt].index,
        },
      }).then(() => {
        this.$message({
          type: "success",
          message: "添加成功!",
        });

        this.showDialog = false;
        this.pushData = {
          wsId: "",
          pt: "",
          url: "",
        };

        usePermissionStore()
          .GenerateRoutes()
          .then(() => {
            setTimeout(() => {
              this.refreshAccountMenuIndex();
              const accountRoutes = this.$router
                .getRoutes()
                .filter(
                  (route) =>
                    typeof route.path === "string" &&
                    route.path.startsWith("/accountManager")
                );
              if (accountRoutes.length > 0) {
                const targetPath = accountRoutes[0].path;
                if (this.$route.path !== targetPath) {
                  this.$router.push(targetPath);
                }
                this.applyIsRouteFromPath(targetPath);
                if (this.getAccoutIndex) {
                  this.activeIndex = this.getAccoutIndex;
                }
              }
            }, 200);
          });
      });
    },
  },
};
</script>

<style rel="stylesheet/scss" lang="scss" scoped>
.ws-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-right: 6px;
  vertical-align: middle;
  flex: none;
}
.ws-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ws-name {
  font-weight: 500;
}
.ws-id {
  font-family: Consolas, "Courier New", monospace;
  font-size: 12px;
  color: #909399;
}
.ws-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
}
.ws-actions .el-button + .el-button {
  margin-left: 0;
}
.ws-create {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid #ebeef5;
  flex-wrap: wrap;
}
@import "@/styles/variables.scss";

.navbar-header-fixed {
  transition: width 0.28s;
  width: 100%;
  display: flex;
  align-items: center;
  z-index: 1002;
  height: $shellHeaderHeight;
  border-bottom: 1px solid $borderColor;
  background-color: #ffffff;
  flex-shrink: 0;

  .top-right {
    display: flex;
    width: 100%;
    height: 100%;
    background-color: #ffffff;
    justify-content: space-between;
    align-items: center;
    padding-right: 20px;
  }

  .main-nav {
    border-bottom: none;
    background-color: transparent;

    ::v-deep .el-menu-item {
      height: $shellHeaderHeight;
      line-height: $shellHeaderHeight;
      color: $menuText;
      border-bottom: 2px solid transparent;
      transition: color 0.2s, border-color 0.2s;

      &:hover {
        color: $primaryColor;
        background-color: transparent;
      }

      &.is-active {
        color: $primaryColor;
        border-bottom-color: $primaryColor;
        background-color: transparent;
      }
    }
  }

  .account-actions {
    display: flex;
    align-items: center;
    margin-left: 16px;
    flex-shrink: 0;
  }
}

.tips-content {
  color: #606266;
  font-size: 13px;
  line-height: 1.6;
  padding: 10px 12px;
  background-color: #f4f4f5;
  border-radius: 4px;
}
</style>
