"use strict";

/**
 * 哔哩哔哩投稿页文件输入框的选择规则。
 *
 * 实测（CDP 直连正在运行的页面读到的真实 DOM）页面上有三个 input[type=file]：
 *
 *   #0  name=""          accept=".mp4,..."  隐藏   ← 残留输入框，塞文件毫无反应
 *   #1  name="buploader" accept=".mp4,..."  可见   ← 真正接管上传的
 *   #2  name="buploader" accept=".txt"      可见   ← 字幕
 *
 * 旧实现只按 accept 匹配并取第一个，于是稳定命中 #0：视频从未上传，页面停在
 * 空白上传区，后续所有步骤（标题、创作声明、分区）全部扑空，且没有任何报错。
 */

const assert = require("assert");
const path = require("path");
const { build } = require("esbuild");
const fs = require("fs");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "test/.cache");
fs.mkdirSync(outDir, { recursive: true });
const bundlePath = path.join(outDir, "blbl.cjs");

const stubModules = new Map([
  ["path", "module.exports = require('node:path');"],
  ["./closeWindow.js", "module.exports = function () {};"],
  [
    "./publishOutcome.js",
    "exports.readPageUrl = () => ''; exports.replyPublishOutcome = async () => {};",
  ],
  ["../forensics.js", "exports.captureFailureScene = async () => '';"],
]);

async function main() {
  await build({
    entryPoints: [path.join(root, "src/main/services/upLoad/blbl.js")],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: bundlePath,
    plugins: [
      {
        name: "blbl-stubs",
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

  const { pickBlblUploadInput } = require(bundlePath);
  const VIDEO = ".mp4,.flv,.avi,.wmv,.mov,.webm,.mpeg4,.ts,.mpg,.rm";

  // 1. 线上实测的真实布局：必须选中可见的 buploader，而不是排在前面的隐藏残留框
  {
    const got = pickBlblUploadInput([
      { index: 0, name: "", accept: VIDEO, visible: false },
      { index: 1, name: "buploader", accept: VIDEO, visible: true },
      { index: 2, name: "buploader", accept: ".txt", visible: true },
    ]);
    assert.strictEqual(got, 1, "应选中可见的 buploader，而非隐藏的残留输入框");
    console.log("  PASS  跳过隐藏残留框，命中可见的 buploader");
  }

  // 2. 绝不能选中字幕框（视频塞进去页面毫无反应，是上游的老毛病）
  {
    const got = pickBlblUploadInput([
      { index: 0, name: "buploader", accept: ".txt", visible: true },
      { index: 1, name: "buploader", accept: VIDEO, visible: true },
    ]);
    assert.strictEqual(got, 1, "只收 .txt 的是字幕框，不能当视频框");
    console.log("  PASS  排除字幕输入框");
  }

  // 3. 都不可见时仍要挑 buploader，而不是名字为空的
  {
    const got = pickBlblUploadInput([
      { index: 0, name: "", accept: VIDEO, visible: false },
      { index: 1, name: "buploader", accept: VIDEO, visible: false },
    ]);
    assert.strictEqual(got, 1, "同为隐藏时优先 buploader");
    console.log("  PASS  同为隐藏时优先 buploader");
  }

  // 4. 页面结构再变、一个视频框都没有时返回 -1，交给兜底逻辑
  {
    const got = pickBlblUploadInput([
      { index: 0, name: "buploader", accept: ".txt", visible: true },
    ]);
    assert.strictEqual(got, -1, "没有视频输入框时应返回 -1");
    console.log("  PASS  无视频输入框时返回 -1 交给兜底");
  }

  console.log("\n哔哩哔哩上传输入框选择测试全部通过");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
