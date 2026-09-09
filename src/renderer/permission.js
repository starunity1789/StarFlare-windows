import router from "./router";
import Performance from "@/tools/performance";
import dataRequest from "@/utils/dataRequest";
import { useWorkspaceStore } from "@/store/workspace";
import { useAccountsStore } from "@/store/accounts";

let bootstrapped = false;

/**
 * 首次进入时把工作区与账号读出来。
 *
 * 上游在这里为每个账号动态注册一条路由，侧栏因此是一棵账号树。
 * 新外壳用固定的五个页面，账号只是数据，所以这里只负责加载，不再动路由表。
 */
export function usePermission() {
  let end = null;
  router.beforeEach(async (to, from, next) => {
    end = Performance.startExecute(`${from.path} => ${to.path} 路由耗时`);
    if (!bootstrapped) {
      bootstrapped = true;
      try {
        const ws = useWorkspaceStore();
        await ws.load();
        await useAccountsStore().load();
      } catch (e) {
        console.error("[bootstrap] 加载工作区/账号失败:", e);
      }
      dataRequest({
        fileName: "config",
        type: "config",
        item: { action: "get" },
      })
        .then((res) => {
          localStorage.setItem("config", JSON.stringify(res.data));
        })
        .catch(() => {});
    }
    next();
    setTimeout(() => end(), 0);
  });
}
