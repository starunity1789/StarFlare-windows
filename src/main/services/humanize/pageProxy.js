"use strict";

/**
 * 拟人化输入。
 *
 * 平台的风控看的不是「点击事件是不是真的」—— puppeteer 通过 CDP 派发的点击
 * isTrusted 就是 true，页面里分辨不出来。真正能被拿来判断的是行为特征：
 * 输入是不是一瞬间灌完的、点击前指针有没有移动过、每步之间的间隔是不是过于规整。
 *
 * 这里把发布器拿到的 page 换成一个代理：type / click / keyboard.type 走拟人化实现，
 * 其余方法原样透传。发布器本身一行不用改，因此上游的选择器修复仍可直接 cherry-pick。
 *
 * ── 覆盖范围的实话 ──
 * 发布器内部有大量 page.evaluate() 直接操作 DOM（例如抖音选自主声明那段），
 * 那些绕过了本代理。所以覆盖的是「填标题、填正文、填标签」这类主要输入动作，
 * 而这恰好是最该拟人化的部分。要做到全覆盖就得改 9 个发布器，不划算。
 */

/** 三档速度对应的单字符间隔区间（毫秒） */
const SPEED_PROFILES = {
  fast: [28, 70],
  normal: [55, 130],
  slow: [90, 220],
};

/** 想事情时偶尔会停顿一下，标点后面尤其明显 */
const THINK_PAUSE_CHANCE = 0.06;
const THINK_PAUSE_RANGE = [180, 520];
const PUNCT = /[，。！？、；：,.!?;:]/;

function rand(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * 逐字符输入，间隔随机；遇到标点和偶发的「思考停顿」会多停一会儿。
 */
async function humanType(page, text, speed) {
  const [lo, hi] = SPEED_PROFILES[speed] || SPEED_PROFILES.normal;
  const str = String(text == null ? "" : text);
  for (const ch of str) {
    await page.keyboard.type(ch, { delay: 0 });
    let wait = rand(lo, hi);
    if (PUNCT.test(ch)) wait += rand(60, 180);
    if (Math.random() < THINK_PAUSE_CHANCE) {
      wait += rand(THINK_PAUSE_RANGE[0], THINK_PAUSE_RANGE[1]);
    }
    await sleep(wait);
  }
}

/**
 * 把指针分几步移到目标附近再点，而不是瞬移到坐标点。
 * 落点在元素中心附近做少量抖动，避免每次都精确命中正中心。
 */
async function humanClick(page, target, options = {}) {
  let box = null;
  try {
    const handle =
      typeof target === "string" ? await page.$(target) : target;
    if (handle && handle.boundingBox) box = await handle.boundingBox();
  } catch (_) {
    box = null;
  }

  if (box && box.width > 0 && box.height > 0) {
    // 落点：中心附近抖动，但留出边距不要蹭到边界
    const jitterX = (Math.random() - 0.5) * Math.min(box.width * 0.4, 24);
    const jitterY = (Math.random() - 0.5) * Math.min(box.height * 0.4, 12);
    const x = box.x + box.width / 2 + jitterX;
    const y = box.y + box.height / 2 + jitterY;
    try {
      await page.mouse.move(x, y, { steps: rand(6, 14) });
      await sleep(rand(40, 160));
      await page.mouse.click(x, y, {
        delay: rand(45, 120),
        clickCount: options.clickCount || 1,
      });
      return true;
    } catch (_) {
      /* 落回原生点击 */
    }
  }
  return false;
}

/**
 * 用拟人化行为包一层 page。
 *
 * @param {import("puppeteer-core").Page} page
 * @param {object} [options]
 * @param {boolean} [options.enabled=true] 关掉则原样返回，不产生任何开销
 * @param {"fast"|"normal"|"slow"} [options.speed="normal"]
 * @param {boolean} [options.mouseTrail=true] 点击前是否走鼠标轨迹
 * @returns {import("puppeteer-core").Page}
 */
export function humanizePage(page, options = {}) {
  const { enabled = true, speed = "normal", mouseTrail = true } = options;
  if (!page || !enabled) return page;

  const nativeType = page.type ? page.type.bind(page) : null;
  const nativeClick = page.click ? page.click.bind(page) : null;
  const nativeKeyboardType = page.keyboard
    ? page.keyboard.type.bind(page.keyboard)
    : null;

  // keyboard 也要包一层：发布器里有直接用 page.keyboard.type 写正文的
  const keyboardProxy = page.keyboard
    ? new Proxy(page.keyboard, {
        get(target, prop) {
          if (prop === "type") {
            return async (text, opts = {}) => {
              // 调用方自己指定了 delay 就尊重它，只在没指定时接管
              if (opts && typeof opts.delay === "number" && opts.delay > 0) {
                return nativeKeyboardType(text, opts);
              }
              return humanType(page, text, speed);
            };
          }
          // receiver 必须传 target 而不是代理本身。
          // puppeteer 的 Page / Mouse / Keyboard 大量使用 #private 字段，
          // 若把代理当作 this 去执行原型上的 getter，就会抛
          // 「Cannot read private member from an object whose class did not declare it」。
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      })
    : page.keyboard;

  return new Proxy(page, {
    get(target, prop) {
      if (prop === "keyboard") return keyboardProxy;

      if (prop === "type" && nativeType) {
        return async (selector, text, opts = {}) => {
          try {
            const el = await target.$(selector);
            if (!el) return nativeType(selector, text, opts);
            if (mouseTrail) {
              const moved = await humanClick(target, el);
              if (!moved) await el.click();
            } else {
              await el.click();
            }
            await sleep(rand(60, 180));
            await humanType(target, text, speed);
          } catch (e) {
            // 任何一步出问题都退回原生实现，绝不因为拟人化导致发布失败
            return nativeType(selector, text, opts);
          }
        };
      }

      if (prop === "click" && nativeClick && mouseTrail) {
        return async (selector, opts = {}) => {
          try {
            const ok = await humanClick(target, selector, opts);
            if (ok) return;
          } catch (_) {}
          return nativeClick(selector, opts);
        };
      }

      // 同上：一律以真实对象为 this，避免击穿 puppeteer 的私有字段
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export { humanType, humanClick };
