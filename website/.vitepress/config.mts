import { defineConfig } from "vitepress";

const repoUrl = "https://github.com/starunity1789-bot/StarFlare-win";
const siteUrl = "https://starunity1789-bot.github.io/StarFlare-win/";
const siteTitle = "闪星者 StarFlare — 不做自动化的多平台视频发布工具";
const siteDescription =
  "闪星者 StarFlare：开源多平台视频发布工具。不模拟点击、不伪装浏览器、不注入脚本 —— 只把浏览器开到正确的账号身份上、把文案摊在手边，上传和发布由人完成。支持抖音、快手、哔哩哔哩、微信视频号、小红书，每个账号独立 Chrome 身份，全程本地运行。";

export default defineConfig({
  // base 必须和仓库名一致，否则所有 CSS/JS 都会 404。
  // 这里曾经是上游的 "/MatrixMedia/"，而站点部署在 /StarFlare/ 下，
  // 结果整个页面裸奔了很久。
  base: "/StarFlare-win/",
  lang: "zh-CN",
  title: "闪星者 StarFlare",
  description: siteDescription,
  cleanUrls: true,
  lastUpdated: true,
  ignoreDeadLinks: true,

  // 避免继承仓库根 .postcssrc.js（需要根项目的 autoprefixer）
  vite: {
    css: {
      postcss: {
        plugins: [],
      },
    },
  },

  head: [
    ["link", { rel: "icon", href: "/StarFlare-win/favicon.ico" }],
    ["meta", { name: "robots", content: "index,follow" }],
    ["meta", { name: "theme-color", content: "#e0a63c" }],
    ["meta", { property: "og:type", content: "website" }],
    ["meta", { property: "og:site_name", content: "闪星者 StarFlare" }],
    ["meta", { property: "og:title", content: siteTitle }],
    ["meta", { property: "og:description", content: siteDescription }],
    ["meta", { property: "og:url", content: siteUrl }],
    ["meta", { property: "og:image", content: `${siteUrl}og.png` }],
    ["meta", { property: "og:locale", content: "zh_CN" }],
    ["meta", { name: "twitter:card", content: "summary" }],
    ["meta", { name: "twitter:title", content: siteTitle }],
    ["meta", { name: "twitter:description", content: siteDescription }],
    ["meta", { name: "twitter:image", content: `${siteUrl}og.png` }],
    ["link", { rel: "canonical", href: siteUrl }],
  ],

  sitemap: {
    hostname: siteUrl,
  },

  themeConfig: {
    logo: "/logo.png",
    siteTitle: "闪星者 StarFlare",
    outline: { label: "本页目录" },
    lastUpdated: { text: "最后更新" },
    docFooter: { prev: "上一页", next: "下一页" },
    returnToTopLabel: "回到顶部",
    sidebarMenuLabel: "菜单",
    darkModeSwitchLabel: "主题",

    nav: [
      { text: "首页", link: "/" },
      { text: "快速开始", link: "/guide/getting-started" },
      { text: "GitHub", link: repoUrl },
    ],

    sidebar: {
      "/guide/": [
        {
          text: "指南",
          items: [{ text: "快速开始", link: "/guide/getting-started" }],
        },
      ],
    },

    socialLinks: [{ icon: "github", link: repoUrl }],

    footer: {
      message: `手动发布，不做自动化 · GPL-2.0 · 基于 <a href="https://github.com/hanliang97/MatrixMedia">MatrixMedia</a> 改造`,
      copyright: `Copyright © 闪星者 StarFlare · <a href="${repoUrl}">GitHub</a>`,
    },

    search: {
      provider: "local",
      options: {
        translations: {
          button: { buttonText: "搜索", buttonAriaLabel: "搜索" },
          modal: {
            displayDetails: "显示详情",
            resetButtonTitle: "清除查询",
            backButtonTitle: "返回",
            noResultsText: "无结果",
            footer: {
              selectText: "选择",
              navigateText: "切换",
              closeText: "关闭",
            },
          },
        },
      },
    },
  },

  transformPageData(pageData) {
    const isHome = pageData.relativePath === "index.md";
    const path = isHome ? "" : pageData.relativePath.replace(/\.md$/, "");
    const url = `${siteUrl}${path}`.replace(/\/index$/, "/");
    pageData.frontmatter.head ??= [];
    pageData.frontmatter.head.push(["link", { rel: "canonical", href: url }]);
    pageData.frontmatter.head.push([
      "meta",
      { property: "og:url", content: url },
    ]);
    if (!isHome && pageData.title) {
      pageData.frontmatter.head.push([
        "meta",
        {
          property: "og:title",
          content: `${pageData.title} | 闪星者 StarFlare`,
        },
      ]);
    }
  },

  transformHead({ pageData }) {
    if (pageData.relativePath !== "index.md") return [];
    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "闪星者 StarFlare",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Windows",
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "CNY",
      },
      description: siteDescription,
      url: siteUrl,
      downloadUrl: `${repoUrl}/releases`,
      license: "https://www.gnu.org/licenses/old-licenses/gpl-2.0.html",
      codeRepository: repoUrl,
    };
    return [
      ["script", { type: "application/ld+json" }, JSON.stringify(jsonLd)],
    ];
  },
});
