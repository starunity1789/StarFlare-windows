<template>
  <div class="page-shell">
    <div class="page-header">
      <div>
        <h1 class="page-title">发布历史</h1>
        <p class="page-desc">按视频聚合，一行一条内容，横向看各平台的结果。</p>
      </div>
      <div class="header-actions">
        <el-tag size="small" type="success">成功 {{ stats.ok }}</el-tag>
        <el-tag size="small" type="danger">失败 {{ stats.fail }}</el-tag>
        <el-button size="small" @click="load">刷新</el-button>
      </div>
    </div>

    <el-card
      v-for="(rows, date) in dataList"
      :key="date"
      class="section-card"
      shadow="never"
    >
      <div slot="header" class="card-header">
        <span class="date">{{ date }}</span>
        <span class="muted">本地发布记录</span>
      </div>
      <el-table :data="rows" border size="small" style="width: 100%">
        <el-table-column prop="bt" label="标题" min-width="200" />
        <el-table-column prop="phone" label="工作区" width="120" />
        <el-table-column label="各平台结果" min-width="300">
          <template slot-scope="s">
            <div v-for="(sub, i) in s.row.showAlltype || []" :key="i" class="pt-line">
              <span class="pt-name">{{ sub.pt }}</span>
              <el-tag size="mini" :type="statusType(sub.publishStatus)">
                {{ statusText(sub.publishStatus) }}
              </el-tag>
              <span class="muted">
                成功 {{ n(sub.publishSuccessCount) }} · 失败 {{ n(sub.publishFailCount) }}
                <template v-if="n(sub.publishAbnormalCount)">
                  · 异常 {{ n(sub.publishAbnormalCount) }}
                </template>
              </span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="100" align="right">
          <template slot-scope="s">
            <el-button size="mini" type="danger" plain @click="remove(s.row, date)"
              >删除</el-button
            >
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <div v-if="!hasAny" class="empty">还没有任何发布记录。</div>
  </div>
</template>

<script>
import dataRequest from "@/utils/dataRequest";

export default {
  name: "PublishHistory",
  data() {
    return { dataList: {} };
  },
  computed: {
    hasAny() {
      return Object.keys(this.dataList).length > 0;
    },
    stats() {
      let ok = 0;
      let fail = 0;
      for (const rows of Object.values(this.dataList)) {
        for (const row of rows || []) {
          for (const sub of row.showAlltype || []) {
            ok += this.n(sub.publishSuccessCount);
            fail += this.n(sub.publishFailCount) + this.n(sub.publishAbnormalCount);
          }
        }
      }
      return { ok, fail };
    },
  },
  created() {
    this.load();
  },
  methods: {
    n(v) {
      const x = Number(v);
      return Number.isFinite(x) && x > 0 ? x : 0;
    },
    statusType(s) {
      if (s === "success") return "success";
      if (s === "failed") return "danger";
      if (s === "publishing" || s === "drafting") return "warning";
      return "info";
    },
    statusText(s) {
      return (
        {
          success: "已发布",
          failed: "失败",
          publishing: "发布中",
          drafting: "存草稿中",
        }[s] || "未知"
      );
    },
    async load() {
      try {
        const res = await dataRequest({
          type: "get",
          fileName: "pushData",
          pageSize: 30,
        });
        this.dataList = (res && res.data) || {};
      } catch (e) {
        console.error("[history] 加载失败:", e);
        this.dataList = {};
      }
    },
    async remove(row, date) {
      try {
        await this.$confirm("确定删除这条记录吗？", "提示", { type: "warning" });
      } catch (e) {
        return;
      }
      await dataRequest({
        type: "delete",
        fileName: "pushData",
        item: { id: row.id, date },
      });
      this.load();
    },
  },
};
</script>

<style lang="scss" scoped>
.date { font-family: var(--mono); font-weight: 600; }
.pt-line { display: flex; align-items: center; gap: 8px; line-height: 2; }
.pt-name { min-width: 64px; font-weight: 500; font-size: 12.5px; }
</style>
