# 闪星者 StarFlare — 交接说明

写给接手这个项目的下一个人（或下一个 AI 会话）。读完这份就能直接干活，
不需要翻聊天记录。

最后更新：2026-09-10，版本 0.12.8，分支 `starflare`。

---

## 1. 这是什么

一个 Windows 桌面工具（Electron + Vue 2 + Element UI），给自媒体作者把
**一期视频 + 一套文案**发布到多个中文平台：抖音 / 快手 / 哔哩哔哩 / 微信视频号 / 小红书。

fork 自 [MatrixMedia](https://github.com/hanliang97/MatrixMedia)（上游 remote 名为 `upstream`），
改造后更名为闪星者。所有工作在 `starflare` 分支，已推送到
`origin` = `starunity1789-bot/StarFlare`。

**上游 `main` 分支不要动**，改造全部落在 `starflare`。

---

## 2. 最重要的一件事：这个项目已经从「自动化」转向「手动」

原项目用 puppeteer 驱动平台页面自动填表、上传、点发布。**这条路已经放弃了。**

放弃的原因不是没做出来，而是做出来之后维护不住：

- 平台页面选择器会失效（哔哩哔哩上传框、创作声明、上传完成状态都栽过）
- 页面状态会误判（投稿成功不跳转，被判成「发布异常」，再叠加熔断掐停整批）
- 时序会打架（用户以为卡死就手动点投稿，把脚本正在操作的表单换掉）
- 每个平台改版一次就要重修一次，用户承担不起这个持续成本

**现在的形态**：软件只做两件自动化真正可靠的事——

1. 用「工作区 × 平台」对应的 Chrome profile 把浏览器开到**正确的账号身份**上
2. 把这一期的标题 / 短标题 / 标签 / 简介**摊在手边**，供复制

上传和点发布由人完成。这个决定是用户在 2026-09-10 明确拍板的，
**不要在没有新的、明确的要求下把自动化改回主流程**。

---

## 3. 用户的完整使用流程

1. 账号中心 → 新建工作区（上限 4 个）
2. 账号中心 → 添加账号 → 打开登录窗口，在独立浏览器里登录各平台
3. 发布台 → 素材库 → 新建一期（自动继承上一期全部字段）→ 编辑文案 → 选视频
4. 素材库那一行点「发布」
5. 「填写发布内容」确认文案 → 下一步
6. 「账号平台选择」勾选这期要发的平台 → 下一步
7. **发射台**：对话框一弹出就会自动预热（在后台把各平台发布页拉起来），
   也可以点「全部打开」或逐个「打开发布页」；在弹出的 Chrome 里手动上传发布，
   文案在左栏，可框选 Ctrl+C 或点「复制」
8. 每个平台发完点「已发布」，全部完成后点「完成并记录」，写入本地发布记录

---

## 4. 关键设计与踩过的坑

### 4.1 账号身份靠 partition 隔离，不能拼错

- Electron session：`persist:<wsId>:<平台>`，见 `src/shared/workspace.js` 的 `buildPartition`
- 真实 Chrome profile：`<userData>/profiles/<wsId>-<平台缩写>`，见 `chromeProfileDirName`

**踩过的坑**：`wsId` 在传递中丢失会拼出 `persist::抖音`，导致登录态对不上、
Chrome profile 命名错乱。CLI 曾经用上游旧格式 `persist:<phone><平台>`，
连到空 session 永远判定未登录（已在 `src/main/cli/index.js` 的
`applyAccountFromStore` 修复）。

改任何涉及 partition 的代码前，先确认 `wsId` 一路传到底。

### 4.2 数据存放位置（三处，别搞混）

| 内容 | 位置 |
|---|---|
| 账号 / 工作区 / 发布记录 / 设置 | `<文档>/MatrixMedia/data/`（见 `src/main/server/utils.js`） |
| 登录态、Chrome profile | `<userData>/`，即 `%APPDATA%/matrix-video/` |
| 素材（视频、封面、post.yaml） | 用户自选目录，默认桌面下某个文件夹 |

**`app.name` 必须保持 `matrix-video`**（`src/main/index.js` 里强制设置）。
它决定 userData 目录名，改了等于换目录，所有登录态、工作区配置、
Chrome profile 全部失联。要改必须配套写数据迁移。

### 4.3 内置数据服务的令牌

渲染进程通过 `http://127.0.0.1:30088/changeData` 读写数据。上游用 Origin 白名单
鉴权，但打包后渲染进程跑在 `file://` 上，Chromium 发的 Origin 是字符串 `"null"`，
白名单必然落空——**打包版所有数据读写都被自家服务 403，界面却提示成功**。

现改为每次运行随机生成的令牌（`src/main/server/apiToken.js`），渲染进程经
IPC `app:apiToken` 取一次。服务只监听 `127.0.0.1`。

**教训**：凡是「开发模式好用、打包后不好用」的问题，先想 origin / 路径 / 打包资源。

### 4.4 一期的标题，真源是 post.yaml，不是文件夹名

文件夹名 `<日期> <标题>` 是在**新建那一刻**用当时的 `post.title` 拼死的，之后在
编辑器里改标题不会改文件夹名。素材库列表原来显示的是从文件夹名反解出来的标题，
于是标题永远停在创建那一刻：

- 工作区第一期：新建时 `post.title` 是空的 → 文件夹只有日期 → 恒显示「（未命名）」
- 后面几期：新建 = 整份复制上一期 → 文件夹带着上期标题 → 恒显示上一期的名字

现已改成列表读 `post.yaml`（`listEpisodes` 会返回 `title`），保存文案时再顺带把
文件夹改名（`renameEpisodeToTitle`）。**改名是尽力而为，失败不阻断保存** ——
文件夹被资源管理器占着、视频正被播放器读着，Windows 上 rename 就会 EPERM/EBUSY。
显示层已经不依赖文件夹名了，名字对不上只是难看。

改名里两个容易写错的地方：

- **比的是文件夹名，不是标题**。`episodeFolderName` 会清洗 Windows 非法字符并截到
  40 字，直接拿标题比会把「清洗后本来就一样」误判成要改名，每次保存都白改一遍。
- **只改大小写不是撞名**。Windows 不区分大小写，`existsSync` 会命中自己，
  得用 `realpathSync.native` 认出来，否则 `abc` → `ABC` 会变成 `ABC (2)`。

### 4.5 登录和发布必须用同一个真实 Chrome

登录曾经走 Electron 的 BrowserWindow，并把 UA 伪装成 `Chrome/138`。两个问题：

1. **伪装是漏的**。`setUserAgent` 改不到 Client Hints —— `navigator.userAgentData`
   和 `Sec-CH-UA` 请求头照样报 Electron 自己的内核版本（Electron 24 = Chromium 112）。
   同一个会话里 UA 字符串说 138、Client Hints 说 112，自相矛盾。小红书是五个平台
   里指纹查得最狠的，这种矛盾一测一个准。视频号那份更夸张，伪装成 `Chrome/86`。
2. **登录态根本没用上**。Electron 登录态存在 `persist:<wsId>:<平台>`，而发射台开的
   是真实 Chrome 的 `profiles/<wsId>-<缩写>`，**两套互不相通**，没有任何代码把前者
   同步给后者。用户在登录窗里登录了，发射台弹出的浏览器里依然未登录，得再登一次。

现在登录也走 `launchpad:open`，和发射台同一个 profile：同一个浏览器、同一份指纹、
一份登录态。Electron 不再碰任何平台页面。

**五个平台都已实测可正常登录**（2026-09-10，0.12.7）。视频号本来最没底 —— 它原来
那份伪装 UA 带 `MicroMessenger` 标识，换成真实 Chrome 后可能被要求走别的登录方式，
结果是没问题。

**连带的取舍**：账号中心原来的「登录状态」「Cookie 预计有效」两列和「检测全部登录态」
按钮读的是 Electron session 的 cookie（`getCookie.js`）。登录搬走之后它们只会一律
显示「已掉线」，所以一并删掉了 —— 登没登录以浏览器里看到的为准。真实 Chrome 的
cookie 在 profile 的 SQLite 里且被 DPAPI 加密，应用读不了，这是这个方案的代价。

另外「发布设置」列里那个 `useRealBrowser` 标签（显示「真实浏览器 / 内置窗口」）也
删了：它是自动化时代控制发布方式的开关，手动流程下不起任何作用，却因为写着「真实
浏览器」而让人误以为登录已经走真实 Chrome 了。

### 4.6 自动更新必须指向自己的仓库

**fork 一个带自动更新的应用，最容易漏掉的就是这条。**

上游 MatrixMedia 的更新通道是 Gitee 的 `gzlingyi_0/pubtw`。改造过程中这个指向
一直没动，于是闪星者每天启动都在问上游「有没有新版」，而且一旦远端版本号比本地高：

1. 主进程**不经确认直接下载**上游的安装包
2. 下完弹一个只有「安装」按钮的框
3. 那个框用的是 Element 的 `$alert` —— 它的 `callback` 在**任何方式关闭时**都会
   触发，按 ESC、点右上角 X，一样把安装程序跑起来

也就是说：上游哪天发个 0.13.0，闪星者就会把 MatrixMedia 装回来，
**把整套已经废弃的全自动发布流程原样带回来**。

当时没出事纯属侥幸 —— 闪星者的版本号一直领先上游（0.12.x vs 0.11.3）。
真正的护栏是「每次打包升版本号」那条规矩碰巧撑住的，不是设计。

现已改为：

- 更新源集中在 `src/shared/updateSource.js`，指向 `starunity1789-bot/StarFlare`
  的 GitHub Release；主进程与渲染进程都从这里取，不再各写各的地址
- 渲染进程的「更新说明」原来也拉的是上游的 release notes（等于把别人的变更记录
  显示给闪星者的用户看），一并改掉
- 下载完成的提示从 `$alert` 换成 `$confirm`，只有点「安装」才会执行

仓库目前没有任何 Release，GitHub 返回 404，更新检查拿到空结果就当没有新版 ——
这是安全的失败方向。**要发版就在 GitHub 上建 Release，资产名保持
`StarFlare-<版本>-win-x64.exe`**，`pickReleaseInstaller` 按这个后缀匹配。

**注意这个自动检查是完全静默的**：启动时跑一次（按自然日节流，记在 localStorage 的
`matrixmedia-update-check-date`），界面上没有任何入口，只有真的开始下载才会弹窗。
所以「它到底跑没跑、跑向哪里」只能翻主进程日志（`<userData>/logs/<日期>.log`，
搜 `更新接口` 或 `remoteVer`）。

### 4.7 账号中心的「检测更新」看的是上游，而且只报信

和 4.6 那套自动更新是两回事，别搞混：

| | 4.6 的自动更新 | 4.7 的「检测更新」按钮 |
|---|---|---|
| 查谁 | 自己的 GitHub Release | **上游 MatrixMedia**（Gitee `gzlingyi_0/pubtw`） |
| 什么时候 | 启动时自动，每天一次 | 用户点了才查 |
| 查到之后 | 下载 + 提示安装 | **只提示，什么都不做** |

用户要的是「知道上游有没有动静，好自己决定要不要跟进」，**绝不是把上游装回来** ——
上游是全自动发布流程，装回来这个项目就白改了。所以那个按钮的代码路径里
**不存在任何 download / installer 调用**，改这块时务必保持。

**判断依据是 tag 变没变，不是版本号大小。** 闪星者的版本号早和上游岔开了
（这边 0.12.x，上游 0.11.3）。拿大小比的话，上游真发了 0.11.4 也会因为
「比 0.12.7 小」被判成没更新，恰好漏掉最该提示的情况。逻辑在
`src/shared/upstreamRelease.js`，基线存在 settings 的 `upstreamSeenTag`。

上游的发布说明是**别人写的内容**，界面上只能用 `{{ }}` 纯文本插值，
**永远不要用 `v-html` 渲染它**。

### 4.8 localStorage 按 origin 隔离

发布对话框的账号树曾经读 `localStorage.accountTree`，那份快照的唯一写入方是
旧外壳的 `permission.js`（已删）。开发模式的 origin 是 `http://localhost:9080`，
打包后是 `file://`，两边互不相通 —— 打包版账号树恒为空。

现已改为直接从 `store/workspace` + `store/accounts` 生成。
**不要再用 localStorage 存跨会话的业务数据。**

---

## 5. 代码地图

### 活的（手动流程用到）

```
src/renderer/components/LaunchPad.vue        发射台（本项目的核心界面）
src/renderer/components/LibraryPanel.vue     素材库
src/renderer/components/LocalVideoPublish.vue 发布对话框（前两步）
src/renderer/views/videoManager/             发布台页面
src/renderer/views/accounts/                 账号中心
src/renderer/views/history/                  发布历史
src/renderer/utils/library.js                素材库文件层（post.yaml 读写、按标题改名）
src/shared/workspace.js                      工作区模型、partition 拼装
src/shared/postFile.js                       post.yaml 模型
src/main/services/ipcMain.js                 IPC，含 launchpad:open
src/main/server/                             内置数据服务 + 令牌
```

`launchpad:open` 是发射台的核心：按 wsId + 平台算出 profile 目录，
`spawn` 一个干净的 Chrome（只传 `--user-data-dir`、`--no-first-run`、
`--no-default-browser-check`），不做任何页面操作。

### 已不在主流程（保留但不再调用）

```
src/main/services/puppeteerFile.js           自动化任务运行时、串行队列、看门狗
src/main/services/upLoad/{dy,ks,blbl,sph,xhs}.js  各平台发布器
src/main/services/upLoad/chromeAdapter.js    fakeWindow 包装
src/main/services/{pacing,forensics,humanize/}.js  节奏/熔断、失败现场、拟人化
src/main/cli/                                CLI 发布
```

这些代码是好的、也有测试，只是不再被界面调用。**先别删** ——
万一将来要恢复部分自动化，它们是现成的。但也**不要因为它们存在就默认它们能用**：
平台页面一直在变，这些选择器很可能已经失效。

#### 两个必须一直死着的登录 handler

上面那些「留着以备恢复」的代码里，有两个是例外 —— 它们做的是**指纹伪装**，
而伪装比裸自动化更容易被平台抓（正常 Chrome 的 `navigator.webdriver` 本来就是
false，用 `defineProperty` 造一个假的，对方一测 getter 的 `toString()` 就露馅：
真的是 `[native code]`，假的不是。等于举手说「我在藏东西」）。

| IPC | 位置 | 干了什么 |
|---|---|---|
| `open-xhs-real-chrome-login` | `ipcMain.js` | puppeteer 起 Chrome，`ignoreDefaultArgs: ["--enable-automation"]` + `--disable-blink-features=AutomationControlled` + 注入 `navigator.webdriver = false` |
| `open-account-login-window` | `ipcMain.js` | Electron BrowserWindow + `setUserAgent` 伪装成 `Chrome/138`（Client Hints 改不掉，见 4.5） |

**两个都已经没有任何渲染层调用**，登录统一走 4.5 说的真实 Chrome。

2026-09-10 用户收到小红书的账号违规预警，原话是「疑似使用三方工具或脚本自动
浏览、查看或发布内容」「请勿以技术手段模拟真人行为」—— 那句话几乎是逐字在描述
上表第一行的代码。查证下来警告对应的是**改造之前**的行为（`chrome-xhs-profile`
目录最后写入是前一天），不是当天手动流程招来的，但这两条路径留着就是风险。

**永远不要把它们重新接回界面。** 要恢复自动化的话，也别从伪装开始。

### 已删除

`风控设置`页、`发布队列`页、常驻状态条、批量创作声明、
旧外壳的 Navbar/Sidebar/accountManager/permission store。

---

## 6. 构建、测试、发版

```bash
yarn install
yarn dev          # 开发模式
yarn build        # 打包，产物在 build/StarFlare-<version>-win-x64.exe
```

打包前**必须关掉正在运行的应用**，否则 `build/win-unpacked` 被占用，
报 `EPERM: unlink d3dcompiler_47.dll`。

### 测试

```bash
yarn test:publish-queue        # 串行队列：顺序、看门狗、间隔、事件
yarn test:publish-outcome      # 发布成败判定
yarn test:blbl-upload-input    # 哔哩哔哩上传输入框选择规则
yarn test:chrome-launch-probe  # 发射台启动判定（Chrome 到底有没有起来）
yarn test:episode-title        # 素材库标题真源与文件夹改名的边界
yarn test:open-login-window    # 登录走真实 Chrome，以及 wsId 的来源
yarn test:upstream-release     # 上游有没有动静的判断（比 tag 而非版本号大小）
yarn test:humanize-page-proxy  # 拟人化 Proxy 的私有字段回归
```

**`test:publish-article-args` 与 `test:puppeteer-cancel` 已从 `package.json` 摘掉**
（脚本文件仍留在 `scripts/`）。这两个测的是 CLI 发文章的参数解析和 puppeteer 任务
取消 —— 都属于已经不在主流程的自动化部分。它们在本次改造**之前**就是坏的，而且
`test:puppeteer-cancel` 不只是失败，是直接卡死跑不完（实测 180 秒不返回）。

摘掉是为了让「yarn test:* 全跑一遍」这件事重新变得可信：一个会挂死的测试留在
脚本列表里，下一个人跑全套会以为是自己弄坏的。要恢复自动化的话，先修这两个。

### 两条硬规矩（用户明确要求）

1. **每次改动后推送到 GitHub**，不要只在本地攒着
2. **打包前提升版本号**（如 0.12.3 → 0.12.4），不要用同一版本号重复出包

第 2 条是有代价换来的：此前连续多轮改动都打成同名安装包，用户反复装错版本、
拿旧包测新功能，浪费了大量时间排查「已经修好的问题为什么还在」。
标题栏显示的 `v0.12.x` 是他分辨装没装对的唯一凭据。

提交信息用中文「更新声明」风格，见 `CLAUDE.md`。

---

## 7. 已知问题与已决定不做的事

### 已知问题

- **IPv6 在这台机器上无默认路由**。失败很快（0–2ms），代价小，但确实是个错配。
- **打开发布页慢，慢在平台自己，不在 Chrome**。2026-09-10 实测：

  | 平台 | TCP 连接 | TLS 握手 | 首字节 |
  |---|---|---|---|
  | 哔哩哔哩 | 5ms | 0.31s | 0.46s |
  | 抖音 | 4ms | 0.48s | 0.62s |
  | 视频号 | 21ms | 0.74s | 0.83s |
  | 小红书 | 19ms | 1.66s | 1.93s |
  | 快手 | 5ms | 1.0–2.3s | 2.5s，偶尔 6.7s |

  对照 baidu.com 的 TLS 握手是 0.10s。快手、小红书握手要 1–2 秒是它们自己的边缘
  节点慢，不是本机网络（TCP 连接只要 5ms）。首字节之后还有几 MB JS。
  **Chrome 冷启动到窗口出现只要 0.30s，不是瓶颈。**
  所以发射台的对策是「提前开始」而不是「开得更快」——自动预热 + 并行拉起。

  推论：**别为了提速去合并 Chrome 实例**。把 4 个 `--user-data-dir` 改成一个
  user-data-dir + 4 个 `--profile-directory` 确实能省内存，但速度收益接近零
  （冷启动本来就只有 0.3s），而代价是迁移现有 profile 的登录态，迁错就是全部
  重新登录。已评估，不做。
- 每个平台一个独立 Chrome 实例，开 4 个平台就是 4 个浏览器，内存占用不低。
  这是账号隔离的必然代价。

### 已决定不做的（2026-09-10 用户明确拍板）

**下面这些不是待办，是已经否掉的。别再提案，也别「顺手补上」。**

- **封面自动裁剪**：原计划的 Canvas 三比例裁剪（按各平台比例裁好直接带上去）
  不做。封面继续在各平台页面手动上传。理由：不需要。
- **发布前预检**：必填项检查（视频号短标题、B站分区）不做。理由：不需要。
- **定时发布、数据回查**等上游功能：不验证、不恢复。理由：不需要。
- **登录态备份**：不做。理由：平台本来就会时不时把账号踢下线，反正要重新登录，
  备份的价值抵不上维护成本。

对应的代码**保留不删**（见 5.2）：`cover` 字段和 `PLATFORM_REQUIRED_FIELDS`
是 post.yaml 的数据结构，磁盘上每一份 post.yaml 都带着它们，砍字段要改
`normalizePost`，读旧文件容易出事。留着不占地方也不碍事。

### 风险提示（用户已知悉）

手动发布消除了「自动化被识别」这一整类特征，但以下三条不受影响：
同一 IP 多账号、同平台多账号的发布节奏、跨账号的重复内容。
这些取决于使用习惯，不是软件能解决的。

---

## 8. 与用户协作的注意事项

- 用户是 UI 设计师，对界面一致性和对比度敏感。深色主题的 token 在
  `src/renderer/styles/theme.scss`，Element 组件的白底覆盖在 `element-dark.scss`。
- 用户明确要求过：**先设计、先讨论，拿不准就问，不要直接写代码**。
- 交付前请自己验证。这个项目栽过好几次「改完没验证就交付，用户拿去用才发现是坏的」，
  代价很大。能写自动化测试的就写，写不了的就自己把应用跑起来点一遍。
