import { defineStore } from "pinia";
import Layout from "@/layout";
import { ipcRenderer } from "electron";
import router from "@/router";
import VueRouter from "vue-router";

import { constantRouterMap } from "@/router";
import { buildPartition } from "../../shared/workspace.js";
import { useWorkspaceStore } from "./workspace";
import {
  setAccountLoginFlag,
  clearAccountLoginFlag,
} from "@/utils/accountLoginFlag";
import {
  buildGroupOrderMap,
  sortGroupRoutes,
} from "../../shared/accountGroupOrder.js";

const getCookieTaskHandlers = new Map();
let getCookieListenerBound = false;

function ensureGetCookieDoneListener() {
  if (getCookieListenerBound) return;
  getCookieListenerBound = true;
  ipcRenderer.on("getCookie-done", (event, data) => {
    const { taskId } = data;
    const handler = getCookieTaskHandlers.get(taskId);
    if (handler) {
      handler(data);
      getCookieTaskHandlers.delete(taskId);
    }
  });
}

function addFetchRoute(routes) {
  return new Promise((resolve) => {
    fetch("http://localhost:30088/changeData", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: "get",
        fileName: "account",
        pageSize: 9999,
      }),
    })
      .then((r) => r.json())
      .catch((err) => {
        console.error("[permission] 拉取账号路由失败:", err);
        return {};
      })
      .then((r) => {
        const endData = {};
        const payload = r && typeof r === "object" ? r : {};
        const raw =
          payload.data != null &&
          typeof payload.data === "object" &&
          !Array.isArray(payload.data)
            ? payload.data
            : {};
        const groupOrderMap = buildGroupOrderMap(raw);

        // 工作区名字只作显示，随时可改；账号靠 wsId 归属，改名不影响登录态
        const wsStore = useWorkspaceStore();
        const wsNameOf = (id) => {
          const w = wsStore.list.find((x) => x.id === id);
          return w ? w.name : id;
        };

        for (const item in raw) {
          const v = raw[item];
          v.forEach((i) => {
            // 没有 wsId 的是上游旧格式账号，不再归属任何工作区，直接跳过
            if (!i.wsId) return;
            const wsId = i.wsId;
            const wsName = wsNameOf(wsId);
            if (!endData[wsId]) {
              endData[wsId] = {
                path: "/accountManager/" + wsId,
                name: `accountManager-${wsId}`,
                component: Layout,
                redirect: "accountManager",
                meta: {
                  title: wsName,
                  wsId,
                  phone: wsName,
                  groupOrder: i.groupOrder,
                },
                children: [
                  {
                    path: i.pt,
                    name: `${wsId}-${i.pt}`,
                    component: () => import("@/views/accountManager/index"),
                    meta: { title: i.pt, ...i, wsId, date: item },
                  },
                ],
              };
            } else {
              endData[wsId].children.push({
                path: i.pt,
                name: `${wsId}-${i.pt}`,
                component: () => import("@/views/accountManager/index"),
                meta: { title: i.pt, ...i, wsId, date: item },
              });
            }
            const taskId = Date.now() + Math.random();
            const partition = buildPartition(wsId, i.pt);

            ensureGetCookieDoneListener();
            ipcRenderer.send("getCookie", {
              taskId,
              partition,
              url: i.url,
              pt: i.pt,
              name: `${wsNameOf(i.wsId)}${i.pt}登录`,
            });
            getCookieTaskHandlers.set(taskId, (data) => {
              const flagName =
                data.flagName || `${wsNameOf(i.wsId)}${i.pt}登录`;
              if (data.success) {
                if (data.result) {
                  setAccountLoginFlag(flagName, data.loginExpiresAtMs);
                  try {
                    document.cookie = data.result;
                  } catch (e) {
                    /* file:// 下 document.cookie 常不可用 */
                  }
                } else {
                  clearAccountLoginFlag(flagName);
                }
              } else {
                clearAccountLoginFlag(flagName);
                console.error(`[${wsNameOf(i.wsId)}${i.pt}] 登录状态失败:`, data.error);
              }
            });
          });
        }

        const sortedRoutes = sortGroupRoutes(
          Object.values(endData),
          groupOrderMap
        );
        sortedRoutes.forEach((route) => {
          routes.push(route);
        });
        localStorage.setItem("accountTree", JSON.stringify(endData));

        resolve(routes);
      });
  });
}

export const usePermissionStore = defineStore({
  id: "permission",
  state: () => ({
    routers: [],
  }),
  actions: {
    GenerateRoutes() {
      return new Promise(async (resolve) => {
        // 账号树按 wsId 分组、标题取工作区名，必须先把工作区读出来
        const wsStore = useWorkspaceStore();
        if (!wsStore.loaded) await wsStore.load();

        let accessedRouters = [];
        accessedRouters = await addFetchRoute(accessedRouters);

        const newRouter = new VueRouter({
          routes: constantRouterMap,
        });

        router.matcher = newRouter.matcher;

        accessedRouters.forEach((item) => {
          router.addRoute(item);
        });

        this.routers = constantRouterMap.concat(accessedRouters);

        const { fullPath } = router.currentRoute;
        if (fullPath && fullPath !== "/") {
          const resolved = router.resolve(fullPath);
          if (resolved.route.matched.length) {
            router.replace(fullPath).catch(() => {});
          }
        }

        resolve(this.routers);
      });
    },
  },
});
