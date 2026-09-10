<p align="center">
  <img src="./lib/icons/icon.png" alt="闪星者 StarFlare" width="128" />
</p>

<h1 align="center">闪星者 StarFlare</h1>

> 把**一期视频 + 一套文案**发到五个中文平台。
> 不模拟点击，不伪装浏览器，不替你按下发布键。

<p align="center">
  <strong>抖音</strong> · <strong>快手</strong> · <strong>哔哩哔哩</strong> ·
  <strong>微信视频号</strong> · <strong>小红书</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0-blue" alt="GPL-2.0" /></a>
  <img src="https://img.shields.io/badge/platform-Windows-lightgrey" alt="Windows" />
  <img src="https://img.shields.io/badge/%E6%B5%81%E7%A8%8B-%E6%89%8B%E5%8A%A8%E5%8F%91%E5%B8%83-brightgreen" alt="手动发布" />
</p>

---

## 这是什么

一个 Windows 桌面工具（Electron + Vue 2）。它只做两件事：

1. **把浏览器开到正确的账号身份上** —— 每个「工作区 × 平台」一个独立的真实 Chrome
   profile，登录态互不串号
2. **把这一期的标题 / 短标题 / 标签 / 简介摊在手边** —— 随手复制，不用来回翻文档

上传视频、填表、点发布，**由你自己在浏览器里完成**。

## 这不是什么

**不是自动化发布工具。** 它不会替你操作平台页面。

本项目 fork 自 [MatrixMedia](https://github.com/hanliang97/MatrixMedia)，
上游是一套完整的 puppeteer 自动化方案：自动填表、自动上传、自动点发布。
**这条路我们走过，然后主动放弃了。**

## 为什么放弃自动化

不是没做出来，是做出来之后维护不住，而且不安全。

**维护成本**：平台页面随时改版。哔哩哔哩的上传框、创作声明、上传完成状态，
每一样都栽过。页面状态还会误判 —— 投稿明明成功了，因为页面不跳转被判成「发布异常」，
再叠加熔断，一次误判掐停整批。时序也会打架：你以为卡死了手动去点投稿，
正好把脚本操作到一半的表单换掉。**每个平台改版一次就要重修一次，这个成本转嫁不掉。**

**安全成本**：这才是关键。自动化要工作，就得对抗平台的检测；对抗检测，
就要伪装 —— 伪装 `navigator.webdriver`、屏蔽自动化特征、伪造 User-Agent。

**而伪装比裸自动化更容易被抓。** 正常 Chrome 的 `navigator.webdriver` 本来就是
`false`；你用 `Object.defineProperty` 造一个假的出来，对方一测这个 getter 的
`toString()` 就露馅 —— 真的是 `[native code]`，假的不是。等于举手说「我在藏东西」。

放弃自动化之后，**没有什么需要伪装了**：启动的是一个干净的真实 Chrome，
只传三个再普通不过的参数，不注入任何脚本，不连调试端口。因为它本来就不是机器人 ——
真正在操作的是你。

## 安全边界（说清楚，不吹）

手动流程**消除的**是「自动化被识别」这一整类特征：

- ✅ 没有脚本操作页面，没有可被检测的自动化痕迹
- ✅ 没有伪装 UA、没有指纹欺骗，浏览器如实报告自己是什么
- ✅ 每个「工作区 × 平台」独立 Chrome profile，登录态与缓存完全隔离，不会串号
- ✅ 全程本地运行，不上传任何数据，不做任何遥测

但下面这三条**不受影响**，它们取决于使用习惯，任何软件都解决不了：

- ⚠️ 同一个 IP 下登录多个账号
- ⚠️ 同一平台多账号的发布节奏过于规律
- ⚠️ 跨账号发布高度重复的内容

**用得安不安全，最终取决于你怎么用。** 这个工具能保证的是：
它自己不会成为你被标记的原因。

## 支持的平台

抖音 · 快手 · 哔哩哔哩 · 微信视频号 · 小红书

## 使用流程

1. **账号中心** → 新建工作区（最多 4 个）→ 添加账号 → 点「打开浏览器登录」，
   在弹出的 Chrome 里扫码
2. **发布台 → 素材库** → 新建一期（自动继承上一期全部字段）→ 编辑文案 → 选视频
3. 点「发布」→ 确认文案 → 勾选这期要发的平台
4. **发射台**：对话框弹出时就已经在后台把各平台发布页拉起来了。
   文案在左栏，框选 Ctrl+C 或点「复制」；在弹出的 Chrome 里手动上传发布
5. 每个平台发完点「已发布」，全部完成后点「完成并记录」

> 平台后台页本身要几秒才出得来（实测首字节 0.5–2.5 秒，之后还有几 MB JS）。
> 发射台会在你读文案的时候先把它们加载好。**发完先别关浏览器窗口** ——
> 留着的话再打开是秒开。

## 一期内容长什么样

素材按目录组织，`post.yaml` 是文案的唯一真源，可以直接用编辑器改：

```
<素材根目录>/<工作区名>/2026-09-10 标题/
  ├── video.mp4
  ├── cover.jpg
  └── post.yaml
```

`post.yaml` 采用「公共层 + 平台覆写」：平台段里只写与公共层不同的字段，
没写的自动继承。改一处标题，没覆写的平台全跟着变。

## 构建

需要 Node 20。

```bash
yarn install
yarn dev      # 开发模式
yarn build    # 打包，产物在 build/StarFlare-<版本>-win-x64.exe
```

打包前先关掉正在运行的应用，否则 `build/win-unpacked` 被占用会报 EPERM。

跑测试：

```bash
yarn test:episode-title        # 素材库标题与文件夹改名
yarn test:chrome-launch-probe  # 浏览器启动判定
yarn test:open-login-window    # 登录走真实 Chrome
yarn test:publish-outcome      # 发布成败判定
# 完整列表见 package.json
```

## 给接手的人

仓库根目录的 **[HANDOFF.md](./HANDOFF.md)** 写明了当前形态、代码地图、踩过的坑、
已经否决的方案和理由。**动手之前先读它** —— 不读容易把已废弃的自动化流程当成主线。

## 贡献者

<table>
  <tr>
    <td align="center" width="160">
      <a href="https://github.com/hanliang97">
        <img src="https://github.com/hanliang97.png?size=100" width="80" style="border-radius:50%" alt="hanliang97" /><br />
        <sub><b>@hanliang97</b></sub>
      </a><br />
      <sub>上游 MatrixMedia 原作者</sub>
    </td>
    <td align="center" width="160">
      <a href="https://github.com/starunity1789-bot">
        <img src="https://github.com/starunity1789-bot.png?size=100" width="80" style="border-radius:50%" alt="starunity1789-bot" /><br />
        <sub><b>@starunity1789-bot</b></sub>
      </a><br />
      <sub>闪星者改造与维护</sub>
    </td>
    <td align="center" width="160">
      <a href="https://claude.com/claude-code">
        <img src="https://github.com/anthropics.png?size=100" width="80" style="border-radius:50%" alt="Claude" /><br />
        <sub><b>Claude</b></sub>
      </a><br />
      <sub>结对编程</sub>
    </td>
  </tr>
</table>

## 来源与许可

本项目基于 [MatrixMedia](https://github.com/hanliang97/MatrixMedia)
（作者 [@hanliang97](https://github.com/hanliang97)）改造，遵循
[GPL-2.0-only](./LICENSE) 授权。上游的自动化发布代码仍保留在仓库中，
但**不在主流程**，界面不会调用它们。

改造部分由人类维护者做需求决策与评审，部分实现借助 AI 编程工具完成。
所有产出同样遵循 GPL-2.0-only，不因 AI 参与而改变许可。

## 使用声明

1. 本项目仅用于合法合规的学习与效率提升场景，请严格遵守各平台服务协议与当地法律法规。
2. 请勿用于批量作弊、恶意营销、侵权搬运、刷量等违规用途，由此产生的风险与责任由使用者自行承担。
3. 涉及账号、Cookie、本地素材等敏感数据时，请妥善保管并自行评估安全风险。
4. 部分平台的规则随时可能变化，请以平台当前页面为准。
