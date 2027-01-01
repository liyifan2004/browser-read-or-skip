#!/usr/bin/env node
/**
 * BR-2 视觉返修像素实测（真实 Chrome）：
 * 1) popup / HUD 指标条 .fill 的实际渲染宽度、计算背景色，以及 metrics 区域截图像素计数
 * 2) HUD 错误态 / 仅本地模式 .scale 区域截图里不得出现填充色像素
 * 3) 浅色 HUD 错误条文字颜色、有效背景色与 WCAG 对比度
 * 4) options 危险确认条取消按钮的焦点环计算样式
 * 5) HUD 模型标签 / NO_KEY / 错误态文案去重
 *
 *   node docs/review-2027-01-01/br2/verify-pixels.mjs
 */
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import zlib from "node:zlib";

function loadPlaywright() {
  for (const c of ["playwright", "/opt/homebrew/lib/node_modules/playwright", "/usr/local/lib/node_modules/playwright"]) {
    try {
      return createRequire(path.join(process.cwd(), "noop.js"))(c);
    } catch (e) {}
  }
  throw new Error("未找到 playwright");
}
const { chromium } = loadPlaywright();
const CHROME_APP = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const HUD_FILES = [
  "src/lib/namespace.js",
  "src/lib/constants.js",
  "src/lib/engines.js",
  "src/lib/storage.js",
  "src/lib/heuristics.js",
  "src/lib/extract.js",
  "src/content/hud.js"
];
const ARTICLE_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>像素实测文章</title>
<style>body{margin:0;font-family:sans-serif;background:#fff;color:#1f2328}article{max-width:760px;margin:0 auto;padding:32px 24px 160px;line-height:1.75;font-size:16px}p{margin:12px 0}</style></head>
<body><article><h1>浏览器扩展的 Service Worker 生命周期与状态持久化</h1>
<p>很多开发者第一次写 Manifest V3 扩展时，会下意识地把状态放在模块级变量里。这个习惯在网页 Service Worker 里已经不成立，在扩展的 Service Worker 里同样不成立。</p>
<h2>事件监听必须顶层同步注册</h2><p>浏览器扩展后台脚本被事件唤醒时，只有在顶层同步注册的监听器才来得及接收这次事件。</p>
<h2>周期性任务用 alarms，不要用 setInterval</h2><p>浏览器扩展的 Service Worker 不适合用 setInterval 保活。Chrome 从 120 版本起允许 chrome.alarms 设置最短 30 秒的周期。</p>
<h2>测试后台终止</h2><p>在 chrome://extensions 打开扩展的 Service Worker 开发者工具，切到 Application 面板手动点击 Stop，然后再触发一次功能。</p>
<p>最后，读取页面数据属于处理用户数据，即使只在本地处理也必须向用户披露，并给用户一个只发送标题与摘要的开关。</p></article></body></html>`;
const MODEL_RESULT = {
  kind: "page", verdict: "read", relevance: 94, novelty: 78, credibility: 88, timelessness: 62,
  value: "high", valueKey: "high", contentType: "tutorial", contentTypeKey: "tutorial",
  redundancy: 0.12, confidence: 0.82, lowConfidence: false, warning: null,
  source: "jev", model: "jev-latest", elapsedMs: 380, readingMinutes: 9,
  reason: "内容新且来源可信。", at: Date.now()
};

const server = http.createServer((req, res) => {
  if (req.url && req.url.startsWith("/article.html")) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(ARTICLE_HTML);
    return;
  }
  res.writeHead(404);
  res.end("not found");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ARTICLE_URL = `http://127.0.0.1:${server.address().port}/article.html`;
const browser = await chromium.launch({ executablePath: CHROME_APP, headless: true, args: ["--no-first-run", "--no-default-browser-check"] });

/* ---------- PNG 解码（只取 RGBA 像素） ---------- */
function decodePng(buf) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) throw new Error("仅支持 8-bit RGB/RGBA PNG");
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  let off = 0;
  let prev = Buffer.alloc(stride);
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const filter = raw[off++];
    const line = Buffer.from(raw.subarray(off, off + stride));
    off += stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? line[x - bpp] : 0;
      const up = prev[x];
      const upLeft = x >= bpp ? prev[x - bpp] : 0;
      if (filter === 1) line[x] = (line[x] + left) & 255;
      else if (filter === 2) line[x] = (line[x] + up) & 255;
      else if (filter === 3) line[x] = (line[x] + ((left + up) >> 1)) & 255;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        line[x] = (line[x] + pr) & 255;
      }
    }
    for (let x = 0; x < width; x++) {
      const src = x * bpp;
      const dst = (y * width + x) * 4;
      pixels[dst] = line[src];
      pixels[dst + 1] = line[src + 1];
      pixels[dst + 2] = line[src + 2];
      pixels[dst + 3] = bpp === 4 ? line[src + 3] : 255;
    }
    prev = line;
  }
  return { width, height, pixels };
}
function countColor(img, rgb, tolerance = 2) {
  let n = 0;
  const p = img.pixels;
  for (let i = 0; i < p.length; i += 4) {
    if (Math.abs(p[i] - rgb[0]) <= tolerance && Math.abs(p[i + 1] - rgb[1]) <= tolerance && Math.abs(p[i + 2] - rgb[2]) <= tolerance) n++;
  }
  return n;
}
async function cropCount(page, selector, rgb) {
  const box = await page.evaluate((sel) => {
    const root = document.getElementById("read-or-skip-host")?.shadowRoot || document;
    const el = root.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, Math.floor(r.left)), y: Math.max(0, Math.floor(r.top)), width: Math.ceil(r.width), height: Math.ceil(r.height) };
  }, selector);
  if (!box || box.width < 1 || box.height < 1) return { box, count: 0 };
  const buf = await page.screenshot({ clip: box });
  return { box, count: countColor(decodePng(buf), rgb), sizePx: box.width + "×" + box.height };
}

/* ---------- 颜色解析与对比度 ---------- */
function parseRgba(str) {
  const m = /rgba?\(([^)]+)\)/.exec(str || "");
  if (!m) return null;
  const p = m[1].split(/[,/\s]+/).filter(Boolean).map(Number);
  return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
}
function composite(top, bottom) {
  const a = top.a;
  return {
    r: Math.round(top.r * a + bottom.r * (1 - a)),
    g: Math.round(top.g * a + bottom.g * (1 - a)),
    b: Math.round(top.b * a + bottom.b * (1 - a)),
    a: 1
  };
}
function rgbHex(c) {
  return "#" + [c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
}
function relLum(c) {
  const f = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function contrast(a, b) {
  const x = relLum(a);
  const y = relLum(b);
  return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100;
}

/* ---------- 页面 mock ---------- */
async function newPage(viewport, config, scheme) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: scheme });
  const page = await context.newPage();
  const cfg = Object.assign(
    {
      store: { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder", siteBlocklist: [], hudAutoCollapseMs: 0 } },
      runtimeResult: { ok: true, result: MODEL_RESULT },
      hudState: {
        ok: true, mounted: true, expanded: true, skipped: null,
        page: { title: "标题", domain: "example.com", charCount: 1200 },
        result: MODEL_RESULT
      }
    },
    config || {}
  );
  await page.addInitScript((raw) => {
    const c = JSON.parse(raw);
    const store = JSON.parse(JSON.stringify(c.store));
    const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    const pick = (keys) => {
      if (keys == null) return clone(store);
      if (typeof keys === "string") return keys in store ? { [keys]: clone(store[keys]) } : {};
      const out = {};
      if (Array.isArray(keys)) {
        for (const k of keys) if (k in store) out[k] = clone(store[k]);
        return out;
      }
      for (const k of Object.keys(keys)) out[k] = k in store ? clone(store[k]) : keys[k];
      return out;
    };
    window.chrome = {
      storage: {
        local: {
          async get(keys) { return pick(keys); },
          async set(obj) { Object.assign(store, clone(obj)); },
          async remove(keys) { for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k]; },
          async clear() { for (const k of Object.keys(store)) delete store[k]; }
        },
        onChanged: { addListener: () => {}, removeListener: () => {} }
      },
      runtime: {
        getManifest: () => ({ version: "1.2.2" }),
        onMessage: { addListener: () => {}, removeListener: () => {} },
        sendMessage: (msg) => {
          if (msg && msg.type === "RS_EVALUATE") return Promise.resolve(clone(c.runtimeResult));
          return Promise.resolve(undefined);
        },
        getURL: (p) => p,
        openOptionsPage: () => {}
      },
      tabs: {
        query: async () => [{ id: 1, active: true, url: "https://example.com/article" }],
        sendMessage: async () => clone(c.hudState),
        reload: async () => {}
      },
      scripting: { executeScript: async () => [] },
      permissions: { contains: async () => false, request: async () => false, remove: async () => true, onAdded: { addListener: () => {} }, onRemoved: { addListener: () => {} } },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
      commands: { onCommand: { addListener: () => {} }, getAll: async () => [{ name: "toggle-panel", shortcut: "Alt+Shift+R" }] }
    };
  }, JSON.stringify(cfg));
  return { context, page };
}

async function openHud(scheme, width, config, waitFn) {
  const { context, page } = await newPage({ width, height: 800 }, config, scheme);
  await page.goto(ARTICLE_URL, { waitUntil: "load" });
  for (const rel of HUD_FILES) await page.addScriptTag({ path: path.join(ROOT, rel) });
  await page.waitForFunction(() => !!document.getElementById("read-or-skip-host"));
  await page.waitForFunction(waitFn, null, { timeout: 5000 });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host")?.shadowRoot;
    const card = root?.querySelector(".card");
    const pill = root?.querySelector(".pill");
    if (card && card.style.display !== "block" && pill) pill.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await page.waitForTimeout(400);
  return { context, page };
}

const out = {
  sourceCommit: (() => {
    try {
      return execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8" }).trim();
    } catch (e) {
      return "";
    }
  })(),
  startedAt: new Date().toISOString(),
  checks: {}
};

/* ---------- 1) popup 指标条填充实测 ---------- */
out.checks.popup_fills = {};
for (const scheme of ["dark", "light"]) {
  const { context, page } = await newPage({ width: 372, height: 600 }, {}, scheme);
  await page.goto("file://" + path.join(ROOT, "src/popup/popup.html"), { waitUntil: "load" });
  await page.waitForFunction(() => document.getElementById("loading")?.hidden === true);
  await page.waitForTimeout(600);
  const dom = await page.evaluate(() => ({
    fills: [...document.querySelectorAll("#metrics .fill")].map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const track = el.parentElement.getBoundingClientRect();
      return {
        label: el.closest(".metric")?.querySelector(".mlabel")?.textContent,
        widthPx: Math.round(r.width * 100) / 100,
        heightPx: Math.round(r.height * 100) / 100,
        trackWidthPx: Math.round(track.width * 100) / 100,
        display: cs.display,
        background: cs.backgroundColor
      };
    })
  }));
  const accent = scheme === "dark" ? [59, 130, 246] : [37, 99, 235];
  const crop = await cropCount(page, "#metrics", accent);
  out.checks.popup_fills[scheme] = {
    fills: dom.fills,
    metrics_region_accent_pixels: crop.count,
    metrics_region_size: crop.sizePx,
    accentRgb: accent
  };
  await context.close();
}

/* ---------- 2) HUD 指标条填充 + 错误/仅本地 scale 填充 ---------- */
const readWait = () => {
  const root = document.getElementById("read-or-skip-host")?.shadowRoot;
  return root && root.querySelector(".plabel")?.textContent === "值得读";
};
out.checks.hud_fills = {};
for (const scheme of ["dark", "light"]) {
  for (const width of [1200, 640]) {
    const { context, page } = await openHud(scheme, width, {}, readWait);
    const dom = await page.evaluate(() => {
      const root = document.getElementById("read-or-skip-host").shadowRoot;
      return [...root.querySelectorAll(".metrics .fill")].map((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          label: el.closest(".metric")?.querySelector(".mlabel")?.textContent,
          widthPx: Math.round(r.width * 100) / 100,
          heightPx: Math.round(r.height * 100) / 100,
          display: cs.display,
          background: cs.backgroundColor
        };
      });
    });
    const accent = scheme === "dark" ? [59, 130, 246] : [37, 99, 235];
    const crop = await cropCount(page, ".metrics", accent);
    out.checks.hud_fills[`${scheme}_${width}`] = {
      fills: dom,
      metrics_region_accent_pixels: crop.count,
      metrics_region_size: crop.sizePx
    };
    await context.close();
  }
}

out.checks.hud_scale_fill = {};
for (const scheme of ["dark", "light"]) {
  for (const st of ["error", "local"]) {
    const config =
      st === "error"
        ? { runtimeResult: { ok: false, error: { code: "TIMEOUT", message: "请求超时（1200ms）。" } } }
        : { store: { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder", siteBlocklist: [], hudAutoCollapseMs: 0, privacyMode: "none" } } };
    const waitFn =
      st === "error"
        ? () => {
            const root = document.getElementById("read-or-skip-host")?.shadowRoot;
            return root && root.querySelector(".warn.err");
          }
        : () => {
            const root = document.getElementById("read-or-skip-host")?.shadowRoot;
            return root && root.querySelector(".card.heuristic");
          };
    const { context, page } = await openHud(scheme, 1200, config, waitFn);
    const sf = await page.evaluate(() => {
      const root = document.getElementById("read-or-skip-host").shadowRoot;
      const el = root.querySelector(".scalefill");
      const r = el.getBoundingClientRect();
      const card = root.querySelector(".card");
      return {
        styleWidth: el.style.width,
        renderedWidthPx: Math.round(r.width * 100) / 100,
        heightPx: Math.round(r.height * 100) / 100,
        background: getComputedStyle(el).backgroundColor,
        trackBackground: getComputedStyle(el.parentElement).backgroundColor,
        srcTag: root.querySelector(".src")?.textContent,
        statusText: root.querySelector(".evalstatus")?.textContent || "",
        cardHeightPx: Math.round(card.getBoundingClientRect().height * 100) / 100
      };
    });
    // 填充色：深 #5E6675 / 浅 #6B7280（heuristic 的 scalefill 颜色）
    const fillRgb = scheme === "dark" ? [94, 102, 117] : [107, 114, 128];
    const crop = await cropCount(page, ".scale", fillRgb);
    out.checks.hud_scale_fill[`${scheme}_${st}`] = {
      ...sf,
      scale_region_fill_color_pixels: crop.count,
      scale_region_size: crop.sizePx,
      expected_fill_color_rgb: fillRgb
    };
    await context.close();
  }
}

/* ---------- 3) 浅色 HUD 错误条文字对比度 ---------- */
{
  const { context, page } = await openHud(
    "light",
    1200,
    { runtimeResult: { ok: false, error: { code: "TIMEOUT", message: "请求超时（1200ms）。" } } },
    () => {
      const root = document.getElementById("read-or-skip-host")?.shadowRoot;
      return root && root.querySelector(".warn.err");
    }
  );
  const styles = await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    const err = root.querySelector(".warn.err");
    const card = root.querySelector(".card");
    const span = err.querySelector("span");
    return {
      textColor: getComputedStyle(span).color,
      errorBackground: getComputedStyle(err).backgroundColor,
      cardBackground: getComputedStyle(card).backgroundColor,
      pageBackground: "rgb(255, 255, 255)",
      fontSize: getComputedStyle(span).fontSize
    };
  });
  const text = parseRgba(styles.textColor);
  const errBg = parseRgba(styles.errorBackground);
  const cardBg = parseRgba(styles.cardBackground);
  const pageBg = parseRgba(styles.pageBackground);
  const cardOverPage = composite(cardBg, pageBg);
  const effBg = composite(errBg, cardOverPage);
  const ratio = contrast(text, effBg);
  out.checks.light_error_contrast = {
    textColorCss: styles.textColor,
    textColorHex: rgbHex(text),
    errorBackgroundCss: styles.errorBackground,
    cardBackgroundCss: styles.cardBackground,
    effectiveBackgroundHex: rgbHex(effBg),
    fontSize: styles.fontSize,
    contrastRatio: ratio
  };
  await context.close();
}

/* ---------- 4) options 危险确认条焦点环 + HUD 文案 ---------- */
{
  const { context, page } = await newPage({ width: 960, height: 900 }, { store: { "rs.settings": { apiKey: "demo_key_placeholder", consentVersion: 1 } } }, "light");
  await page.goto("file://" + path.join(ROOT, "src/options/options.html"), { waitUntil: "load" });
  await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
  await page.locator("#resetSettings").click();
  await page.waitForTimeout(120);
  out.checks.options_confirm_focus = await page.evaluate(() => {
    const el = document.activeElement;
    const cs = getComputedStyle(el);
    return {
      activeElementId: el && el.id,
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
      outlineColor: cs.outlineColor,
      outlineOffset: cs.outlineOffset
    };
  });
  await context.close();
}
{
  const { context, page } = await openHud("dark", 1200, {}, readWait);
  out.checks.hud_model_tag = await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    return { srcTag: root.querySelector(".src")?.textContent };
  });
  await context.close();
}
{
  const { context, page } = await openHud(
    "dark",
    1200,
    { runtimeResult: { ok: false, error: { code: "NO_KEY", message: "尚未配置 TypeSafe API Key。" } } },
    () => {
      const root = document.getElementById("read-or-skip-host")?.shadowRoot;
      return root && root.querySelector(".card.guide");
    }
  );
  out.checks.hud_nokey_copy = await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    const card = root.querySelector(".card.guide");
    const title = card.querySelector(".guide-title")?.textContent || "";
    const body = card.querySelector(".reason")?.textContent || "";
    return { title, body, titleOccurrences: card.textContent.split(title).length - 1 };
  });
  await context.close();
}
{
  const { context, page } = await openHud(
    "dark",
    1200,
    { runtimeResult: { ok: false, error: { code: "TIMEOUT", message: "请求超时（1200ms）。" } } },
    () => {
      const root = document.getElementById("read-or-skip-host")?.shadowRoot;
      return root && root.querySelector(".warn.err");
    }
  );
  out.checks.hud_error_label = await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    return {
      srcTag: root.querySelector(".src")?.textContent,
      statusText: root.querySelector(".evalstatus")?.textContent,
      errorBoxText: root.querySelector(".warn.err")?.textContent
    };
  });
  await context.close();
}

out.finishedAt = new Date().toISOString();
fs.writeFileSync(path.join(HERE, "pixel-checks.json"), JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out.checks, null, 2));
await browser.close();
server.close();
