/*
 * 拟人化 page 代理的回归测试。
 *
 * 背景：代理的 get 陷阱里如果把 receiver（也就是代理本身）传给 Reflect.get，
 * puppeteer 原型上的 getter 就会以代理为 this 执行，而 Page / Mouse / Keyboard
 * 都大量使用 #private 字段，于是抛出
 *   Cannot read private member from an object whose class did not declare it
 *
 * 这个坑在抖音、快手上不会暴露（它们的发布器没走到 page.mouse），
 * 只有小红书那种先算 boundingBox 再用 page.mouse 点击的流程才会炸。
 * 所以必须有测试守着。
 *
 * 运行：node scripts/test-humanize-page-proxy.js
 */

const path = require("path");
const { pathToFileURL } = require("url");

const MODULE_URL = pathToFileURL(
  path.resolve(__dirname, "../src/main/services/humanize/pageProxy.js")
).href;

/** 复刻 puppeteer 的结构：私有字段 + 暴露它的 getter */
class FakeMouse {
  #state = { x: 0, y: 0 };
  async move(x, y) {
    this.#state = { x, y };
    return "moved";
  }
  async click(x, y) {
    return `clicked@${x},${y}`;
  }
}

class FakeKeyboard {
  #typed = "";
  async type(text) {
    this.#typed += text;
    return this.#typed;
  }
  async press(key) {
    return `pressed:${key}`;
  }
}

class FakePage {
  #mouse = new FakeMouse();
  #keyboard = new FakeKeyboard();
  #url = "https://creator.xiaohongshu.com/publish";
  get mouse() {
    return this.#mouse;
  }
  get keyboard() {
    return this.#keyboard;
  }
  url() {
    return this.#url;
  }
  async $() {
    return null;
  }
}

async function main() {
  const { humanizePage } = await import(MODULE_URL);

  const page = new FakePage();
  const proxied = humanizePage(page, { speed: "fast" });

  const failures = [];
  const check = async (label, fn) => {
    try {
      await fn();
      console.log("  ✓", label);
    } catch (e) {
      failures.push(`${label}：${e.message}`);
      console.log("  ✗", label, "→", e.message);
    }
  };

  console.log("拟人化代理不得击穿 puppeteer 的私有字段：");
  await check("page.url() 普通方法", () => proxied.url());
  await check("page.mouse 私有字段 getter", () => {
    if (!proxied.mouse) throw new Error("mouse 为空");
  });
  await check("page.mouse.move()", () => proxied.mouse.move(10, 20));
  await check("page.mouse.click()", () => proxied.mouse.click(10, 20));
  await check("page.keyboard.press() 透传", () => proxied.keyboard.press("Enter"));
  await check("page.keyboard.type() 接管后仍可用", () =>
    proxied.keyboard.type("测试")
  );

  console.log("\n关闭开关时应原样返回，不产生任何包装：");
  await check("humanizePage(page, { enabled: false }) === page", () => {
    if (humanizePage(page, { enabled: false }) !== page) {
      throw new Error("未返回原对象");
    }
  });

  if (failures.length) {
    console.error(`\n失败 ${failures.length} 项：`);
    failures.forEach((f) => console.error("  -", f));
    process.exit(1);
  }
  console.log("\n全部通过");
}

main().catch((e) => {
  console.error("测试运行失败:", e);
  process.exit(1);
});
