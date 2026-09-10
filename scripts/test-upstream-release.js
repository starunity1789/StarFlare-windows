"use strict";

/**
 * 上游发布动态的判断逻辑测试。
 *
 * 账号中心的「检测更新」只做一件事：查上游 MatrixMedia 有没有出新版，然后**报个信**。
 * 不下载、不安装 —— 上游是全自动发布流程，装回来会把这个项目变回它原来的样子。
 *
 * 最关键的一条：**比的是 tag 变没变，不是版本号大小**。闪星者的版本号早就和上游
 * 岔开了（这边 0.12.x，上游 0.11.3），拿大小比的话，上游真的发了 0.11.4 也会因为
 * 「比 0.12.7 小」被判成没更新 —— 恰好把最该提示的情况漏掉。
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { build } = require("esbuild");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "test/.cache");
fs.mkdirSync(outDir, { recursive: true });
const bundlePath = path.join(outDir, "upstreamRelease.cjs");

async function main() {
  await build({
    entryPoints: [path.join(root, "src/shared/upstreamRelease.js")],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: bundlePath,
  });

  const {
    normalizeUpstreamRelease,
    compareUpstream,
    trimReleaseBody,
  } = require(bundlePath);

  // ── 1. 正常解析 Gitee 的返回 ────────────────────────────
  {
    const r = normalizeUpstreamRelease({
      tag_name: "v0.11.3",
      name: "MatrixMedia 0.11.3",
      created_at: "2026-09-07T18:00:57+08:00",
      body: "修了几个问题",
    });
    assert.strictEqual(r.tag, "v0.11.3");
    assert.strictEqual(r.name, "MatrixMedia 0.11.3");
    assert.strictEqual(r.publishedAt, "2026-09-07T18:00:57+08:00");
    assert.strictEqual(r.body, "修了几个问题");
    console.log("  PASS  正常解析上游 Release");
  }

  // ── 2. 取不到就返回 null，不造一个空壳出来 ───────────────
  {
    for (const bad of [null, undefined, "", 42, [], {}, { tag_name: "  " }]) {
      assert.strictEqual(
        normalizeUpstreamRelease(bad),
        null,
        `${JSON.stringify(bad)} 应判为没取到`
      );
    }
    console.log("  PASS  结构不对时返回 null");
  }

  // ── 3. 没有 tag_name 时退回用 name 当身份 ────────────────
  {
    const r = normalizeUpstreamRelease({ name: "0.11.4" });
    assert.strictEqual(r.tag, "0.11.4");
    console.log("  PASS  缺 tag_name 时用 name 兜底");
  }

  // ── 4. 第一次查：记基线，不算「有更新」──────────────────
  {
    const r = normalizeUpstreamRelease({ tag_name: "v0.11.3" });
    assert.strictEqual(compareUpstream(r, ""), "first");
    assert.strictEqual(compareUpstream(r, undefined), "first");
    assert.strictEqual(compareUpstream(r, "   "), "first");
    console.log("  PASS  没有基线时判为 first");
  }

  // ── 5. 一样就是没动静 ───────────────────────────────────
  {
    const r = normalizeUpstreamRelease({ tag_name: "v0.11.3" });
    assert.strictEqual(compareUpstream(r, "v0.11.3"), "same");
    console.log("  PASS  tag 没变判为 same");
  }

  // ── 6. **核心**：上游版本号比闪星者小，但只要变了就要提示 ──
  // 这正是「拿版本号比大小」会漏掉的情况
  {
    const r = normalizeUpstreamRelease({ tag_name: "v0.11.4" });
    assert.strictEqual(
      compareUpstream(r, "v0.11.3"),
      "new",
      "上游 0.11.4 虽然比闪星者 0.12.7 小，但上游确实动了，必须提示"
    );
    console.log("  PASS  上游版本号比本地小但变了 → 仍然提示（关键用例）");
  }

  // ── 7. 上游回退版本号也算「动了」───────────────────────
  {
    const r = normalizeUpstreamRelease({ tag_name: "v0.11.2" });
    assert.strictEqual(
      compareUpstream(r, "v0.11.3"),
      "new",
      "上游撤版重发也是动静，同样该提示"
    );
    console.log("  PASS  上游回退版本号也判为 new");
  }

  // ── 8. 取不到时是 unknown，不能默默当成「无更新」──────────
  {
    assert.strictEqual(compareUpstream(null, "v0.11.3"), "unknown");
    assert.strictEqual(compareUpstream(undefined, ""), "unknown");
    console.log("  PASS  没取到时判为 unknown 而不是 same");
  }

  // ── 9. 发布说明过长要截断 ───────────────────────────────
  {
    const long = "长".repeat(5000);
    const out = trimReleaseBody(long);
    assert.ok(out.length < 5000, "过长的正文要截断");
    assert.ok(out.includes("更新说明过长"), "要说明被截断了");
    assert.strictEqual(trimReleaseBody("短的"), "短的", "不长就别动它");
    assert.strictEqual(trimReleaseBody(null), "");
    console.log("  PASS  发布说明过长时截断");
  }

  // ── 10. 上游正文原样保留，不做任何转义/渲染处理 ──────────
  // 它是别人写的内容，界面上必须当纯文本显示（模板里用 {{ }} 而非 v-html）
  {
    const evil = '<img src=x onerror="alert(1)">';
    assert.strictEqual(
      trimReleaseBody(evil),
      evil,
      "这里不负责转义，只负责原样传给模板；界面必须用纯文本插值渲染"
    );
    console.log("  PASS  正文原样返回，交给模板做纯文本渲染");
  }

  console.log("\n上游发布动态测试全部通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
