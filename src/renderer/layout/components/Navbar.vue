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
        <el-button type="primary" size="small" @click="showDialog = true">
          添加媒体账号
        </el-button>
      </div>
    </div>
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
      wsStore: useWorkspaceStore(),
      maxWorkspaces: MAX_WORKSPACES,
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
