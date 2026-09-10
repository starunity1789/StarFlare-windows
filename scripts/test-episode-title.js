"use strict";

/**
 * 素材库一期标题的测试。
 *
 * 起因：列表那一列显示的是**从文件夹名反解出来的标题**，而文件夹名是在「新建一期」
 * 那一刻用继承来的标题定死的，之后在编辑器里改标题不会改文件夹名。于是：
 *
 *   - 工作区第一期：新建时 post.title 是空的 → 文件夹只有日期 → 恒显示「（未命名）」
 *   - 后面几期：新建 = 整份复制上一期 → 文件夹带着上期标题 → 恒显示上一期的名字
 *
 * 修法分两层：列表标题改读 post.yaml（唯一真源），保存时顺带把文件夹改名。
 * 改名有一堆边界（Windows 非法字符、40 字截断、同名冲突、只改大小写、目录被占用），
 * 这些都在真实临时目录里跑，不打桩文件系统 —— 打了桩就测不出 Windows 的脾气。
 */

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { build } = require("esbuild");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "test/.cache");
fs.mkdirSync(outDir, { recursive: true });
const bundlePath = path.join(outDir, "library.cjs");

const WS = "测试工作区";
const libraryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-episode-"));
const wsDir = path.join(libraryRoot, WS);

/** 素材库的设置走内置数据服务，测试里换成一个固定的临时根目录 */
const stubModules = new Map([
  [
    "@/utils/dataRequest",
    `module.exports = async function dataRequest(args) {
       if (args && args.item && args.item.action === "get") {
         return { data: { libraryRoot: ${JSON.stringify(libraryRoot)} } };
       }
       return { success: true };
     };`,
  ],
]);

/** 造一期：文件夹叫 folderName，post.yaml 里的标题是 title */
function makeEpisode(folderName, title, writePost) {
  const dir = path.join(wsDir, folderName);
  fs.mkdirSync(dir, { recursive: true });
  writePost(dir, { title, desc: "", tags: [] });
  return dir;
}

async function main() {
  await build({
    entryPoints: [path.join(root, "src/renderer/utils/library.js")],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: bundlePath,
    plugins: [
      {
        name: "library-test-stubs",
        setup(b) {
          b.onResolve({ filter: /.*/ }, (args) =>
            stubModules.has(args.path)
              ? { path: args.path, namespace: "stub" }
              : null
          );
          b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
            contents: stubModules.get(args.path),
            loader: "js",
          }));
        },
      },
    ],
  });

  const {
    listEpisodes,
    writePost,
    readPost,
    createEpisode,
    renameEpisodeToTitle,
  } = require(bundlePath);

  fs.mkdirSync(wsDir, { recursive: true });

  // ── 1. 列表标题读 post.yaml，不读文件夹名 ────────────────
  // 这就是这次要修的 bug 本身
  {
    makeEpisode("2026-09-08 上期标题", "本期新标题", writePost);
    const list = await listEpisodes(WS);
    const row = list.find((e) => e.name === "2026-09-08 上期标题");
    assert.strictEqual(
      row.title,
      "本期新标题",
      "标题要读 post.yaml，不能读文件夹名"
    );
    assert.strictEqual(
      row.folderTitle,
      "上期标题",
      "folderTitle 仍要保留，改名逻辑要拿它比对"
    );
    console.log("  PASS  列表标题读 post.yaml 而不是文件夹名");
  }

  // ── 2. 第一期没标题 → 空字符串，界面回落到「（未命名）」──
  {
    makeEpisode("2026-09-07", "", writePost);
    const list = await listEpisodes(WS);
    const row = list.find((e) => e.name === "2026-09-07");
    assert.strictEqual(row.title, "", "没填标题就是空，交给界面显示「（未命名）」");
    console.log("  PASS  没填标题时返回空字符串");
  }

  // ── 3. 没有 post.yaml 的目录不能崩 ──────────────────────
  {
    fs.mkdirSync(path.join(wsDir, "2026-09-06 只有文件夹"), { recursive: true });
    const list = await listEpisodes(WS);
    const row = list.find((e) => e.name === "2026-09-06 只有文件夹");
    assert.strictEqual(row.hasPost, false);
    assert.strictEqual(row.title, "", "没有 post.yaml 时不该去读它");
    console.log("  PASS  没有 post.yaml 的目录不崩");
  }

  // ── 4. 保存后文件夹跟着标题改名 ─────────────────────────
  {
    const dir = makeEpisode("2026-09-05 旧标题", "新标题", writePost);
    const r = renameEpisodeToTitle(dir, "新标题");
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.renamed, true);
    assert.strictEqual(path.basename(r.dir), "2026-09-05 新标题");
    assert.ok(fs.existsSync(r.dir), "改名后的目录要真的在");
    assert.strictEqual(
      readPost(r.dir).title,
      "新标题",
      "内容要跟着走，不能只改了个空壳"
    );
    console.log("  PASS  保存后文件夹跟着标题改名");
  }

  // ── 5. 标题带 Windows 非法字符：清洗后不再反复改名 ───────
  // 比的必须是文件夹名而不是标题，否则每次保存都白改一遍
  {
    const title = '新/标:题?<>|';
    const dir = makeEpisode("2026-09-04 起始", title, writePost);
    const first = renameEpisodeToTitle(dir, title);
    assert.strictEqual(path.basename(first.dir), "2026-09-04 新标题");
    const second = renameEpisodeToTitle(first.dir, title);
    assert.strictEqual(
      second.renamed,
      false,
      "清洗后本来就一样，不该再改一次"
    );
    console.log("  PASS  非法字符清洗后改名幂等");
  }

  // ── 6. 标题超 40 字：截断后同样幂等 ─────────────────────
  {
    const title = "长".repeat(60);
    const dir = makeEpisode("2026-09-03 起始", title, writePost);
    const first = renameEpisodeToTitle(dir, title);
    assert.strictEqual(
      path.basename(first.dir),
      "2026-09-03 " + "长".repeat(40),
      "标题要截到 40 字"
    );
    const second = renameEpisodeToTitle(first.dir, title);
    assert.strictEqual(second.renamed, false, "截断后不该再改一次");
    console.log("  PASS  超长标题截断后改名幂等");
  }

  // ── 7. 同一天同标题：加序号，绝不覆盖已有内容 ────────────
  {
    const keep = makeEpisode("2026-09-02 撞名", "撞名", writePost);
    fs.writeFileSync(path.join(keep, "别动我.txt"), "原有内容", "utf-8");
    const dir = makeEpisode("2026-09-02 另一期", "撞名", writePost);

    const r = renameEpisodeToTitle(dir, "撞名");
    assert.strictEqual(path.basename(r.dir), "2026-09-02 撞名 (2)");
    assert.strictEqual(
      fs.readFileSync(path.join(keep, "别动我.txt"), "utf-8"),
      "原有内容",
      "撞名时绝不能覆盖已有那一期"
    );
    console.log("  PASS  同日同标题加序号且不覆盖");
  }

  // ── 8. 只改大小写：Windows 不区分大小写，别误判成撞名 ────
  {
    const dir = makeEpisode("2026-09-01 abc", "ABC", writePost);
    const r = renameEpisodeToTitle(dir, "ABC");
    assert.strictEqual(
      path.basename(r.dir),
      "2026-09-01 ABC",
      "只改大小写不是撞名，不该变成 (2)"
    );
    console.log("  PASS  只改大小写不误判为撞名");
  }

  // ── 9. 文件夹名不带日期就不动它 ─────────────────────────
  // 用户手工建的、命名规则之外的目录，不该被悄悄改名
  {
    const dir = path.join(wsDir, "随手建的文件夹");
    fs.mkdirSync(dir, { recursive: true });
    writePost(dir, { title: "某个标题", desc: "", tags: [] });
    const r = renameEpisodeToTitle(dir, "某个标题");
    assert.strictEqual(r.renamed, false);
    assert.strictEqual(r.dir, dir, "不带日期的目录原样不动");
    assert.ok(fs.existsSync(dir));
    console.log("  PASS  文件夹名不带日期时不改名");
  }

  // ── 10. 标题清空 → 文件夹退回只剩日期 ───────────────────
  {
    const dir = makeEpisode("2026-08-31 待清空", "", writePost);
    const r = renameEpisodeToTitle(dir, "");
    assert.strictEqual(path.basename(r.dir), "2026-08-31");
    console.log("  PASS  标题清空后文件夹退回只剩日期");
  }

  // ── 11. 目标名被一个同名「文件」占着 → 绕开，不覆盖也不失败 ──
  {
    const dir = makeEpisode("2026-08-30 起始", "撞到文件", writePost);
    const blocker = path.join(wsDir, "2026-08-30 撞到文件");
    fs.writeFileSync(blocker, "我是文件不是目录");
    const r = renameEpisodeToTitle(dir, "撞到文件");
    assert.strictEqual(path.basename(r.dir), "2026-08-30 撞到文件 (2)");
    assert.strictEqual(
      fs.readFileSync(blocker, "utf-8"),
      "我是文件不是目录",
      "占位的文件不能被覆盖"
    );
    console.log("  PASS  目标名被文件占着时绕开");
  }

  // ── 12. 改名失败不抛异常，如实报告 ──────────────────────
  // 真实场景：编辑器开着的时候，用户在资源管理器里把这一期的文件夹删了或移走了。
  {
    const dir = makeEpisode("2026-08-29 会消失", "改不动", writePost);
    fs.rmSync(dir, { recursive: true, force: true });
    let r;
    assert.doesNotThrow(() => {
      r = renameEpisodeToTitle(dir, "改不动");
    }, "改名失败不该抛 —— 文案已经落盘了，不该再挡着用户");
    assert.strictEqual(r.ok, false, "要如实报告没改成");
    assert.strictEqual(r.renamed, false);
    assert.strictEqual(r.dir, dir, "失败时路径必须还是原来那个");
    assert.ok(r.message, "要带上原因，界面才有得说");
    console.log("  PASS  改名失败不抛异常且如实报告");
  }

  // ── 13. Windows：目录里有文件被占用时改名会失败，同样不能抛 ──
  // 这是这条兜底最常撞上的真实情形：视频正被播放器读着。
  // 只在 Windows 上成立 —— POSIX 允许改名带着打开的文件走。
  if (process.platform === "win32") {
    const dir = makeEpisode("2026-08-28 占用中", "占用中改名", writePost);
    const fd = fs.openSync(path.join(dir, "video.mp4"), "w");
    let r;
    try {
      assert.doesNotThrow(() => {
        r = renameEpisodeToTitle(dir, "占用中改名");
      }, "目录被占用时改名失败，不该抛");
      assert.strictEqual(r.ok, false, "被占用时要如实报告没改成");
      assert.strictEqual(r.dir, dir, "失败时路径必须还是原来那个");
      assert.strictEqual(
        readPost(dir).title,
        "占用中改名",
        "改名失败不影响 post.yaml 已保存的内容"
      );
    } finally {
      fs.closeSync(fd);
    }
    console.log("  PASS  目录被占用时改名失败但不抛（Windows）");
  }

  // ── 14. 新建一期继承上期标题，列表显示的就是这个真实状态 ──
  // 这不是 bug：新建 = 整份复制上一期。列表读 post.yaml 之后，显示的确实是
  // 「这一期此刻的标题」，编辑器里的差异化检查会提醒用户改。
  {
    // 换一个空工作区，免得被前面几条造的期数干扰
    const freshWs = "继承测试";
    const created = await createEpisode(freshWs);
    assert.strictEqual(created.ok, true);
    assert.strictEqual(created.post.title, "", "第一期没有上期可继承，标题为空");

    writePost(created.dir, { ...created.post, title: "第一期标题" });
    const second = await createEpisode(freshWs);
    assert.strictEqual(
      second.post.title,
      "第一期标题",
      "新建一期整份复制上一期，标题跟着继承"
    );

    const list = await listEpisodes(freshWs);
    const row = list.find((e) => e.dir === second.dir);
    assert.strictEqual(
      row.title,
      "第一期标题",
      "列表显示的是这一期此刻的真实标题"
    );
    console.log("  PASS  新建一期继承上期标题，列表如实反映");
  }

  console.log("\n素材库标题测试全部通过");
}

main()
  .then(() => {
    try {
      fs.rmSync(libraryRoot, { recursive: true, force: true });
    } catch (_) {}
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
