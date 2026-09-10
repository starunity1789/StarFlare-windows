<template>
  <el-card class="section-card library-panel" shadow="never">
    <div slot="header" class="card-header">
      <span>素材库</span>
      <el-tag v-if="wsStore.active" size="mini" type="info">
        {{ wsStore.activeName }}
      </el-tag>
      <div class="header-right">
        <code class="root-path" :title="root">{{ root }}</code>
        <el-button size="mini" @click="chooseRoot">更改目录</el-button>
        <el-button size="mini" @click="openRoot">打开</el-button>
      </div>
    </div>

    <div class="lib-toolbar">
      <el-button type="primary" size="small" @click="createNext">
        新建一期
      </el-button>
      <span class="tips">
        新建 = 完整复制上一期，一个字段都不清空。改哪里算哪里。
      </span>
      <el-button size="mini" style="margin-left: auto" @click="reload">
        刷新
      </el-button>
    </div>

    <el-table
      v-if="episodes.length"
      :data="episodes"
      border
      size="small"
      style="width: 100%"
    >
      <el-table-column prop="date" label="日期" width="110" />
      <!-- 标题读 post.yaml，不读文件夹名：文件夹名是新建那一刻定死的，改文案不会改它 -->
      <el-table-column label="标题" min-width="220">
        <template slot-scope="scope">
          <span class="ep-title">{{ scope.row.title || scope.row.folderTitle || "（未命名）" }}</span>
        </template>
      </el-table-column>
      <el-table-column label="素材" width="170">
        <template slot-scope="scope">
          <el-tag
            size="mini"
            :type="scope.row.hasVideo ? 'success' : 'info'"
            class="asset-tag"
            >视频</el-tag
          >
          <el-tag
            size="mini"
            :type="scope.row.hasCover ? 'success' : 'info'"
            class="asset-tag"
            >封面</el-tag
          >
          <el-tag
            size="mini"
            :type="scope.row.hasPost ? 'success' : 'danger'"
            class="asset-tag"
            >文案</el-tag
          >
        </template>
      </el-table-column>
      <el-table-column label="操作" width="320" align="right">
        <template slot-scope="scope">
          <el-button
            size="mini"
            type="primary"
            :disabled="!scope.row.hasVideo || !scope.row.hasPost"
            @click="publish(scope.row)"
            >发布</el-button
          >
          <el-button size="mini" @click="edit(scope.row)"
            >编辑文案</el-button
          >
          <el-button size="mini" @click="chooseVideo(scope.row)">选视频</el-button>
          <el-button size="mini" @click="openDir(scope.row.dir)">文件夹</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div v-else class="lib-empty">
      这个工作区还没有任何一期内容。点「新建一期」开始。
    </div>

    <!-- 文案编辑 -->
    <el-dialog
      :visible.sync="showEditor"
      :title="'编辑文案 · ' + editingName"
      width="760px"
      append-to-body
      :close-on-click-modal="false"
    >
      <el-tabs v-model="activeTab">
        <el-tab-pane label="公共文案" name="common">
          <el-form label-width="72px" size="small">
            <el-form-item label="标题">
              <el-input v-model="post.title" maxlength="120" show-word-limit />
            </el-form-item>
            <el-form-item label="简介">
              <el-input
                v-model="post.desc"
                type="textarea"
                :rows="4"
                maxlength="1000"
                show-word-limit
              />
            </el-form-item>
            <el-form-item label="标签">
              <el-select
                v-model="post.tags"
                multiple
                filterable
                allow-create
                default-first-option
                placeholder="输入后回车添加"
                style="width: 100%"
              />
            </el-form-item>
          </el-form>

          <div v-if="dupWarnings.length" class="dupe-box">
            <div class="dupe-title">◆ 差异化检查</div>
            <div v-for="(w, i) in dupWarnings" :key="i" class="dupe-line">
              <span class="dupe-pct">{{ w.pct }}</span>
              <span>{{ w.text }}</span>
            </div>
          </div>
        </el-tab-pane>

        <el-tab-pane
          v-for="key in platformKeys"
          :key="key"
          :name="key"
        >
          <span slot="label">
            {{ platformName(key) }}
            <span v-if="hasOverride(key)" class="ov-dot"></span>
          </span>
          <p class="tips" style="margin: 0 0 12px">
            留空的字段自动继承「公共文案」。这里只写这个平台要不一样的部分。
          </p>
          <el-form label-width="72px" size="small">
            <el-form-item label="启用">
              <el-switch v-model="post.platforms[key].enabled" />
              <span class="tips" style="margin-left: 10px">关掉则本期不发这个平台</span>
            </el-form-item>
            <el-form-item
              v-for="f in requiredFields(key)"
              :key="f.key"
              :label="f.label"
            >
              <el-input
                v-model="post.platforms[key][f.key]"
                :placeholder="'本平台必填'"
              />
            </el-form-item>
            <el-form-item label="标题">
              <el-input
                v-model="post.platforms[key].title"
                :placeholder="post.title || '继承公共文案'"
              />
            </el-form-item>
            <el-form-item label="简介">
              <el-input
                v-model="post.platforms[key].desc"
                type="textarea"
                :rows="3"
                :placeholder="post.desc || '继承公共文案'"
              />
            </el-form-item>
            <el-form-item label="标签">
              <el-select
                v-model="post.platforms[key].tags"
                multiple
                filterable
                allow-create
                default-first-option
                :placeholder="'继承公共：' + (post.tags || []).join('、')"
                style="width: 100%"
              />
            </el-form-item>
          </el-form>
        </el-tab-pane>
      </el-tabs>

      <template #footer>
        <span class="tips" style="float: left; line-height: 32px">
          保存后写入 post.yaml
        </span>
        <el-button @click="showEditor = false">取消</el-button>
        <el-button type="primary" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<script>
import { ipcRenderer, shell } from "electron";
import { useWorkspaceStore } from "@/store/workspace";
import {
  getLibraryRoot,
  setLibraryRoot,
  listEpisodes,
  createEpisode,
  readPost,
  episodeVideoPath,
  writePost,
  renameEpisodeToTitle,
  importAsset,
  lastEpisode,
} from "@/utils/library";
import {
  PLATFORM_KEYS,
  PLATFORM_NAME_BY_KEY,
  PLATFORM_REQUIRED_FIELDS,
  emptyPost,
  resolveForPlatform,
  titleSimilarity,
  titleUnchangedFromLast,
} from "../../shared/postFile.js";

export default {
  name: "LibraryPanel",
  data() {
    return {
      root: "",
      episodes: [],
      showEditor: false,
      activeTab: "common",
      editingDir: "",
      editingName: "",
      post: emptyPost(),
      lastPost: null,
      platformKeys: PLATFORM_KEYS,
    };
  },
  computed: {
    // Pinia store 必须放 computed：放 data 会被 Vue 2 observer 遍历而丢失 getter 响应性
    wsStore() {
      return useWorkspaceStore();
    },
    /** 差异化检查：平台之间标题过于接近，以及标题与上一期没改 */
    dupWarnings() {
      const out = [];
      if (titleUnchangedFromLast(this.post, this.lastPost)) {
        out.push({
          pct: "100%",
          text: "标题与上一期完全相同 —— 新建一期是整份复制的，请确认是否忘了改标题",
        });
      }
      const enabled = this.platformKeys.filter(
        (k) => this.post.platforms[k] && this.post.platforms[k].enabled !== false
      );
      const titles = enabled.map((k) => ({
        key: k,
        title: resolveForPlatform(this.post, k).title,
      }));
      for (let i = 0; i < titles.length; i++) {
        for (let j = i + 1; j < titles.length; j++) {
          const s = titleSimilarity(titles[i].title, titles[j].title);
          if (s >= 0.85) {
            out.push({
              pct: Math.round(s * 100) + "%",
              text: `${this.platformName(titles[i].key)} 与 ${this.platformName(
                titles[j].key
              )} 的标题几乎一致，建议改写其一`,
            });
          }
        }
      }
      return out;
    },
  },
  watch: {
    "wsStore.activeId"() {
      this.reload();
    },
  },
  async mounted() {
    this.root = await getLibraryRoot();
    await this.reload();
  },
  methods: {
    platformName(key) {
      return PLATFORM_NAME_BY_KEY[key] || key;
    },
    requiredFields(key) {
      return PLATFORM_REQUIRED_FIELDS[key] || [];
    },
    hasOverride(key) {
      const p = this.post.platforms[key] || {};
      return !!(p.title || p.desc || (p.tags && p.tags.length) || p.cover);
    },
    async reload() {
      if (!this.wsStore.activeName) {
        this.episodes = [];
        return;
      }
      try {
        this.episodes = await listEpisodes(this.wsStore.activeName);
      } catch (e) {
        console.error("[library] 列出失败:", e);
        this.episodes = [];
      }
    },
    async chooseRoot() {
      const dir = await ipcRenderer.invoke("dialog:openDirectory");
      if (!dir) return;
      const picked = Array.isArray(dir) ? dir[0] : dir;
      if (!picked) return;
      const r = await setLibraryRoot(picked);
      if (!r.ok) {
        this.$message.warning(r.message);
        return;
      }
      this.root = r.value;
      await this.reload();
      this.$message.success("素材目录已更新");
    },
    openRoot() {
      shell.openPath(this.root);
    },
    openDir(dir) {
      shell.openPath(dir);
    },
    async createNext() {
      if (!this.wsStore.activeName) {
        this.$message.warning("请先创建一个工作区");
        return;
      }
      try {
        const r = await createEpisode(this.wsStore.activeName);
        await this.reload();
        this.$message.success(
          r.inheritedFrom ? `已复制上一期：${r.inheritedFrom}` : "已新建第一期"
        );
        const row = this.episodes.find((e) => e.dir === r.dir);
        if (row) this.edit(row);
      } catch (e) {
        this.$message.error("新建失败：" + e.message);
      }
    },
    async edit(row) {
      this.editingDir = row.dir;
      this.editingName = row.name;
      this.post = readPost(row.dir);
      this.activeTab = "common";
      // 差异化检查要跟「上一期」比，注意排除自己
      try {
        const list = await listEpisodes(this.wsStore.activeName);
        const prev = list.find((e) => e.hasPost && e.dir !== row.dir);
        this.lastPost = prev ? readPost(prev.dir) : null;
      } catch (e) {
        this.lastPost = null;
      }
      this.showEditor = true;
    },
    save() {
      try {
        writePost(this.editingDir, this.post);
      } catch (e) {
        this.$message.error("保存失败：" + e.message);
        return;
      }
      // 文案已经落盘了，后面改名成不成都不该再挡着用户
      this.showEditor = false;
      const r = renameEpisodeToTitle(this.editingDir, this.post.title);
      if (r.renamed) this.editingDir = r.dir;
      this.reload();
      if (r.ok) {
        this.$message.success("已写入 post.yaml");
      } else {
        // 文件夹被资源管理器或播放器占着就会改名失败。列表标题读的是 post.yaml，
        // 所以这只是文件夹名难看，功能不受影响 —— 说一声就行，不当错误报。
        this.$message.warning(
          "已写入 post.yaml；文件夹没能改名（可能正被占用），不影响使用"
        );
      }
    },
    /**
     * 把这一期交给发布对话框。素材库只负责攒素材与文案，发布仍走既有的
     * LocalVideoPublish，避免在已验证的发布链路旁边再开一条。
     */
    publish(row) {
      if (!row.hasVideo) {
        this.$message.warning("这一期还没有视频，先点「选视频」");
        return;
      }
      if (!row.hasPost) {
        this.$message.warning("这一期还没有文案，先点「编辑文案」");
        return;
      }
      const post = readPost(row.dir);
      const filePath = episodeVideoPath(row.dir);
      if (!filePath) {
        this.$message.error("找不到 video.mp4，请重新「选视频」");
        return;
      }
      this.$emit("publish", { filePath, post });
    },
    async chooseVideo(row) {
      const file = await ipcRenderer.invoke("dialog:openVideoFile");
      const picked = Array.isArray(file) ? file[0] : file;
      if (!picked) return;
      const r = importAsset(row.dir, picked, "video");
      if (!r.ok) {
        this.$message.error("导入失败：" + r.message);
        return;
      }
      await this.reload();
      this.$message.success("视频已导入为 video.mp4");
    },
    lastEpisode,
  },
};
</script>

<style scoped>
.library-panel {
  margin-bottom: 16px;
}
.card-header {
  display: flex;
  align-items: center;
  gap: 10px;
}
.header-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}
.root-path {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--ink-3);
  max-width: 360px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lib-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.tips {
  font-size: 12px;
  color: var(--ink-3);
}
.ep-title {
  font-weight: 500;
}
.asset-tag {
  margin-right: 4px;
}
.lib-empty {
  padding: 28px 0;
  text-align: center;
  color: var(--ink-3);
  font-size: 13px;
}
.ov-dot {
  display: inline-block;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--flare);
  vertical-align: middle;
  margin-left: 4px;
}
.dupe-box {
  margin-top: 8px;
  padding: 10px 12px;
  border: 1px solid var(--flare-line);
  background: var(--flare-soft);
  border-radius: 4px;
}
.dupe-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--flare);
  margin-bottom: 6px;
}
.dupe-line {
  display: flex;
  gap: 10px;
  font-size: 12px;
  color: var(--ink-2);
  line-height: 1.8;
}
.dupe-pct {
  font-family: var(--mono);
  font-weight: 600;
  color: var(--flare);
  min-width: 40px;
}
</style>
