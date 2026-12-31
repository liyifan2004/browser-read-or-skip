#!/usr/bin/env node
/**
 * BR-1 界面前后截图取证脚本（真实 Chrome + Playwright，本地 chrome.* 模拟，不访问网络/不调用真实 API）。
 *
 *   node docs/br1-compliance/capture.mjs --root <扩展根目录> --out <输出目录> --variant before|after
 *
 * - 页面 HTML/CSS/JS 直接来自 --root 指向的扩展副本（before 用基线 commit eac94da 的 git archive）。
 * - chrome.storage / runtime / tabs / permissions / scripting 由本地模拟层注入；
 *   模拟状态通过每种场景的 store / hudState 显式给出，不使用真实 API Key。
 * - HUD 场景使用本地 HTTP 夹具文章 + 按真实注入清单加载内容脚本；等待真实渲染后截图。
 */
import { createRequire } from "node:module";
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

function arg(name, fallback) {
  const args = process.argv.slice(2);
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1]) return args[i + 1];
  const withEq = args.find((a) => a.startsWith(name + "="));
  if (withEq) return withEq.slice(name.length + 1);
  return fallback;
}

const ROOT = path.resolve(arg("--root", path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..", "..")));
const OUT_DIR = path.resolve(arg("--out", path.join(ROOT, "docs/br1-compliance/screenshots/after")));
const VARIANT = arg("--variant", "after");
fs.mkdirSync(OUT_DIR, { recursive: true });

const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
const HUD_FILES = [
  "src/lib/namespace.js",
  "src/lib/constants.js",
  "src/lib/engines.js",
  "src/lib/storage.js",
  "src/lib/heuristics.js",
  "src/lib/extract.js",
  "src/content/hud.js"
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
</article></body></html>`;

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
  args: ["--no-first-run", "--no-default-browser-check", "--disable-extensions-except=" + ROOT]
});

const manifestPath = path.join(ROOT, "manifest.json");
if (!fs.existsSync(manifestPath)) throw new Error("找不到 manifest：" + manifestPath);

const entries = [];
async function shot(page, filename, meta) {
  await page.screenshot({ path: path.join(OUT_DIR, filename), fullPage: !!meta.fullPage });
  entries.push({ file: filename, ...meta });
  console.log("  captured", filename);
}

function mockConfig(over = {}) {
  return JSON.stringify(
    Object.assign(
      {
        manifestVersion: MANIFEST.version,
        store: {},
        tabs: [{ id: 1, active: true, url: "https://example.com/article" }],
        runtimeSendMessage: "undefined",
        permissionsGranted: false,
        permissionRequestResult: true
      },
      over
    )
  );
}

async function newPage(viewport, config) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: "dark" });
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
            return Promise.resolve({
              ok: false,
              error: { code: "NO_KEY", message: "尚未配置 TypeSafe API Key。" }
            });
          }
          if (cfg.runtimeSendMessage === "result") {
            return Promise.resolve({ ok: true, result: cfg.modelResult });
          }
          return Promise.resolve(undefined);
        },
        openOptionsPage: () => {
          window.__openedOptions = (window.__openedOptions || 0) + 1;
        },
        getURL: (p) => "chrome-extension://readorskip/" + String(p).replace(/^\/+/, "")
      },
      tabs: {
        query: async () => clone(cfg.tabs),
        sendMessage: async () => clone(cfg.hudState),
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
      commands: { onCommand: { addListener: () => {} } }
    };
    window.chrome = chrome;
  }, mockConfig(config));
  return { context, page, errors };
}

function panelByTitle(page, title) {
  return page
    .locator("section.panel")
    .filter({ has: page.locator("h2", { hasText: new RegExp("^" + title + "$") }) })
    .first();
}

/* ------------------------------------------------------------------ Options */
async function captureOptions() {
  const url = "file://" + path.join(ROOT, "src/options/options.html");
  const isAfter = VARIANT === "after";

  // 首次打开（未同意）
  {
    const { context, page, errors } = await newPage({ width: 960, height: 1000 }, { store: {} });
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
    await page.waitForTimeout(150);
    await shot(page, "options_firstrun_top_dark_960.png", {
      page: "options",
      state: "首次打开（空设置）顶部视图（含页头版本号）",
      notes: isAfter
        ? "显示首次同意面板（默认仅标题与摘要）与隐私说明；页头版本 v1.2.1 · jev-latest"
        : "无同意面板，直接显示连接面板（审计基线）；页头版本 v1.0.0 · Jev latest"
    });
    if (errors.length) console.warn("options firstrun errors:", errors);
    await context.close();
  }

  // 连接面板
  {
    const { context, page } = await newPage(
      { width: 960, height: 900 },
      { store: { "rs.settings": { apiKey: "demo_key_placeholder", consentVersion: 1 } } }
    );
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
    await page.waitForTimeout(150);
    await page.addStyleTag({ content: ".savebar { display: none !important; }" });
    const panel = panelByTitle(page, "模型连接");
    await panel.screenshot({ path: path.join(OUT_DIR, "options_connection_panel_dark_960.png") });
    entries.push({
      file: "options_connection_panel_dark_960.png",
      page: "options",
      state: "模型连接面板（已同意、已填 Key；本图为面板裁切，不含页头版本号）",
      notes: isAfter
        ? "文案改为 Key 仅发往 api.typesafe.ai；正文默认不发送；Key 状态徽标；版本号在页头（见 options_firstrun_top 截图）"
        : "旧文案称 Key 不会上传到任何第三方；版本号在页头（见 options_firstrun_top 截图）"
    });
    await context.close();
  }

  // 隐私面板 / 旧页面浮层面板
  {
    const { context, page } = await newPage(
      { width: 960, height: 900 },
      { store: { "rs.settings": { apiKey: "demo_key_placeholder", consentVersion: 1 } } }
    );
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
    await page.waitForTimeout(150);
    await page.addStyleTag({ content: ".savebar { display: none !important; }" });
    const selector = isAfter ? "隐私与发送" : "页面浮层";
    const panel = panelByTitle(page, selector);
    await panel.screenshot({ path: path.join(OUT_DIR, "options_privacy_panel_dark_960.png") });
    entries.push({
      file: "options_privacy_panel_dark_960.png",
      page: "options",
      state: isAfter ? "隐私与发送面板" : "旧「页面浮层」面板（含隐私模式）",
      notes: isAfter
        ? "默认「仅标题与摘要」；新增「不发送（仅本地初判）」；披露具体发送字段与隐私政策入口"
        : "默认选中「正文摘录（推荐）」；隐私控件混在页面浮层组内"
    });
    await context.close();
  }

  // 用量与数据面板 + 恢复默认行为
  {
    const { context, page } = await newPage(
      { width: 960, height: 900 },
      {
        store: {
          "rs.settings": { apiKey: "demo_key_placeholder", excerptChars: 1234, consentVersion: 1 },
          "rs.cache": { "https://a.com/1": { at: Date.now(), partial: false, title: "示例", result: {} } }
        }
      }
    );
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
    await page.waitForTimeout(200);
    await page.addStyleTag({ content: ".savebar { display: none !important; }" });
    const panel = panelByTitle(page, "用量与数据");
    await panel.screenshot({ path: path.join(OUT_DIR, "options_data_panel_dark_960.png") });
    entries.push({
      file: "options_data_panel_dark_960.png",
      page: "options",
      state: "用量与数据面板",
      notes: isAfter ? "危险操作独立确认区；清空缓存按钮显示条数" : "危险按钮混在统计卡底部，无确认"
    });
    await page.locator("#resetSettings").click();
    await page.waitForTimeout(250);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(150);
    const name = isAfter
      ? "options_reset_confirm_dark_960.png"
      : "options_reset_after_click_dark_960.png";
    await shot(page, name, {
      page: "options",
      state: isAfter ? "点击「恢复默认设置」后的内联确认条" : "点击「恢复默认设置」后立即执行（无确认）",
      notes: isAfter
        ? "列出将清空 API Key/撤回同意/重置偏好；确认前不改数据"
        : "立即覆盖设置并清空 Key，提示「已恢复默认设置，记得保存。」"
    });
    await context.close();
  }

  // 保存条（干净状态）
  {
    const { context, page } = await newPage(
      { width: 960, height: 900 },
      { store: { "rs.settings": { apiKey: "demo_key_placeholder", consentVersion: 1 } } }
    );
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => document.getElementById("ver")?.textContent.length > 0);
    await page.waitForTimeout(150);
    const bar = page.locator(".savebar").first();
    await bar.screenshot({ path: path.join(OUT_DIR, "options_savebar_clean_dark_960.png") });
    entries.push({
      file: "options_savebar_clean_dark_960.png",
      page: "options",
      state: "底部保存条（未修改）",
      notes: isAfter
        ? "默认文案改为「修改后点右下角保存并应用」，无修改时按钮禁用"
        : "默认文案称「修改后会自动保存」，与实际必须点保存矛盾"
    });
    await context.close();
  }
}

/* ------------------------------------------------------------------ Popup */
function popupHudState(source, over = {}) {
  const base = {
    ok: true,
    mounted: true,
    expanded: true,
    skipped: null,
    page: { title: "浏览器扩展的 Service Worker 生命周期与状态持久化", domain: "127.0.0.1", charCount: 1200 },
    result: {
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
      reason: "内容新且来源可信。"
    }
  };
  if (source === "heuristic") {
    const relevance = 0;
    const novelty = 50;
    const credibility = 55;
    const timelessness = 62;
    base.result = Object.assign(base.result, {
      verdict: "skip",
      relevance,
      novelty,
      credibility,
      timelessness,
      value: "low",
      valueKey: "low",
      contentType: "other",
      source: "heuristic",
      model: null,
      elapsedMs: null,
      reason:
        VARIANT === "after"
          ? `本地初判（不作最终结论）：相关度约 ${relevance}%，可信度约 ${credibility}%。`
          : `本地快速估算（模型结果加载中）：相关度约 ${relevance}%，可信度约 ${credibility}%。`
    });
    base.busy = true;
  }
  if (over.result) base.result = Object.assign({}, base.result, over.result);
  return Object.assign(base, over, over.result ? { result: base.result } : {});
}

async function capturePopup() {
  const url = "file://" + path.join(ROOT, "src/popup/popup.html");

  async function openPopup(store, hudState, viewport = { width: 372, height: 600 }) {
    const { context, page, errors } = await newPage(viewport, {
      store,
      hudState,
      tabs: [{ id: 1, active: true, url: "https://example.com/article" }]
    });
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => document.getElementById("loading")?.hidden === true);
    await page.waitForTimeout(150);
    return { context, page, errors };
  }

  // 首次打开：空 store
  {
    const { context, page, errors } = await openPopup({}, popupHudState("heuristic"));
    const name = VARIANT === "after" ? "popup_consent_guide_dark_372.png" : "popup_firstrun_dark_372.png";
    await page.screenshot({ path: path.join(OUT_DIR, name), fullPage: true });
    entries.push({
      file: name,
      page: "popup",
      state: "首次打开（空设置 / 未同意）",
      notes:
        VARIANT === "after"
          ? "显示首次同意引导卡；不联系页面、不显示初判"
          : "直接显示「可以跳过（初判）」并写「模型结果加载中」"
    });
    if (errors.length) console.warn("popup firstrun errors:", errors);
    await context.close();
  }

  // 未填 Key（已同意）
  {
    const { context, page } = await openPopup(
      { "rs.settings": { consentVersion: 1, apiKey: "" } },
      popupHudState("heuristic")
    );
    const name = VARIANT === "after" ? "popup_no_key_guide_dark_372.png" : "popup_no_key_dark_372.png";
    await page.screenshot({ path: path.join(OUT_DIR, name), fullPage: true });
    entries.push({
      file: name,
      page: "popup",
      state: "已同意但未填 API Key",
      notes:
        VARIANT === "after"
          ? "显示「先填写 TypeSafe API Key」引导卡与主按钮"
          : "仍把初判显示为可跳过结论，无填写 Key 入口"
    });
    await context.close();
  }

  // 初判进行中
  {
    const { context, page } = await openPopup(
      { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder" } },
      popupHudState("heuristic", { busy: true })
    );
    await page.screenshot({ path: path.join(OUT_DIR, "popup_heuristic_pending_dark_372.png"), fullPage: true });
    entries.push({
      file: "popup_heuristic_pending_dark_372.png",
      page: "popup",
      state: "本地初判，模型评估中",
      notes:
        VARIANT === "after"
          ? "中性 16px「本地初判」+ 不作最终结论标签 + 模型评估中状态条"
          : "20px 蓝色「可以跳过（初判）」，与最终结论同等权重"
    });
    await context.close();
  }

  // 最终结论
  {
    const { context, page } = await openPopup(
      { "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder" } },
      popupHudState("jev")
    );
    await page.screenshot({ path: path.join(OUT_DIR, "popup_final_result_dark_372.png"), fullPage: true });
    entries.push({
      file: "popup_final_result_dark_372.png",
      page: "popup",
      state: "最终模型结论（verdict=read）",
      notes: "20px 彩色判定词仍为唯一第一视觉；after 保留原始模型 ID"
    });
    await context.close();
  }
}

/* ------------------------------------------------------------------ HUD */
async function captureHud() {
  const isAfter = VARIANT === "after";

  async function openHud(config, { clickPill = true } = {}) {
    const { context, page, errors } = await newPage({ width: 1200, height: 800 }, config);
    await page.goto(ARTICLE_URL, { waitUntil: "load" });
    for (const rel of HUD_FILES) {
      await page.addScriptTag({ path: path.join(ROOT, rel) });
    }
    await page.waitForFunction(() => !!document.getElementById("read-or-skip-host"));
    await page.waitForTimeout(250);
    if (clickPill) {
      await page.evaluate(() => {
        const host = document.getElementById("read-or-skip-host");
        const root = host && host.shadowRoot;
        if (!root) return;
        const card = root.querySelector(".card");
        const pill = root.querySelector(".pill");
        if (card && card.style.display !== "block" && pill) {
          pill.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        }
      });
      await page.waitForTimeout(200);
    }
    return { context, page, errors };
  }

  // 初判 + 模型挂起（本地夹具文章：旧算法相关度 0%，新算法命中中文主题）
  {
    const { context, page, errors } = await openHud({
      store: {
        "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder", siteBlocklist: [] }
      },
      runtimeSendMessage: "pending"
    });
    await page.screenshot({ path: path.join(OUT_DIR, "hud_heuristic_pending_dark_1200.png") });
    entries.push({
      file: "hud_heuristic_pending_dark_1200.png",
      page: "hud",
      state: "文章页本地初判，模型请求挂起（不返回）",
      notes: isAfter
        ? "中性「本地初判」+ 不作最终结论 + 模型评估中；中文主题匹配后相关度显著上升"
        : "蓝色标题「初判」+ 来源「初判」重复；中文主题未匹配导致相关度 0%、可跳过"
    });
    if (errors.length) console.warn("hud pending errors:", errors);
    await context.close();
  }

  // 未配置 Key
  {
    const { context, page } = await openHud({
      store: {
        "rs.settings": { consentVersion: 1, apiKey: "demo_key_placeholder", siteBlocklist: [] }
      },
      runtimeSendMessage: "nokey"
    });
    const name = isAfter ? "hud_no_key_guide_dark_1200.png" : "hud_no_key_dark_1200.png";
    await page.screenshot({ path: path.join(OUT_DIR, name) });
    entries.push({
      file: name,
      page: "hud",
      state: "后台返回 NO_KEY（未配置 API Key）",
      notes:
        VARIANT === "after"
          ? "错误态替换为引导卡：尚未配置 Key + 打开设置主按钮 + 隐私政策链接，不把初判当结论"
          : "保留「可以跳过（初判）」结论并在其上加红色错误条"
    });
    await context.close();
  }

  // 仅本地模式（新状态）
  if (isAfter) {
    const { context, page } = await openHud({
      store: {
        "rs.settings": {
          consentVersion: 1,
          apiKey: "demo_key_placeholder",
          siteBlocklist: [],
          privacyMode: "none"
        }
      },
      runtimeSendMessage: "pending"
    });
    await page.screenshot({ path: path.join(OUT_DIR, "hud_local_only_dark_1200.png") });
    entries.push({
      file: "hud_local_only_dark_1200.png",
      page: "hud",
      state: "隐私模式=不发送（仅本地初判）",
      notes: "仅本地模式：显示本地初判与「仅本地模式」标签，不发送任何模型请求"
    });
    await context.close();

    const consent = await openHud({
      store: { "rs.settings": { consentVersion: 0, siteBlocklist: [] } },
      runtimeSendMessage: "pending"
    });
    await consent.page.screenshot({ path: path.join(OUT_DIR, "hud_consent_guide_dark_1200.png") });
    entries.push({
      file: "hud_consent_guide_dark_1200.png",
      page: "hud",
      state: "未同意数据发送时触发浮层",
      notes: "显示首次同意引导卡与打开设置主按钮；不抽取内容、不发请求"
    });
    await consent.context.close();
  }
}

try {
  await captureOptions();
  await capturePopup();
  await captureHud();
  fs.writeFileSync(
    path.join(OUT_DIR, "manifest.json"),
    JSON.stringify(
      {
        variant: VARIANT,
        root: ROOT,
        extensionVersion: MANIFEST.version,
        capturedAt: new Date().toISOString(),
        method:
          "真实 Google Chrome（Playwright headless）渲染扩展页面 HTML/CSS/JS；chrome.* 使用本地模拟层注入，状态通过 store/hudState 显式给出；未访问网络、未调用真实 API、未使用真实 Key。HUD 通过本地 HTTP 夹具页按注入清单加载内容脚本。",
        entries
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
