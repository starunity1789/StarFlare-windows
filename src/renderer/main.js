import Vue from "vue";
import { ipcRenderer } from "electron";
import { createPinia, PiniaVuePlugin } from "pinia";
import Router from "vue-router";

import App from "./App";
import router from "./router";
import { usePermission } from "./permission";
// 引用element
import ElementUI from "element-ui";
import "element-ui/lib/theme-chalk/index.css";
// 日志
import "./error";
import "./icons";
import "@/styles/index.scss";
// windi 的 preflight 会重置一批基础样式，必须排在主题之前，
// 否则它会把 theme.scss 里定的底色和字体又冲掉。
import "windi.css";
import "@/styles/theme.scss";
import "@/styles/element-dark.scss";

const pinia = createPinia();

if (!process.env.IS_WEB) {
  ipcRenderer.invoke("IsUseSysTitle").then((res) => {
    if (!res) {
      require("@/styles/custom-title.scss");
    }
  });
}

ipcRenderer.invoke("statr-server").then((res) => {
  if (!res) {
    console.log("重启服务器");
  }
});

Vue.use(PiniaVuePlugin); // 确保pinia在最先挂载
Vue.use(Router);

usePermission(); // 放在后面，确保加载顺序

Vue.use(ElementUI);

if (!process.env.IS_WEB) {
  ipcRenderer.on("app-quit-toast", () => {
    Vue.prototype.$message.warning("退出会停止正在发布的视频");
  });

  // 串行发布的进度提示。挂在这里而不是发布页：切到别的页面也要能收到。
  ipcRenderer.on("publish:progress", (_e, payload = {}) => {
    if (payload.type === "step") {
      // 普通步骤只在「发布队列」页显示，不打扰；需要人工介入的必须弹出来
      if (payload.awaitingHuman) {
        Vue.prototype.$notify({
          title: "需要你操作",
          message: `${payload.platform || "发布"}：${
            payload.step || "请在浏览器窗口中完成验证"
          }`,
          type: "warning",
          duration: 0,
        });
      }
      return;
    }
    if (payload.type === "platform-done") {
      const name = payload.platform || "该平台";
      const kind =
        {
          success: { verb: "发布成功", type: "success", ms: 4000 },
          failure: { verb: "发布失败", type: "error", ms: 8000 },
          neutral: { verb: "已跳过", type: "info", ms: 5000 },
        }[payload.outcome] || { verb: "已结束（结果未确认）", type: "warning", ms: 8000 };
      const tail = payload.next ? `，开始发布 ${payload.next}` : "";
      Vue.prototype.$message({
        type: kind.type,
        message: `${name} ${kind.verb}${tail}`,
        duration: kind.ms,
      });
    } else if (payload.type === "batch-done") {
      const { total = 0, succeeded = 0, failed = 0, other = 0 } = payload;
      const parts = [`成功 ${succeeded}`];
      if (failed) parts.push(`失败 ${failed}`);
      if (other) parts.push(`其他 ${other}`);
      const clean = !failed && !other;
      Vue.prototype.$notify({
        title: "发布完毕",
        message: clean
          ? `所有已选择的平台发布完毕，共 ${total} 个全部成功`
          : `所有已选择的平台发布完毕：共 ${total} 个，${parts.join("，")}`,
        type: clean ? "success" : "warning",
        duration: clean ? 6000 : 0,
      });
    }
  });
}

Vue.config.productionTip = false;

new Vue({
  components: { App },
  router,
  pinia,
  template: "<App/>",
}).$mount("#app");
