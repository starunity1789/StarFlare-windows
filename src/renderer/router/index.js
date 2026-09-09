import Router from "vue-router";
import Layout from "@/layout";

/**
 * 闪星者的五个固定页面。
 *
 * 上游为每个账号动态生成一条路由，侧栏就是一棵账号树；账号一多、
 * 工作区一分，那棵树很快就没法看了。这里改成固定导航，账号由「账号中心」
 * 一张表统一呈现，账号数据来自 store/accounts.js 而不是路由。
 */
export const constantRouterMap = [
  { path: "/", redirect: "/publish", hidden: true },
  {
    path: "/publish",
    component: Layout,
    children: [
      {
        path: "",
        name: "发布台",
        component: () => import("@/views/videoManager/index"),
        meta: { title: "发布台" },
      },
    ],
  },
  {
    path: "/queue",
    component: Layout,
    children: [
      {
        path: "",
        name: "发布队列",
        component: () => import("@/views/queue/index"),
        meta: { title: "发布队列" },
      },
    ],
  },
  {
    path: "/history",
    component: Layout,
    children: [
      {
        path: "",
        name: "发布历史",
        component: () => import("@/views/history/index"),
        meta: { title: "发布历史" },
      },
    ],
  },
  {
    path: "/accounts",
    component: Layout,
    children: [
      {
        path: "",
        name: "账号中心",
        component: () => import("@/views/accounts/index"),
        meta: { title: "账号中心" },
      },
    ],
  },
  {
    path: "/risk",
    component: Layout,
    children: [
      {
        path: "",
        name: "风控设置",
        component: () => import("@/views/risk/index"),
        meta: { title: "风控设置" },
      },
    ],
  },
  { path: "*", component: () => import("@/views/404"), hidden: true },
];

const createRouter = () =>
  new Router({
    scrollBehavior: () => ({ y: 0 }),
    routes: constantRouterMap,
  });

export function resetRouter() {
  const newRouter = createRouter();
  router.matcher = newRouter.matcher;
}
const router = createRouter();

export default router;
