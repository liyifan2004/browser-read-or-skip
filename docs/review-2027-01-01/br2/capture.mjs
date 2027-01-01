#!/usr/bin/env node
/**
 * BR-2 体验波次 2 真实浏览器截图取证。
 *
 *   node docs/review-2027-01-01/br2/capture.mjs
 *
 * - 用本机 Google Chrome（Playwright headless）真实渲染扩展页面 HTML/CSS/JS；
 * - chrome.* 由本地模拟层注入，状态由 store / hudState / runtimeResponse 显式给出；
 * - 不访问外网、不调用真实 API、不使用真实 API Key；
 * - HUD 通过本地 HTTP 夹具文章按 RS.HUD_SCRIPTS 清单加载内容脚本；
 * - 输出到 docs/review-2027-01-01/br2/，并生成 manifest.json。
 */
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

function loadPlaywright() {
  const candidates = [
    "playwright",
    "/opt/homebrew/lib/node_modules/playwright",
    "/usr/local/lib/node_modules/playwright"
  ];
  for (const c of candidates) {
    try {
      const req = createRequire(path.join(process.cwd(), "noop.js"));
      return req(c);
    } catch (e) {
      /* try next */
    }
  }
  throw new Error("未找到 playwright：请确认全局安装 playwright 后重跑");
}

const { chromium } = loadPlaywright();
const CHROME_APP = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const OUT_DIR = HERE;
const MANIFEST_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
const SOURCE_COMMIT = (() => {
  try {
    return execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8" }).trim();
  } catch (e) {
    return "";
  }
})();

const HUD_FILES = [
  "src/lib/namespace.js",
  "src/lib/constants.js",
  "src/lib/engines.js",
  "src/lib/storage.js",
  "src/lib/heuristics.js",
  "src/lib/extract.js",
  "src/content/hud.js"
];
const SERP_FILES = [
  "src/lib/namespace.js",
  "src/lib/constants.js",
  "src/lib/engines.js",
  "src/lib/storage.js",
  "src/lib/heuristics.js",
  "src/content/serp.js"
];

const ARTICLE_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="description" content="从 Service Worker 生命周期出发，讲清楚 MV3 扩展为什么必须把状态写进 chrome.storage。">
<title>浏览器扩展的 Service Worker 生命周期与状态持久化</title>
<style>
  body { margin: 0; font-family: -apple-system, "PingFang SC", sans-serif; background: #fff; color: #1f2328; }
  article { max-width: 760px; margin: 0 auto; padding: 32px 24px 120px; line-height: 1.75; font-size: 16px; }
  h1 { font-size: 28px; line-height: 1.3; } h2 { font-size: 20px; margin-top: 28px; }
  p { margin: 12px 0; } code { background: #f1f3f5; padding: 1px 5px; border-radius: 4px; }
</style></head><body><article>
<h1>浏览器扩展的 Service Worker 生命周期与状态持久化</h1>
<p>很多开发者第一次写 Manifest V3 扩展时，会下意识地把状态放在模块级变量里。这个习惯在网页 Service Worker 里已经不成立，在扩展的 Service Worker 里同样不成立：Chrome 会在空闲约 30 秒后终止后台脚本，唤醒时顶层代码会重新执行，之前的全局变量全部丢失。</p>
<p>浏览器扩展的正确做法是把需要跨唤醒保留的状态写进 <code>chrome.storage</code>。浏览器扩展的用户设置适合放在 <code>chrome.storage.sync</code> 或 <code>local</code>。</p>
<h2>事件监听必须顶层同步注册</h2>
<p>浏览器扩展后台脚本被事件唤醒时，只有在顶层同步注册的监听器才来得及接收这次事件。</p>
<h2>周期性任务用 alarms，不要用 setInterval</h2>
<p>浏览器扩展的 Service Worker 不适合用 <code>setInterval</code> 保活。Chrome 从 120 版本起允许 <code>chrome.alarms</code> 设置最短 30 秒的周期。</p>
<h2>测试后台终止</h2>
<p>在 chrome://extensions 打开扩展的 Service Worker 开发者工具，切到 Application 面板手动点击 Stop，然后再触发一次功能。</p>
<p>最后，读取页面数据属于处理用户数据，即使只在本地处理也必须向用户披露。把正文发送到远程模型之前，应在隐私政策与扩展界面里写清楚发送的内容、目的地与用途，并给用户一个只发送标题与摘要的开关。</p>
</article></body></html>`;

const SERP_HTML = (theme) => {
  const dark = theme === "dark";
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>manifest service worker - Google 搜索</title>
<style>
  body { margin: 0; font-family: -apple-system, "PingFang SC", Arial, sans-serif;
    background: ${dark ? "#202124" : "#ffffff"}; color: ${dark ? "#e8eaed" : "#1a1a1a"}; }
  #search { max-width: 720px; margin: 0 auto; padding: 24px 20px 80px; }
  .MjjYud { margin: 18px 0; }
  a { color: ${dark ? "#8ab4f8" : "#1a0dab"}; text-decoration: none; }
  h3 { margin: 4px 0; font-size: 18px; font-weight: 500; }
  .VwiC3b { font-size: 13px; line-height: 1.6; color: ${dark ? "#bdc1c6" : "#4d5156"}; }
  .url { font-size: 12px; color: ${dark ? "#9aa0a6" : "#5f6368"}; }
</style></head><body><div id="search">
  <div class="MjjYud"><a href="https://example-read.com/service-worker-lifecycle"><h3>深入理解 Service Worker 生命周期与状态持久化</h3></a>
    <div class="url">example-read.com</div>
    <div class="VwiC3b">系统讲解 Chrome 扩展后台脚本何时被终止、事件监听如何顶层注册，以及 chrome.storage 与 alarms 的用法。</div></div>
  <div class="MjjYud"><a href="https://example-skim.com/mv3-migration-notes"><h3>MV3 迁移踩坑笔记：从 Manifest V2 到 V3</h3></a>
    <div class="url">example-skim.com</div>
    <div class="VwiC3b">记录迁移过程中遇到的远程代码限制、消息端口关闭与 host_permissions 调整，适合快速扫一眼。</div></div>
  <div class="MjjYud"><a href="https://example-skip.com/listicle"><h3>2026 年必买的十个数码好物</h3></a>
    <div class="url">example-skip.com</div>
    <div class="VwiC3b">纯导购清单，信息密度低，与当前关注方向无关。</div></div>
  <div class="MjjYud"><a href="https://example-skip2.com/ads"><h3>广告软文：一款你不需要的软件</h3></a>
    <div class="url">example-skip2.com</div>
    <div class="VwiC3b">营销页面，结论先行，缺乏可验证的信息。</div></div>
</div></body></html>`;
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
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const PORT = server.address().port;
const ARTICLE_URL = `http://127.0.0.1:${PORT}/article.html`;

const browser = await chromium.launch({
  executablePath: CHROME_APP,
  headless: true,
  args: ["--no-first-run", "--no-default-browser-check"]
});

const entries = [];
async function shot(page, filename, meta, opts = {}) {
  await page.screenshot({ path: path.join(OUT_DIR, filename), fullPage: !!opts.fullPage });
  entries.push({ file: filename, ...meta });
  console.log("  captured", filename);
}

function baseModelResult(over = {}) {
  return Object.assign(
    {
      kind: "page",
      verdict: "read",
      relevance: 94,
      novelty: 78,
      credibility: 88,
      timelessness: 62,
      value: "high",
      valueKey: "high",
      contentType: "tutorial",
      contentTypeKey: "tutorial",
      redundancy: 0.12,
      confidence: 0.82,
      lowConfidence: false,
      warning: null,
      source: "jev",
      model: "jev-1.13.0",
      elapsedMs: 380,
      readingMinutes: 9,
      reason: "内容新且来源可信。",
      at: Date.now()
    },
    over
  );
}

function mockConfig(over = {}) {
  return JSON.stringify(
    Object.assign(
      {
        manifestVersion: MANIFEST_JSON.version,
        store: {},
        tabs: [{ id: 1, active: true, url: "https://example.com/article" }],
        runtimeSendMessage: "undefined",
        runtimeResponse: null,
        hudState: null,
        hudBusy: false,
        modelResult: null,
        permissionsGranted: false,
        permissionRequestResult: true
      },
      over
    )
  );
}

async function newPage(viewport, config, colorScheme = "dark") {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript((rawConfig) => {
    const cfg = JSON.parse(rawConfig);
    const store = JSON.parse(JSON.stringify(cfg.store || {}));
    const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    const listeners = { storageChanged: [], message: [] };
    const pick = (keys) => {
      if (keys == null) return clone(store);
      if (typeof keys === "string") return keys in store ? { [keys]: clone(store[keys]) } : {};
      if (Array.isArray(keys)) {
        const out = {};
        for (const k of keys) if (k in store) out[k] = clone(store[k]);
        return out;
      }
      if (typeof keys === "object") {
        const out = {};
        for (const k of Object.keys(keys)) out[k] = k in store ? clone(store[k]) : keys[k];
        return out;
      }
      return {};
    };
    const emit = (changes) => {
      for (const fn of listeners.storageChanged.slice()) {
        try {
          fn(changes, "local");
        } catch (e) {}
      }
    };
    const chrome = {
      storage: {
        local: {
          async get(keys) {
            return pick(keys);
          },
          async set(obj) {
            const changes = {};
            for (const k of Object.keys(obj || {})) {
              changes[k] = { oldValue: clone(store[k]), newValue: clone(obj[k]) };
              store[k] = clone(obj[k]);
            }
            emit(changes);
          },
          async remove(keys) {
            const list = Array.isArray(keys) ? keys : [keys];
            const changes = {};
            for (const k of list) {
              changes[k] = { oldValue: clone(store[k]) };
              delete store[k];
            }
            emit(changes);
          },
          async clear() {
            for (const k of Object.keys(store)) delete store[k];
          }
        },
        onChanged: {
          addListener: (fn) => listeners.storageChanged.push(fn),
          removeListener: (fn) => {
            const i = listeners.storageChanged.indexOf(fn);
            if (i >= 0) listeners.storageChanged.splice(i, 1);
          }
        }
      },
      runtime: {
        getManifest: () => ({ version: cfg.manifestVersion }),
        onMessage: {
          addListener: (fn) => listeners.message.push(fn),
          removeListener: () => {}
        },
        sendMessage: (msg) => {
          if (cfg.runtimeSendMessage === "pending") return new Promise(() => {});
          if (cfg.runtimeSendMessage === "nokey") {
            return Promise.resolve({ ok: false, error: { code: "NO_KEY", message: "尚未配置 TypeSafe API Key。" } });
          }
          if (cfg.runtimeSendMessage === "result") {
            return Promise.resolve({ ok: true, result: cfg.modelResult || cfg.runtimeResponse });
          }
          if (cfg.runtimeResponse) return Promise.resolve(clone(cfg.runtimeResponse));
          return Promise.resolve(undefined);
        },
        openOptionsPage: () => {
          window.__openedOptions = (window.__openedOptions || 0) + 1;
        },
        getURL: (p) => "chrome-extension://readorskip/" + String(p).replace(/^\/+/, "")
      },
      tabs: {
        query: async () => clone(cfg.tabs),
        sendMessage: async (_tabId, msg) => {
          if (msg && msg.type === "RS_FORCE_REFRESH") return { ok: true };
          if (cfg.hudBusy && msg && msg.type === "RS_GET_HUD_STATE") {
            return Object.assign({ ok: true }, clone(cfg.hudState || {}), { busy: true });
          }
          return clone(cfg.hudState);
        },
        reload: async () => {},
        create: async () => undefined
      },
      scripting: {
        executeScript: async () => [],
        registerContentScripts: async () => [],
        updateContentScripts: async () => [],
        unregisterContentScripts: async () => [],
        getRegisteredContentScripts: async () => []
      },
      permissions: {
        contains: async () => cfg.permissionsGranted === true,
        request: async () => cfg.permissionRequestResult === true,
        remove: async () => true,
        onAdded: { addListener: () => {} },
        onRemoved: { addListener: () => {} }
      },
      action: {
        setBadgeText: async () => {},
        setBadgeBackgroundColor: async () => {},
        setTitle: async () => {}
      },
      commands: {
        onCommand: { addListener: () => {} },
        getAll: async () => [{ name: "toggle-panel", shortcut: "Alt+Shift+R" }]
      }
    };
    window.chrome = chrome;
  }, mockConfig(config));
  return { context, page, errors };
}

/* ------------------------------------------------------------------ Options */
async function captureOptions() {
  const fileUrl = "file://" + path.join(ROOT, "src/options/options.html");

  for (const scheme of ["dark", "light"]) {
    // 首次打开（未同意）
    {
      const { context, page, errors } = await newPage({ width: 960, height: 1000 }, { store: {} }, scheme);
      await page.goto(fileUrl, { waitUntil: "load" });
      await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
      await page.waitForTimeout(180);
      await shot(
        page,
        `options_firstrun_consent_${scheme}_960.png`,
        {
          page: "options",
          state: "首次打开（未同意）顶部",
          theme: scheme,
          viewport: "960×1000",
          notes: "版本条读取 manifest 动态版本并显示原始模型 ID；首次同意面板默认仅标题与摘要"
        }
      );
      if (errors.length) console.warn("options firstrun errors:", errors);
      await context.close();
    }

    // 已配置全页（隐藏 fixed 保存条避免 fullPage 截图伪影，保存条单独取证）
    for (const width of [960, 560]) {
      const { context, page } = await newPage(
        { width, height: 900 },
        {
          store: {
            "rs.settings": { apiKey: "demo_key_placeholder", consentVersion: 1, topics: ["AI / 大模型", "浏览器扩展开发"] },
            "rs.cache": { "https://a.com/1": { at: Date.now(), partial: false, title: "示例", result: {} } }
          }
        },
        scheme
      );
      await page.goto(fileUrl, { waitUntil: "load" });
      await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
      await page.waitForTimeout(200);
      await page.addStyleTag({ content: ".savebar { display: none !important; }" });
      await shot(
        page,
        `options_full_${scheme}_${width}.png`,
        {
          page: "options",
          state: "已配置全页（隐藏 fixed 保存条，保存条见 options_savebar_dirty）",
          theme: scheme,
          viewport: `${width}px 宽`,
          notes: "分组顺序：总开关→模型连接→关注主题→隐私与发送→页面浮层显示→搜索结果标注→跳过站点→高级→用量与数据→危险操作（独立成区）"
        },
        { fullPage: true }
      );
      await context.close();
    }

    // 危险操作区 + 恢复默认确认
    {
      const { context, page } = await newPage(
        { width: 960, height: 900 },
        {
          store: {
            "rs.settings": { apiKey: "demo_key_placeholder", consentVersion: 1 },
            "rs.cache": { "https://a.com/1": { at: Date.now(), partial: false, title: "示例", result: {} } }
          }
        },
        scheme
      );
      await page.goto(fileUrl, { waitUntil: "load" });
      await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
      await page.waitForTimeout(200);
      await page.locator("#resetSettings").click();
      await page.waitForTimeout(150);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(150);
      const focusMeasured = await page.evaluate(() => {
        const el = document.activeElement;
        const cs = el ? getComputedStyle(el) : null;
        return {
          activeElementId: el ? el.id : null,
          outlineStyle: cs ? cs.outlineStyle : null,
          outlineWidth: cs ? cs.outlineWidth : null,
          outlineColor: cs ? cs.outlineColor : null,
          outlineOffset: cs ? cs.outlineOffset : null
        };
      });
      await shot(
        page,
        `options_danger_reset_confirm_${scheme}_960.png`,
        {
          page: "options",
          state: "点击「恢复默认设置（会清空 API Key）」后的内联确认条",
          theme: scheme,
          viewport: "960×900",
          measured: focusMeasured,
          notes: "危险操作独立面板，与上一组 32px 间距 + 分割线；确认前不改数据；取消按钮获焦并有 2px 焦点环"
        }
      );
      await context.close();
    }

    // 保存条脏态
    {
      const { context, page } = await newPage(
        { width: 960, height: 900 },
        { store: { "rs.settings": { apiKey: "demo_key_placeholder", consentVersion: 1 } } },
        scheme
      );
      await page.goto(fileUrl, { waitUntil: "load" });
      await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
      await page.waitForTimeout(180);
      await page.selectOption("#autoCollapse", "5000");
      await page.waitForTimeout(120);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(120);
      await shot(
        page,
        `options_savebar_dirty_${scheme}_960.png`,
        {
          page: "options",
          state: "修改设置后底部保存条（脏检查）",
          theme: scheme,
          viewport: "960×900",
          notes: "保存按钮仅在脏态可用；文案与实际保存模型一致（修改后点保存并应用）；离开页面会触发 beforeunload"
        }
      );
      await context.close();
    }

    // 主题标签删除按钮 + 焦点
    {
      const { context, page } = await newPage(
        { width: 960, height: 900 },
        { store: { "rs.settings": { apiKey: "demo_key_placeholder", consentVersion: 1, topics: ["RAG 评测", "浏览器扩展开发"] } } },
        scheme
      );
      await page.goto(fileUrl, { waitUntil: "load" });
      await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
      await page.waitForTimeout(180);
      await page.locator("#topicTags .tag button").first().focus();
      await page.waitForTimeout(120);
      const panel = page.locator("section.panel").filter({ has: page.locator("h2", { hasText: /^当前关注主题$/ }) }).first();
      await panel.screenshot({ path: path.join(OUT_DIR, `options_topics_delete_${scheme}_960.png`) });
      entries.push({
        file: `options_topics_delete_${scheme}_960.png`,
        page: "options",
        state: "关注主题面板：删除按钮 24×24 + SVG 图标 + aria-label + 焦点环",
        theme: scheme,
        viewport: "960（面板裁切）"
      });
      console.log("  captured", `options_topics_delete_${scheme}_960.png`);
      await context.close();
    }
  }
}

/* ------------------------------------------------------------------ Popup */
function popupState(kind) {
  const base = {
    ok: true,
    mounted: true,
    expanded: true,
    skipped: null,
    page: { title: "浏览器扩展的 Service Worker 生命周期与状态持久化", domain: "127.0.0.1", charCount: 1200 },
    result: baseModelResult()
  };
  if (kind === "heuristic") {
    base.result = baseModelResult({
      verdict: "skip",
      relevance: 0,
      novelty: 50,
      credibility: 55,
      value: "low",
      valueKey: "low",
      contentType: "other",
      source: "heuristic",
      model: null,
      elapsedMs: null,
      reason: "本地初判（不作最终结论）：相关度约 0%，可信度约 55%。"
    });
    base.busy = true;
  }
  if (kind === "blocked") {
    base.mounted = false;
    base.skipped = "blocked";
    base.result = null;
  }
  if (kind === "error") {
    base.mounted = false;
    base.skipped = "error";
    base.error = "抽取炸了";
    base.result = null;
  }
  if (kind === "notready") {
    base.mounted = true;
    base.result = null;
  }
  return base;
}

async function capturePopup() {
  const fileUrl = "file://" + path.join(ROOT, "src/popup/popup.html");
  const scenarios = [
    { name: "result", label: "最终模型结论（verdict=read）", store: { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder" } }, hud: popupState("result") },
    { name: "heuristic", label: "本地初判，模型评估中", store: { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder" } }, hud: popupState("heuristic") },
    { name: "nokey", label: "已同意但未填 API Key 引导", store: { "rs.settings": { consentVersion: 1, apiKey: "" } }, hud: popupState("heuristic") },
    { name: "consent", label: "首次同意引导", store: {}, hud: popupState("heuristic") },
    { name: "paused", label: "站点已暂停（独立文案 + 恢复评估行）", store: { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder", pausedSites: { "example.com": Date.now() + 3600000 } } }, hud: popupState("blocked") },
    { name: "blocked", label: "站点已屏蔽（跳过评估名单 + 解除屏蔽行）", store: { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder", siteBlocklist: ["example.com"] } }, hud: popupState("blocked") },
    { name: "notready", label: "页面已就绪但尚无结果（提供刷新页面动作）", store: { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder" } }, hud: popupState("notready") },
    { name: "error", label: "浮层没能启动（错误态含原因与重新加载）", store: { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder" } }, hud: popupState("error") }
  ];

  for (const scheme of ["dark", "light"]) {
    for (const sc of scenarios) {
      const { context, page, errors } = await newPage(
        { width: 372, height: 600 },
        { store: sc.store, hudState: sc.hud, tabs: [{ id: 1, active: true, url: "https://example.com/article" }] },
        scheme
      );
      await page.goto(fileUrl, { waitUntil: "load" });
      await page.waitForFunction(() => document.getElementById("loading")?.hidden === true);
      await page.waitForTimeout(180);
      const filename = `popup_${sc.name}_${scheme}_372.png`;
      const metrics = await page.evaluate(() => ({
        bodyWidth: document.body.scrollWidth,
        bodyHeight: document.body.scrollHeight,
        viewport: { w: innerWidth, h: innerHeight },
        fills: [...document.querySelectorAll("#metrics .fill")].map((el) => {
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return {
            widthPx: Math.round(r.width * 100) / 100,
            heightPx: Math.round(r.height * 100) / 100,
            display: cs.display,
            background: cs.backgroundColor
          };
        })
      }));
      await shot(page, filename, {
        page: "popup",
        state: sc.label,
        theme: scheme,
        viewport: "372×600",
        measured: metrics,
        notes: "真实 Chrome 渲染 popup.html（固定 372px 宽）"
      }, { fullPage: true });
      if (errors.length) console.warn("popup errors", sc.name, scheme, errors);
      await context.close();
    }

    // 重新评估中（不强制关闭弹窗，显示等待状态）
    {
      const store = { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder" } };
      const { context, page } = await newPage(
        { width: 372, height: 600 },
        {
          store,
          hudState: popupState("result"),
          hudBusy: true,
          tabs: [{ id: 1, active: true, url: "https://example.com/article" }]
        },
        scheme
      );
      await page.goto(fileUrl, { waitUntil: "load" });
      await page.waitForFunction(() => document.getElementById("loading")?.hidden === true);
      await page.waitForTimeout(150);
      await page.locator("#reeval").click();
      await page.waitForTimeout(120);
      await shot(
        page,
        `popup_reeval_pending_${scheme}_372.png`,
        {
          page: "popup",
          state: "点击「重新评估」后的等待态（不再 900ms 强制关闭）",
          theme: scheme,
          viewport: "372×600",
          notes: "按钮禁用并显示「评估中…」，状态条说明结果也会显示在页面浮层"
        },
        { fullPage: true }
      );
      await context.close();
    }
  }
}

/* ------------------------------------------------------------------ HUD */
async function openHud({ width, height }, scheme, config, waitFn) {
  const { context, page, errors } = await newPage({ width, height }, config, scheme);
  await page.goto(ARTICLE_URL, { waitUntil: "load" });
  for (const rel of HUD_FILES) {
    await page.addScriptTag({ path: path.join(ROOT, rel) });
  }
  await page.waitForFunction(() => !!document.getElementById("read-or-skip-host"));
  await page.waitForFunction(waitFn, null, { timeout: 5000 });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host")?.shadowRoot;
    if (!root) return;
    const card = root.querySelector(".card");
    const pill = root.querySelector(".pill");
    if (card && card.style.display !== "block" && pill) {
      pill.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
  });
  await page.waitForTimeout(320);
  return { context, page, errors };
}

async function captureHud() {
  const storeBase = {
    "rs.settings": {
      consentVersion: 1,
      apiKey: "demo_key_placeholder",
      siteBlocklist: [],
      hudAutoCollapseMs: 0
    }
  };

  const states = [
    {
      name: "read",
      label: "最终结论：值得认真读",
      config: { store: storeBase, runtimeResponse: { ok: true, result: baseModelResult() } },
      waitFn: () => {
        const root = document.getElementById("read-or-skip-host")?.shadowRoot;
        return root && root.querySelector(".plabel")?.textContent === "值得读" && root.querySelector(".card")?.style.display === "block";
      }
    },
    {
      name: "skim",
      label: "最终结论：快速扫",
      config: {
        store: storeBase,
        runtimeResponse: {
          ok: true,
          result: baseModelResult({
            verdict: "skim", relevance: 62, novelty: 55, credibility: 72, timelessness: 60,
            value: "medium", valueKey: "medium", contentType: "analysis", contentTypeKey: "analysis",
            reason: "主题相关，但信息密度中等。"
          })
        }
      },
      waitFn: () => {
        const root = document.getElementById("read-or-skip-host")?.shadowRoot;
        return root && root.querySelector(".plabel")?.textContent === "快速扫" && root.querySelector(".card")?.style.display === "block";
      }
    },
    {
      name: "skip",
      label: "最终结论：可以跳过",
      config: {
        store: storeBase,
        runtimeResponse: {
          ok: true,
          result: baseModelResult({
            verdict: "skip", relevance: 12, novelty: 8, credibility: 30, timelessness: 40,
            value: "low", valueKey: "low", contentType: "marketing", contentTypeKey: "marketing",
            reason: "与当前关注方向关系不大。"
          })
        }
      },
      waitFn: () => {
        const root = document.getElementById("read-or-skip-host")?.shadowRoot;
        return root && root.querySelector(".plabel")?.textContent === "可跳过" && root.querySelector(".card")?.style.display === "block";
      }
    },
    {
      name: "pending",
      label: "本地初判，模型评估中（请求挂起）",
      config: { store: storeBase, runtimeSendMessage: "pending" },
      waitFn: () => {
        const root = document.getElementById("read-or-skip-host")?.shadowRoot;
        return root && root.querySelector(".plabel")?.textContent === "初判";
      }
    },
    {
      name: "local",
      label: "仅本地模式（privacyMode=none）",
      config: {
        store: { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder", siteBlocklist: [], hudAutoCollapseMs: 0, privacyMode: "none" } },
        runtimeSendMessage: "pending"
      },
      waitFn: () => {
        const root = document.getElementById("read-or-skip-host")?.shadowRoot;
        return root && root.querySelector(".card")?.textContent.includes("仅本地模式");
      }
    },
    {
      name: "nokey",
      label: "未配置 Key 引导卡",
      config: { store: storeBase, runtimeResponse: { ok: false, error: { code: "NO_KEY", message: "尚未配置 TypeSafe API Key。" } } },
      waitFn: () => {
        const root = document.getElementById("read-or-skip-host")?.shadowRoot;
        return root && root.querySelector(".card.guide");
      }
    },
    {
      name: "warning",
      label: "警告态：高度重复（理由去重、单套 SVG 图标）",
      config: {
        store: storeBase,
        runtimeResponse: {
          ok: true,
          result: baseModelResult({
            warning: "redundant", redundancy: 0.72,
            reason: "⚠️ 可能没有太多新信息：与你已掌握的内容高度重复。"
          })
        }
      },
      waitFn: () => {
        const root = document.getElementById("read-or-skip-host")?.shadowRoot;
        return root && root.querySelector(".warn") && root.querySelector(".plabel")?.textContent === "值得读";
      }
    },
    {
      name: "error",
      label: "超时错误态（保留中性本地初判 + 重试入口）",
      config: { store: storeBase, runtimeResponse: { ok: false, error: { code: "TIMEOUT", message: "请求超时（1200ms）。" } } },
      waitFn: () => {
        const root = document.getElementById("read-or-skip-host")?.shadowRoot;
        return root && root.querySelector(".warn.err") && root.querySelector(".plabel")?.textContent === "初判";
      }
    }
  ];

  for (const scheme of ["dark", "light"]) {
    for (const width of [1200, 640]) {
      for (const st of states) {
        const { context, page, errors } = await openHud({ width, height: 800 }, scheme, st.config, st.waitFn);
        const filename = `hud_${st.name}_${scheme}_${width}.png`;
        const hudMeasured = await page.evaluate(() => {
          const root = document.getElementById("read-or-skip-host").shadowRoot;
          const fills = [...root.querySelectorAll(".metrics .fill")].map((el) => {
            const cs = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return {
              widthPx: Math.round(r.width * 100) / 100,
              heightPx: Math.round(r.height * 100) / 100,
              display: cs.display,
              background: cs.backgroundColor
            };
          });
          const sf = root.querySelector(".scalefill");
          const sfr = sf ? sf.getBoundingClientRect() : null;
          const srcEl = root.querySelector(".src");
          return {
            fills,
            scaleFill: sf
              ? {
                  styleWidth: sf.style.width,
                  renderedWidthPx: sfr ? Math.round(sfr.width * 100) / 100 : 0,
                  background: getComputedStyle(sf).backgroundColor
                }
              : null,
            srcTag: srcEl ? srcEl.textContent : null
          };
        });
        await shot(page, filename, {
          page: "hud",
          state: st.label,
          theme: scheme,
          viewport: `${width}×800`,
          measured: hudMeasured,
          notes: "真实 Chrome 渲染本地夹具文章 + Shadow DOM 浮层；未访问外网/未调用真实 API"
        });
        if (errors.length) console.warn("hud errors", st.name, scheme, width, errors);
        await context.close();
      }
    }
  }

  // 暂停菜单打开 + 可撤销提示
  for (const scheme of ["dark", "light"]) {
    {
      const { context, page } = await openHud({ width: 1200, height: 800 }, scheme,
        { store: storeBase, runtimeResponse: { ok: true, result: baseModelResult() } },
        () => {
          const root = document.getElementById("read-or-skip-host")?.shadowRoot;
          return root && root.querySelector(".plabel")?.textContent === "值得读" && root.querySelector(".card")?.style.display === "block";
        });
      await page.evaluate(() => {
        const root = document.getElementById("read-or-skip-host").shadowRoot;
        root.querySelector('[data-act="pause"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await page.waitForTimeout(150);
      await shot(page, `hud_pause_menu_${scheme}_1200.png`, {
        page: "hud",
        state: "暂停菜单展开（绝对定位浮层，不推动卡片内容）",
        theme: scheme,
        viewport: "1200×800",
        notes: "菜单含 aria-haspopup/aria-expanded、焦点进入首项；永久屏蔽可 5 秒撤销"
      });
      await context.close();
    }
    {
      const { context, page } = await openHud({ width: 1200, height: 800 }, scheme,
        { store: storeBase, runtimeResponse: { ok: true, result: baseModelResult() } },
        () => {
          const root = document.getElementById("read-or-skip-host")?.shadowRoot;
          return root && root.querySelector(".plabel")?.textContent === "值得读" && root.querySelector(".card")?.style.display === "block";
        });
      await page.evaluate(() => {
        const root = document.getElementById("read-or-skip-host").shadowRoot;
        root.querySelector('[data-act="pause"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
        root.querySelector('[data-pause="3600000"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await page.waitForFunction(() => {
        const root = document.getElementById("read-or-skip-host")?.shadowRoot;
        const t = root && root.querySelector(".toast");
        return t && !t.hidden && t.textContent.includes("已暂停");
      });
      await page.waitForTimeout(150);
      await shot(page, `hud_pause_undo_toast_${scheme}_1200.png`, {
        page: "hud",
        state: "暂停后 5 秒可撤销提示（fixed 不占位）",
        theme: scheme,
        viewport: "1200×800",
        notes: "点击撤销恢复 pausedSites/黑名单并重新显示浮层"
      });
      await context.close();
    }
  }
}

/* ------------------------------------------------------------------ SERP */
async function captureSerp() {
  const urls = [
    "https://example-read.com/service-worker-lifecycle",
    "https://example-skim.com/mv3-migration-notes",
    "https://example-skip.com/listicle",
    "https://example-skip2.com/ads"
  ];
  const okayResults = {
    [urls[0]]: { verdict: "read", relevance: 92, credibility: 88, kind: "serp", warning: null },
    [urls[1]]: { verdict: "skim", relevance: 66, credibility: 72, kind: "serp", warning: null },
    [urls[2]]: { verdict: "skip", relevance: 18, credibility: 35, kind: "serp", warning: null },
    [urls[3]]: { verdict: "skip", relevance: 10, credibility: 20, kind: "serp", warning: "intent" }
  };
  for (const scheme of ["light", "dark"]) {
    for (const mode of ["results", "error"]) {
      const { context, page, errors } = await newPage(
        { width: 1200, height: 800 },
        {
          store: { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder", annotateSerp: true } },
          runtimeResponse:
            mode === "results"
              ? { ok: true, results: okayResults }
              : { ok: false, error: { code: "NO_KEY", message: "尚未配置 TypeSafe API Key。" } }
        },
        scheme
      );
      await page.route("https://www.google.com/search**", (route) =>
        route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: SERP_HTML(scheme) })
      );
      await page.goto("https://www.google.com/search?q=manifest+v3", { waitUntil: "load" });
      for (const rel of SERP_FILES) {
        await page.addScriptTag({ path: path.join(ROOT, rel) });
      }
      await page.waitForFunction(() => !!document.getElementById("rs-serp-summary"), null, { timeout: 5000 });
      await page.waitForTimeout(450);
      const filename = `serp_${mode}_${scheme}_1200.png`;
      await shot(page, filename, {
        page: "serp",
        state: mode === "results" ? "结果页标注：四个等级徽章 + 汇总条（可信度语义）" : "结果页失败态：徽章未评估 + 汇总条「评估失败 N + 重试」",
        theme: scheme,
        viewport: "1200×800",
        notes: "本地 Google 结果页 DOM 夹具；徽章在各自 Shadow DOM 内"
      });
      if (errors.length) console.warn("serp errors", mode, scheme, errors);
      await context.close();
    }
  }
}

try {
  await captureOptions();
  await capturePopup();
  await captureHud();
  await captureSerp();
  fs.writeFileSync(
    path.join(OUT_DIR, "manifest.json"),
    JSON.stringify(
      {
        task: "BR-2 体验波次 2",
        root: ROOT,
        sourceCommit: SOURCE_COMMIT,
        extensionVersion: MANIFEST_JSON.version,
        capturedAt: new Date().toISOString(),
        method:
          "真实 Google Chrome 159（Playwright headless）渲染扩展页面 HTML/CSS/JS；chrome.* 使用本地模拟层注入，状态通过 store/hudState/runtimeResponse 显式给出；未访问网络、未调用真实 API、未使用真实 Key。HUD 通过本地 HTTP 夹具页按 RS.HUD_SCRIPTS 清单加载内容脚本；SERP 用 route.fulfill 提供本地 Google 结果 DOM 夹具。",
        entries,
        notCaptured: [
          { item: "原生工具栏 action popup 窗口", reason: "Playwright 无法点击浏览器工具栏原生弹窗；按固定 372px 宽在标签页渲染 popup.html（与真实 popup 同源同 CSS）" },
          { item: "真实 api.typesafe.ai 模型响应与慢网进度", reason: "约束禁止调用真实外部 API；结果来自显式注入的 runtimeResponse 种子" },
          { item: "屏幕阅读器（VoiceOver/NVDA）实际播报", reason: "仅按 DOM/ARIA 与 aria-live 结构验证，未做真机读屏测试" },
          { item: "触屏 / 强制颜色模式（forced-colors）", reason: "本轮未做专项截图" },
          { item: "真实线上 Google/百度/必应结果页", reason: "使用本地 DOM 夹具，未访问外部网络" }
        ]
      },
      null,
      2
    ) + "\n"
  );
  console.log(`完成：${entries.length} 张 → ${OUT_DIR}`);
} finally {
  await browser.close();
  server.close();
}
