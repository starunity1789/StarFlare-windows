<template>
  <el-dialog
    :visible.sync="visible"
    :title="account ? `发布设置 · ${workspaceName} / ${account.pt}` : '发布设置'"
    width="620px"
    append-to-body
    :close-on-click-modal="false"
  >
    <template v-if="account">
      <el-form label-width="132px" size="small">
        <el-form-item label="使用真实浏览器">
          <el-switch v-model="form.useRealBrowser" />
          <span class="tip">
            用本机 Chrome 代替内置窗口。内置窗口的指纹更容易被识别。
          </span>
        </el-form-item>

        <template v-if="form.useRealBrowser">
          <el-form-item label="Chrome 路径">
            <div class="chrome-row">
              <code class="mono">{{ chromePath || "未配置" }}</code>
              <el-button size="mini" @click="detectChrome">自动检测</el-button>
              <el-button size="mini" @click="pickChrome">选择</el-button>
              <el-button size="mini" :loading="testing" @click="testChrome">
                测试连接
              </el-button>
            </div>
            <div v-if="testResult" class="tip" :class="testOk ? 'ok' : 'bad'">
              {{ testResult }}
            </div>
          </el-form-item>
          <el-form-item label="浏览器身份">
            <code class="mono">{{ profileDir }}</code>
            <span class="tip">该账号专属，与其它账号完全隔离</span>
          </el-form-item>
        </template>

        <el-form-item label="默认发布到草稿">
          <el-switch v-model="form.defaultPublishToDraft" />
          <span class="tip">开启后每次都存草稿，不直接发出</span>
        </el-form-item>

        <el-form-item v-if="isBlbl" label="投稿分区">
          <el-select v-model="form.blblCategory" style="width: 200px">
            <el-option v-for="c in categories" :key="c" :label="c" :value="c" />
          </el-select>
          <span class="tip">
            上游写死为「影视」，非影视账号必须改。时政 / 民生类通常投「资讯」或「知识」
          </span>
        </el-form-item>
      </el-form>

      <p class="tip">
        登录页：<code class="mono">{{ loginUrl }}</code>
      </p>
    </template>

    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<script>
import { ipcRenderer } from "electron";
import ptConfig from "@/utils/configUrl";
import { useWorkspaceStore } from "@/store/workspace";
import { useAccountsStore } from "@/store/accounts";
import { chromeProfileDirName } from "../../shared/workspace.js";
import {
  BLBL_CATEGORIES,
  DEFAULT_BLBL_CATEGORY,
} from "../../shared/accountPublishSettings.js";

export default {
  name: "AccountSettingsDialog",
  data() {
    return {
      visible: false,
      account: null,
      saving: false,
      testing: false,
      testResult: "",
      testOk: false,
      chromePath: "",
      categories: BLBL_CATEGORIES,
      form: {
        useRealBrowser: false,
        defaultPublishToDraft: false,
        blblCategory: DEFAULT_BLBL_CATEGORY,
      },
    };
  },
  computed: {
    isBlbl() {
      return this.account && this.account.pt === "哔哩哔哩";
    },
    workspaceName() {
      const ws = useWorkspaceStore();
      const w = ws.list.find((x) => x.id === (this.account && this.account.wsId));
      return (w && w.name) || (this.account && this.account.wsId) || "";
    },
    profileDir() {
      if (!this.account) return "";
      return chromeProfileDirName(this.account.wsId, this.account.pt);
    },
    loginUrl() {
      const cfg = this.account && ptConfig[this.account.pt];
      return (cfg && cfg.index) || "";
    },
  },
  methods: {
    async open(account) {
      this.account = account;
      this.form = {
        useRealBrowser: !!account.useRealBrowser,
        defaultPublishToDraft: !!account.defaultPublishToDraft,
        blblCategory: account.blblCategory || DEFAULT_BLBL_CATEGORY,
      };
      this.testResult = "";
      this.visible = true;
      try {
        const res = await ipcRenderer.invoke("chrome:getPath");
        this.chromePath = (res && res.path) || "";
      } catch (_) {
        this.chromePath = "";
      }
    },
    async detectChrome() {
      try {
        const res = await ipcRenderer.invoke("chrome:autoDetect");
        this.chromePath = (res && res.path) || this.chromePath;
        if (!this.chromePath) this.$message.warning("未检测到 Chrome");
      } catch (e) {
        this.$message.error("检测失败：" + (e && e.message));
      }
    },
    async pickChrome() {
      try {
        const res = await ipcRenderer.invoke("chrome:browse");
        if (res && res.path) this.chromePath = res.path;
      } catch (e) {
        this.$message.error("选择失败：" + (e && e.message));
      }
    },
    async testChrome() {
      this.testing = true;
      this.testResult = "";
      try {
        const res = await ipcRenderer.invoke("chrome:test", this.chromePath);
        this.testOk = !!(res && res.ok);
        this.testResult = this.testOk
          ? `连接成功 ${res.version || ""}`
          : `连接失败：${(res && res.error) || "未知错误"}`;
      } catch (e) {
        this.testOk = false;
        this.testResult = "连接失败：" + (e && e.message);
      } finally {
        this.testing = false;
      }
    },
    async save() {
      if (this.form.useRealBrowser && !this.chromePath) {
        this.$message.warning("请先配置 Chrome 路径");
        return;
      }
      this.saving = true;
      try {
        if (this.chromePath) {
          await ipcRenderer.invoke("chrome:setPath", this.chromePath);
        }
        const store = useAccountsStore();
        const r = await store.updateSettings(this.account, this.form);
        if (!r.ok) {
          this.$message.error(r.message);
          return;
        }
        this.$message.success("已保存");
        this.visible = false;
        this.$emit("saved");
      } catch (e) {
        this.$message.error("保存失败：" + (e && e.message));
      } finally {
        this.saving = false;
      }
    },
  },
};
</script>

<style lang="scss" scoped>
.tip {
  font-size: 12px;
  color: #909399;
  margin-left: 8px;
  line-height: 1.6;
}
.tip.ok {
  color: #67c23a;
}
.tip.bad {
  color: #f56c6c;
}
.mono {
  font-family: Consolas, "Courier New", monospace;
  font-size: 12px;
}
.chrome-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
</style>
