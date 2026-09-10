---
layout: home
title: 闪星者 StarFlare
titleTemplate: 不做自动化的多平台视频发布工具
description: 开源多平台视频发布工具。不模拟点击、不伪装浏览器、不注入脚本——只把浏览器开到正确的账号身份上、把文案摊在手边，上传和发布由人完成。

hero:
  name: 闪星者 StarFlare
  text: 不替你按下发布键
  tagline: 把一期视频 + 一套文案发到抖音、快手、哔哩哔哩、微信视频号、小红书。不模拟点击，不伪装浏览器，不注入脚本——因为它本来就不是机器人，真正在操作的是你。
  image:
    src: /logo.png
    alt: 闪星者 StarFlare
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/getting-started
    - theme: alt
      text: 查看仓库
      link: https://github.com/starunity1789-bot/StarFlare-win

features:
  - title: 账号身份不会串
    details: 每个「工作区 × 平台」一个独立的真实 Chrome profile，登录态与缓存完全隔离。登录和发布用的是同一个浏览器，不存在两套登录态对不上的问题。
  - title: 文案摊在手边
    details: 标题、短标题、标签、简介左栏一次列全，框选复制即可。一期内容用 post.yaml 描述，公共层写一遍，各平台只写要不一样的部分。
  - title: 没有可被识别的痕迹
    details: 启动的是一个干净的真实 Chrome，只传三个再普通不过的参数，不注入脚本、不连调试端口、不伪造 User-Agent。
  - title: 全程本地
    details: 素材、文案、登录态、发布记录全部留在本机。不上传任何数据，不做任何遥测。
---

## 它做什么，不做什么

只做两件事：

1. **把浏览器开到正确的账号身份上**
2. **把这一期的文案摊在手边**

上传视频、填表、点发布，**由你自己在浏览器里完成**。

## 为什么不做自动化

本项目 fork 自 [MatrixMedia](https://github.com/hanliang97/MatrixMedia)，上游是一套完整的
puppeteer 自动化方案：自动填表、自动上传、自动点发布。**这条路我们走过，然后主动放弃了。**

不是没做出来，是做出来之后维护不住，而且不安全。

**维护成本。** 平台页面随时改版，每改一次就要重修一次。页面状态还会误判——投稿明明成功了，
因为页面不跳转被判成「发布异常」，再叠加熔断，一次误判掐停整批。时序也会打架：
你以为卡死了手动去点投稿，正好把脚本操作到一半的表单换掉。

**安全成本。** 自动化要工作，就得对抗平台的检测；对抗检测，就要伪装。

而**伪装比裸自动化更容易被抓**。正常 Chrome 的 `navigator.webdriver` 本来就是 `false`；
你用 `Object.defineProperty` 造一个假的出来，对方一测这个 getter 的 `toString()` 就露馅——
真的是 `[native code]`，假的不是。等于举手说「我在藏东西」。

放弃自动化之后，**没有什么需要伪装了**。

## 安全边界

说清楚，不吹。手动流程**消除的**是「自动化被识别」这一整类特征：

| | |
| --- | --- |
| ✅ | 没有脚本操作页面，没有可被检测的自动化痕迹 |
| ✅ | 没有伪装 UA、没有指纹欺骗，浏览器如实报告自己是什么 |
| ✅ | 每个账号独立 Chrome profile，登录态与缓存完全隔离 |
| ✅ | 全程本地运行，不上传任何数据，不做任何遥测 |

下面这三条**不受影响**，取决于使用习惯，任何软件都解决不了：

| | |
| --- | --- |
| ⚠️ | 同一个 IP 下登录多个账号 |
| ⚠️ | 同一平台多账号的发布节奏过于规律 |
| ⚠️ | 跨账号发布高度重复的内容 |

**用得安不安全，最终取决于你怎么用。** 这个工具能保证的是：它自己不会成为你被标记的原因。

## 支持平台

抖音 · 快手 · 哔哩哔哩 · 微信视频号 · 小红书

## 开源说明

以 **GPL-2.0** 开源，基于 [MatrixMedia](https://github.com/hanliang97/MatrixMedia)
（作者 [@hanliang97](https://github.com/hanliang97)）改造。
欢迎在 [GitHub](https://github.com/starunity1789-bot/StarFlare-win) 提 Issue 与 PR。
