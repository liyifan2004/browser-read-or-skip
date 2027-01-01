#!/usr/bin/env node
/**
 * Read or Skip —— 审计截图取证脚本（只读产品代码，全部产物写入 docs/audit-2026-12-31/）。
 *
 * 运行方式（需要本机已安装 Google Chrome 与全局 playwright）：
 *   NODE_PATH=/opt/homebrew/lib/node_modules node tools/audit/capture.mjs
 *
 * 设计要点：
 * - 把仓库运行文件（白名单等价：manifest/icons/src，排除 src/lib/config.js）
 *   复制到临时目录作为「商店包等价物」加载，保证真实 API Key 绝不进入取证环境。
 * - Chrome 以 --headless=new 启动，加 --enable-unsafe-extension-debugging，
 *   通过 CDP Extensions.loadUnpacked 加载未打包扩展（品牌 Chrome 已忽略 --load-extension）。
 * - 所有外部请求走本地「黑洞代理」（127.0.0.1:9339 只接受连接不应答），
 *   永远不到达 api.typesafe.ai；127.0.0.1 / localhost / www.google.com 直连本地夹具服务。
 * - 页面夹具全部由本地 HTTP/HTTPS 服务提供；SERP 夹具通过 host-resolver 映射到 www.google.com。
 * - 弹窗在标签页中按 372px 视口渲染 popup.html（与 action popup 的 body 宽度一致）。
 *   为了让弹窗能指向指定标签页，用 addInitScript 接管 chrome.tabs.query / sendMessage
 *   （仅用于把消息路由到唯一的真实内容脚本标签页；界面与消息协议本身未经改动）。
 */
import { createRequire } from "node:module";
import { spawn, execSync } from "node:child_process";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

function loadPlaywright() {
  const candidates = [
    "playwright",
    "/opt/homebrew/lib/node_modules/playwright",
    "/usr/local/lib/node_modules/playwright",
  ];
  for (const c of candidates) {
    try {
      const req = createRequire(path.join(process.cwd(), "noop.js"));
      return req(c);
    } catch (e) {
      /* try next */
    }
  }
  throw new Error("未找到 playwright，请用 NODE_PATH 指向全局 node_modules 后重跑");
}

const { chromium } = loadPlaywright();
const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..", "..");
const OUT_DIR = path.join(ROOT, "docs", "audit-2026-12-31");
const SHOT_DIR = path.join(OUT_DIR, "screenshots");
const TMP = path.join(requireTmp(), "rs-audit-" + process.pid);
const EXT_COPY = path.join(TMP, "ext");
const PROFILE = path.join(TMP, "profile");
const CHROME_APP = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CDP_PORT = 9444;
const HTTP_PORT = 8765;
const HTTPS_PORT = 8766;
const BLACKHOLE_PORT = 9339;

function requireTmp() {
  return fs.existsSync("/tmp") ? "/tmp" : path.dirname(OUT_DIR);
}

fs.mkdirSync(SHOT_DIR, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

/* ------------------------------------------------------------------ 扩展副本（商店包等价） */
function copyStoreEquivalentExtension() {
  fs.rmSync(EXT_COPY, { recursive: true, force: true });
  fs.mkdirSync(EXT_COPY, { recursive: true });
  const top = ["manifest.json", "README.md", "LICENSE"];
  for (const f of top) {
    if (fs.existsSync(path.join(ROOT, f))) fs.copyFileSync(path.join(ROOT, f), path.join(EXT_COPY, f));
  }
  const copyDir = (rel) => {
    const src = path.join(ROOT, rel);
    const dst = path.join(EXT_COPY, rel);
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const childRel = `${rel}/${entry.name}`;
      if (childRel === "src/lib/config.js") continue; // 与 tools/pack.mjs 的 NEVER_SHIP 一致
      if (entry.isDirectory()) copyDir(childRel);
      else if (entry.isFile()) fs.copyFileSync(path.join(ROOT, childRel), path.join(EXT_COPY, childRel));
    }
  };
  copyDir("src");
  copyDir("icons");
}

/* ------------------------------------------------------------------ 夹具页面 */
const ARTICLE_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="description" content="从 Service Worker 生命周期出发，讲清楚 MV3 扩展为什么必须把状态写进 chrome.storage。">
<title>浏览器扩展的 Service Worker 生命周期与状态持久化</title>
<style>
  body { margin: 0; font-family: -apple-system, "PingFang SC", sans-serif; background: #fff; color: #1f2328; }
  article { max-width: 760px; margin: 0 auto; padding: 32px 24px 120px; line-height: 1.75; font-size: 16px; }
  h1 { font-size: 28px; line-height: 1.3; } h2 { font-size: 20px; margin-top: 28px; }
  p { margin: 12px 0; } code { background: #f1f3f5; padding: 1px 5px; border-radius: 4px; }
</style></head>
<body><article>
<h1>浏览器扩展的 Service Worker 生命周期与状态持久化</h1>
<p>很多开发者第一次写 Manifest V3 扩展时，会下意识地把状态放在模块级变量里。这个习惯在网页 Service Worker 里已经不成立，在扩展的 Service Worker 里同样不成立：Chrome 会在空闲约 30 秒后终止后台脚本，唤醒时顶层代码会重新执行，之前的全局变量全部丢失。</p>
<p>正确的做法是把需要跨唤醒保留的状态写进 <code>chrome.storage</code>。用户设置适合放在 <code>chrome.storage.sync</code> 或 <code>local</code>；一次会话内的临时状态可以放 <code>chrome.storage.session</code>，它只存在于内存，浏览器重启即清空。</p>
<h2>事件监听必须顶层同步注册</h2>
<p>后台脚本被事件唤醒时，只有在顶层同步注册的监听器才来得及接收这次事件。如果把 <code>chrome.runtime.onMessage.addListener</code> 放进异步回调里，冷启动后的第一条消息就可能丢失，表现为「功能时好时坏」。</p>
<p>另一个常见陷阱是消息通道：使用回调式 <code>sendResponse</code> 时必须从监听器返回字面量 <code>true</code>，否则通道会在异步应答前关闭，发送方永远等不到结果。使用 Promise 形式时则要确保每条路径都有应答，不能让异常把请求挂死。</p>
<h2>周期性任务用 alarms，不要用 setInterval</h2>
<p>扩展 Service Worker 不适合用 <code>setInterval</code> 保活。Chrome 从 120 版本起允许 <code>chrome.alarms</code> 设置最短 30 秒的周期，这正好与 Service Worker 的空闲终止窗口对齐。一次性延迟任务也应使用 alarms，因为 <code>setTimeout</code> 同样会随后台脚本终止而失效。</p>
<p>内容脚本与后台脚本之间的职责边界也值得强调：内容脚本运行在页面的隔离世界里，能够读取 DOM，但受同源策略限制；跨域请求交给后台脚本，由 <code>host_permissions</code> 授权目标域名。这样既绕开了页面 CORS 限制，也把密钥与网络逻辑集中在一处。</p>
<h2>测试后台终止</h2>
<p>在 chrome://extensions 打开扩展的 Service Worker 开发者工具，切到 Application 面板手动点击 Stop，然后再触发一次功能，确认扩展仍然正确工作。这一步是最低限度的生命周期验收：只要有一次状态依赖内存，停止后台后就会立刻暴露。</p>
<p>最后，读取页面数据属于处理用户数据，即使只在本地处理也必须向用户披露。把正文发送到远程模型之前，应在隐私政策与扩展界面里写清楚发送的内容、目的地与用途，并给用户一个只发送标题与摘要的开关。</p>
</article></body></html>`;

const PASSWORD_PAGE_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>登录 - 示例站点</title>
<style>body{font-family:sans-serif;padding:40px;background:#f5f5f5}.box{width:320px;margin:0 auto;background:#fff;padding:24px;border-radius:8px}</style></head>
<body><div class="box"><h1>登录</h1><p>请登录后继续。</p>
<input type="password" placeholder="密码"><button>登录</button></div></body></html>`;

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
  <div class="MjjYud"><a href="https://example-skip.com/ai-tools-2026"><h3>2026 年必装的 10 个 AI 浏览器插件，第 3 个太神了</h3></a>
    <div class="url">example-skip.com</div>
    <div class="VwiC3b">今天给大家盘点十款神器，限时优惠，点击链接立即领取会员大礼包，名额有限先到先得。</div></div>
  <div class="MjjYud"><a href="https://example-skip2.com/listicle"><h3>汇总：十个提升效率的浏览器小工具推荐</h3></a>
    <div class="url">example-skip2.com</div>
    <div class="VwiC3b">本文整理了十个常用的小工具，涵盖截图、翻译、笔记等方向，内容较为宽泛。</div></div>
</div></body></html>`;
};

const SERP_URLS = [
  "https://example-read.com/service-worker-lifecycle",
  "https://example-skim.com/mv3-migration-notes",
  "https://example-skip.com/ai-tools-2026",
  "https://example-skip2.com/listicle",
];

/* ------------------------------------------------------------------ 服务 */
const openSockets = new Set();
const blackhole = net.createServer((sock) => {
  openSockets.add(sock);
  sock.on("error", () => {});
  sock.on("close", () => openSockets.delete(sock));
});

const httpSrv = http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1");
  if (u.pathname === "/article.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(ARTICLE_HTML);
    return;
  }
  if (u.pathname === "/password") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(PASSWORD_PAGE_HTML);
    return;
  }
  if (u.pathname === "/slow") {
    // 永不应答：模拟内容脚本尚未注入的加载中标签页
    return;
  }
  res.writeHead(404, { "content-type": "text/plain" });
  res.end("not found");
});

let httpsSrv;
function makeCert() {
  const keyPath = path.join(TMP, "key.pem");
  const certPath = path.join(TMP, "cert.pem");
  execSync(
    `openssl req -x509 -newkey rsa:2048 -nodes -keyout "${keyPath}" -out "${certPath}" -days 2 -subj "/CN=www.google.com"`,
    { stdio: "ignore" }
  );
  return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
}
function startHttpsServer() {
  const cert = makeCert();
  httpsSrv = https.createServer(cert, (req, res) => {
    const u = new URL(req.url, "https://www.google.com");
    const theme = u.searchParams.get("theme") === "dark" ? "dark" : "light";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(SERP_HTML(theme));
  });
  return new Promise((r) => httpsSrv.listen(HTTPS_PORT, "127.0.0.1", r));
}

/* ------------------------------------------------------------------ Playwright / Chrome */
let browser;
let chromeProc;
let helper;
let extId;
const entries = [];
const failures = [];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function launchChrome() {
  chromeProc = spawn(
    CHROME_APP,
    [
      "--headless=new",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${PROFILE}`,
      "--enable-unsafe-extension-debugging",
      "--ignore-certificate-errors",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--lang=zh-CN",
      `--proxy-server=http://127.0.0.1:${BLACKHOLE_PORT}`,
      "--proxy-bypass-list=127.0.0.1;localhost;www.google.com",
      "--host-resolver-rules=MAP www.google.com 127.0.0.1",
      "about:blank",
    ],
    { stdio: "ignore" }
  );
  for (let i = 0; i < 150; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (r.ok) break;
    } catch (e) {
      /* retry */
    }
    await sleep(200);
  }
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  const cdp = await browser.newBrowserCDPSession();
  const res = await cdp.send("Extensions.loadUnpacked", { path: EXT_COPY });
  extId = res.id;
  const ctx = browser.contexts()[0];
  helper = await ctx.newPage();
  helper.on("console", () => {});
  await helper.setViewportSize({ width: 960, height: 800 });
  await helper.goto(`chrome-extension://${extId}/src/options/options.html`);
}

async function closeExtraPages(keep = []) {
  const ctx = browser.contexts()[0];
  for (const p of ctx.pages()) {
    if (p === helper) continue;
    if (keep.includes(p)) continue;
    try {
      await p.close({ runBeforeUnload: false });
    } catch (e) {
      /* ignore */
    }
  }
}

function pageResult(overrides = {}) {
  return Object.assign(
    {
      kind: "page",
      verdict: "read",
      relevance: 86,
      novelty: 74,
      credibility: 90,
      timelessness: 68,
      value: "high",
      valueKey: "high",
      contentType: "tutorial",
      contentTypeKey: "tutorial",
      reason: "内容新且来源可信。",
      source: "jev",
      model: "jev-latest",
      readingMinutes: 6,
      confidence: 0.92,
      lowConfidence: false,
      warning: null,
      redundancy: 0.18,
      at: Date.now(),
    },
    overrides
  );
}

function serpCache(now = Date.now()) {
  const r = (verdict, relevance, credibility, intentMatch) => ({
    kind: "serp",
    verdict,
    relevance,
    credibility,
    intentMatch,
    novelty: null,
    confidence: 0.86,
    partial: true,
    source: "jev",
    model: "jev-latest",
    usage: null,
    at: now,
    warning: intentMatch != null && intentMatch < 0.35 ? "intent" : null,
  });
  const map = {};
  const add = (u, result) => {
    map[u] = { at: now, title: "result", partial: true, result };
  };
  add(SERP_URLS[0], r("read", 92, 88, 0.9));
  add(SERP_URLS[1], r("skim", 70, 62, 0.7));
  add(SERP_URLS[2], r("skip", 28, 30, 0.2));
  add(SERP_URLS[3], r("skip", 40, 35, 0.45));
  return map;
}

async function seedStore(patch = {}) {
  await helper.evaluate(async (patch) => {
    await chrome.storage.local.clear();
    const base = Object.assign({}, RS.DEFAULT_SETTINGS, patch.settings || {});
    await chrome.storage.local.set({ "rs.settings": base });
    if (patch.cache) await chrome.storage.local.set({ "rs.cache": patch.cache });
    if (patch.stats) await chrome.storage.local.set({ "rs.stats": patch.stats });
  }, patch);
  await sleep(80);
}

async function measurePage(p) {
  return p.evaluate(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    bodyScrollWidth: document.body.scrollWidth,
    bodyScrollHeight: document.body.scrollHeight,
    bodyClientWidth: document.body.clientWidth,
    bodyClientHeight: document.body.clientHeight,
  }));
}

async function capture(p, filename, meta) {
  const fullPath = path.join(SHOT_DIR, filename);
  try {
    if (meta.fullPage !== false) await p.screenshot({ path: fullPath, fullPage: true });
    else await p.screenshot({ path: fullPath });
    let measurements = null;
    try {
      measurements = await measurePage(p);
    } catch (e) {
      /* ignore */
    }
    entries.push({
      file: `screenshots/${filename}`,
      page: meta.page,
      state: meta.state,
      theme: meta.theme,
      viewport: meta.viewport,
      trigger: meta.trigger,
      harness: !!meta.harness,
      notes: meta.notes || "",
      measurements,
    });
    console.log("  shot", filename);
  } catch (e) {
    failures.push({ file: filename, error: e.message, meta });
    console.log("  FAIL", filename, e.message);
  }
}

/* ------------------------------------------------------------------ Popup 取证 */
const POPUP_HARNESS = (cfg) => {
  const origQuery = chrome.tabs.query.bind(chrome.tabs);
  const origSend = chrome.tabs.sendMessage.bind(chrome.tabs);
  chrome.tabs.query = async () => {
    if (cfg.delayMs) await new Promise((r) => setTimeout(r, cfg.delayMs));
    return [{ id: -1, url: cfg.targetUrl, active: true, windowId: 1 }];
  };
  chrome.tabs.sendMessage = async (tabId, msg) => {
    if (cfg.mode === "error-sim") {
      return { ok: true, skipped: "error", error: cfg.errorText };
    }
    if (cfg.mode === "none") {
      throw new Error("Could not establish connection. Receiving end does not exist.");
    }
    if (tabId === -1) {
      const all = await origQuery({});
      for (const t of all) {
        try {
          const r = await origSend(t.id, msg);
          if (r) return r;
        } catch (e) {
          /* try next tab */
        }
      }
      throw new Error("Could not establish connection. Receiving end does not exist.");
    }
    return origSend(tabId, msg);
  };
};

async function openPopup({ theme = "dark", width = 372, harness = null, waitFor = "unsupported" }) {
  const ctx = browser.contexts()[0];
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width, height: 600 });
  await pop.emulateMedia({ colorScheme: theme });
  if (harness) await pop.addInitScript(POPUP_HARNESS, harness);
  await pop.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  if (waitFor === "loading") {
    await pop.waitForFunction(() => {
      const el = document.getElementById("loading");
      return el && !el.hidden;
    }, { timeout: 3000 });
  } else if (waitFor === "result") {
    await pop.waitForFunction(() => {
      const el = document.getElementById("card");
      return el && !el.hidden && document.getElementById("vlabel").textContent !== "—";
    }, { timeout: 6000 });
  } else {
    await pop.waitForFunction(() => {
      const el = document.getElementById("unsupported");
      const card = document.getElementById("card");
      const done = (el && !el.hidden) || (card && !card.hidden && !document.getElementById("verdictwrap").hidden);
      return done;
    }, { timeout: 6000 });
  }
  await sleep(150);
  return pop;
}

async function popupDual(metaBase, harnessFactory, waitFor) {
  for (const theme of ["dark", "light"]) {
    const pop = await openPopup({ theme, harness: harnessFactory(theme), waitFor });
    const text = (await pop.locator("body").innerText()).replace(/\s*\n+\s*/g, " | ");
    await capture(pop, `${metaBase.name}_${theme}_372.png`, {
      page: "popup",
      state: metaBase.state,
      theme,
      viewport: { width: 372, height: 600 },
      trigger: metaBase.trigger,
      harness: metaBase.harness,
      notes: (metaBase.notes || "") + " | 可见文字: " + text.slice(0, 220),
    });
    await pop.close();
  }
}

async function capturePopups() {
  console.log("== popup ==");
  const ARTICLE_URL = `http://127.0.0.1:${HTTP_PORT}/article.html`;

  // 1) loading
  await seedStore({
    settings: { apiKey: "apikey_TEST_DUMMY", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
    cache: {},
  });
  await popupDual(
    {
      name: "popup_loading",
      state: "loading（正在读取当前页面…）",
      trigger: "harness: chrome.tabs.query 延迟 5s 返回，稳定展示 loading 态",
      harness: true,
    },
    () => ({ targetUrl: ARTICLE_URL, mode: "none", delayMs: 5000 }),
    "loading"
  );

  // 2) result cached
  {
    await closeExtraPages();
    const ctx = browser.contexts()[0];
    await seedStore({
      settings: { apiKey: "apikey_TEST_DUMMY", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: { [ARTICLE_URL]: { at: Date.now(), title: "测试文章", partial: false, result: pageResult() } },
    });
    const target = await ctx.newPage();
    await target.setViewportSize({ width: 1200, height: 800 });
    await target.goto(ARTICLE_URL);
    await target.waitForFunction(() => {
      const h = document.getElementById("read-or-skip-host");
      return h && h.shadowRoot && h.shadowRoot.querySelector(".card") && h.shadowRoot.querySelector(".card").style.display === "block";
    }, { timeout: 6000 });
    await popupDual(
      {
        name: "popup_result_cached",
        state: "有结果态（缓存完整评估，verdict=read）",
        trigger: "真实内容脚本标签页（命中 rs.cache）+ harness 把 tabs.query/sendMessage 路由到该标签页",
        harness: true,
      },
      () => ({ targetUrl: ARTICLE_URL, mode: "broadcast" }),
      "result"
    );
    // 额外：点击「重新评估」后的禁用/评估中态
    {
      const pop = await openPopup({ theme: "dark", harness: { targetUrl: ARTICLE_URL, mode: "broadcast" }, waitFor: "result" });
      await pop.locator("#reeval").click();
      await sleep(200);
      await capture(pop, "popup_result_reeval-disabled_dark_372.png", {
        page: "popup",
        state: "有结果态 · 点击「重新评估」后（按钮禁用、评估中…）",
        theme: "dark",
        viewport: { width: 372, height: 600 },
        trigger: "真实点击按钮；RS_FORCE_REFRESH 发往真实 HUD，fetch 被黑洞代理挂起",
        harness: true,
        notes: "按钮 disabled + 文案变「评估中…」，900ms 后 window.close()",
      });
      await pop.close().catch(() => {});
    }
    await target.close();
  }

  // 3) result heuristic pending (dummy key, hanging proxy, timeout 8000)
  {
    await closeExtraPages();
    const ctx = browser.contexts()[0];
    await seedStore({
      settings: { apiKey: "apikey_TEST_DUMMY", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {}, timeoutMs: 8000 },
      cache: {},
    });
    const target = await ctx.newPage();
    await target.setViewportSize({ width: 1200, height: 800 });
    await target.goto(ARTICLE_URL);
    await target.waitForFunction(() => {
      const h = document.getElementById("read-or-skip-host");
      const l = h && h.shadowRoot && h.shadowRoot.querySelector(".plabel");
      return l && l.textContent === "初判";
    }, { timeout: 6000 });
    await popupDual(
      {
        name: "popup_result_heuristic-pending",
        state: "初判态（模型请求进行中，本地启发式结果）",
        trigger: "真实页面 + HUD 初判结果；API 请求被黑洞代理挂起，timeoutMs=8000",
        harness: true,
        notes: "弹窗直接展示「值得认真读（初判）」并显示发送中理由；无加载指示",
      },
      () => ({ targetUrl: ARTICLE_URL, mode: "broadcast" }),
      "result"
    );
    await target.close();
  }

  // 4) first-run heuristic + no key (apiKey empty)
  {
    await closeExtraPages();
    const ctx = browser.contexts()[0];
    await seedStore({
      settings: { apiKey: "", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: {},
    });
    const target = await ctx.newPage();
    await target.setViewportSize({ width: 1200, height: 800 });
    await target.goto(ARTICLE_URL);
    await target.waitForFunction(() => {
      const h = document.getElementById("read-or-skip-host");
      return h && h.shadowRoot && h.shadowRoot.querySelector(".warn.err");
    }, { timeout: 6000 });
    await popupDual(
      {
        name: "popup_firstrun_heuristic",
        state: "首次使用（未填 API Key）：弹窗仍展示初判结果，不提示缺 Key",
        trigger: "空白设置 + 真实页面（HUD 卡片出现 NO_KEY 错误条）",
        harness: true,
        notes: "弹窗不显示 HUD 的错误条；首屏无任何引导填写 Key 的入口，只有「重新评估」",
      },
      () => ({ targetUrl: ARTICLE_URL, mode: "broadcast" }),
      "result"
    );
    await target.close();
  }

  // 5) blocked
  {
    await closeExtraPages();
    const ctx = browser.contexts()[0];
    await seedStore({
      settings: { apiKey: "", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: ["127.0.0.1"], pausedSites: {} },
      cache: {},
    });
    const target = await ctx.newPage();
    await target.setViewportSize({ width: 1200, height: 800 });
    await target.goto(ARTICLE_URL);
    await sleep(900);
    await popupDual(
      {
        name: "popup_unsupported_blocked",
        state: "不可注入 / 跳过：站点已屏蔽（含解除屏蔽行）",
        trigger: "siteBlocklist 含 127.0.0.1 + 真实页面 HUD skipped=blocked",
        harness: true,
      },
      () => ({ targetUrl: ARTICLE_URL, mode: "broadcast" }),
      "unsupported"
    );
    await target.close();
  }

  // 6) paused
  {
    await closeExtraPages();
    const ctx = browser.contexts()[0];
    const until = Date.now() + 3600 * 1000;
    await seedStore({
      settings: { apiKey: "", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: { "127.0.0.1": until } },
      cache: {},
    });
    const target = await ctx.newPage();
    await target.setViewportSize({ width: 1200, height: 800 });
    await target.goto(ARTICLE_URL);
    await sleep(900);
    for (const theme of ["dark", "light"]) {
      const pop = await openPopup({ theme, harness: { targetUrl: ARTICLE_URL, mode: "broadcast" }, waitFor: "unsupported" });
      const text = (await pop.locator("body").innerText()).replace(/\s*\n+\s*/g, " | ");
      await capture(pop, `popup_unsupported_paused_${theme}_372.png`, {
        page: "popup",
        state: "不可注入 / 跳过：站点已暂停（含恢复评估行）",
        theme,
        viewport: { width: 372, height: 600 },
        trigger: "pausedSites 含 127.0.0.1（1 小时后到期）+ 真实 HUD skipped=blocked",
        harness: true,
        notes: "可见文字: " + text.slice(0, 220),
      });
      await pop.close();
    }
    await target.close();
  }

  // 7) serp
  {
    await closeExtraPages();
    const ctx = browser.contexts()[0];
    await seedStore({
      settings: { apiKey: "apikey_TEST_DUMMY", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: serpCache(),
    });
    const serpUrl = `https://www.google.com:${HTTPS_PORT}/search?q=manifest+service+worker&theme=light`;
    const target = await ctx.newPage();
    await target.setViewportSize({ width: 1200, height: 800 });
    await target.goto(serpUrl);
    await target.waitForFunction(() => document.querySelectorAll(".rs-serp-host").length >= 4, { timeout: 6000 });
    await sleep(800);
    await popupDual(
      {
        name: "popup_unsupported_serp",
        state: "跳过：搜索结果页（HUD 让位给 SERP 标注）",
        trigger: "本地夹具 Google 搜索结果页（真实内容脚本 hud 判定 skipped=serp）",
        harness: true,
      },
      () => ({ targetUrl: serpUrl, mode: "broadcast" }),
      "unsupported"
    );
    await target.close();
  }

  // 8) off (showHud false)
  {
    await closeExtraPages();
    const ctx = browser.contexts()[0];
    await seedStore({
      settings: { apiKey: "", showHud: false, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: {},
    });
    const target = await ctx.newPage();
    await target.setViewportSize({ width: 1200, height: 800 });
    await target.goto(ARTICLE_URL);
    await sleep(900);
    await popupDual(
      {
        name: "popup_unsupported_off",
        state: "跳过：浮层已关闭（showHud=false；开关处于关闭态）",
        trigger: "showHud=false + 真实内容脚本 skipped=off",
        harness: true,
      },
      () => ({ targetUrl: ARTICLE_URL, mode: "broadcast" }),
      "unsupported"
    );
    await target.close();
  }

  // 9) not-readable
  {
    await closeExtraPages();
    const ctx = browser.contexts()[0];
    await seedStore({
      settings: { apiKey: "", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: {},
    });
    const target = await ctx.newPage();
    await target.setViewportSize({ width: 1200, height: 800 });
    const pwUrl = `http://127.0.0.1:${HTTP_PORT}/password`;
    await target.goto(pwUrl);
    await sleep(900);
    await popupDual(
      {
        name: "popup_unsupported_not-readable",
        state: "跳过：不是可读页面（登录页表单）",
        trigger: "本地登录页夹具（含 password 输入框且正文 <1200 字）+ 真实 HUD skipped=not-readable",
        harness: true,
      },
      () => ({ targetUrl: pwUrl, mode: "broadcast" }),
      "unsupported"
    );
    await target.close();
  }

  // 10) internal page
  {
    await closeExtraPages();
    await seedStore({
      settings: { apiKey: "", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: {},
    });
    await popupDual(
      {
        name: "popup_unsupported_internal",
        state: "不可注入：浏览器内部页面（chrome://）",
        trigger: "harness: tabs.query 返回 chrome://version，sendMessage 抛无接收方",
        harness: true,
      },
      () => ({ targetUrl: "chrome://version", mode: "none" }),
      "unsupported"
    );
  }

  // 11) not ready (http page, content script not injected yet)
  {
    await closeExtraPages();
    const ctx = browser.contexts()[0];
    await seedStore({
      settings: { apiKey: "", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: {},
    });
    const target = await ctx.newPage();
    await target.setViewportSize({ width: 1200, height: 800 });
    const slowUrl = `http://127.0.0.1:${HTTP_PORT}/slow`;
    target.goto(slowUrl, { timeout: 0 }).catch(() => {});
    await sleep(600);
    await popupDual(
      {
        name: "popup_unsupported_not-ready",
        state: "不可注入：http 页面尚未注入内容脚本（页面还没就绪）",
        trigger: "本地 /slow 夹具（服务器不应答，标签页停在加载中）+ harness 路由到该 URL",
        harness: true,
      },
      () => ({ targetUrl: slowUrl, mode: "none" }),
      "unsupported"
    );
    await target.close().catch(() => {});
  }

  // 12) simulated HUD init error
  {
    await closeExtraPages();
    await seedStore({
      settings: { apiKey: "", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: {},
    });
    await popupDual(
      {
        name: "popup_unsupported_error",
        state: "HUD 启动失败（浮层没能启动）",
        trigger: "harness 模拟：RS_GET_HUD_STATE 返回 {ok:true, skipped:'error', error:'模拟存储读取失败'}（真实触发需 storage 异常，无法自然复现）",
        harness: true,
        notes: "界面真实渲染，消息响应为夹具注入",
      },
      () => ({ targetUrl: ARTICLE_URL, mode: "error-sim", errorText: "模拟存储读取失败" }),
      "unsupported"
    );
  }

  // 13) focus-visible & hover on result popup
  {
    await closeExtraPages();
    const ctx = browser.contexts()[0];
    await seedStore({
      settings: { apiKey: "apikey_TEST_DUMMY", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: { [ARTICLE_URL]: { at: Date.now(), title: "测试文章", partial: false, result: pageResult() } },
    });
    const target = await ctx.newPage();
    await target.setViewportSize({ width: 1200, height: 800 });
    await target.goto(ARTICLE_URL);
    await target.waitForFunction(() => {
      const h = document.getElementById("read-or-skip-host");
      return h && h.shadowRoot && h.shadowRoot.querySelector(".card") && h.shadowRoot.querySelector(".card").style.display === "block";
    }, { timeout: 6000 });

    const popF = await openPopup({ theme: "dark", harness: { targetUrl: ARTICLE_URL, mode: "broadcast" }, waitFor: "result" });
    await popF.keyboard.press("Tab");
    await sleep(100);
    await capture(popF, "popup_result_focus-visible_dark_372.png", {
      page: "popup",
      state: "有结果态 · 键盘焦点（:focus-visible）",
      theme: "dark",
      viewport: { width: 372, height: 600 },
      trigger: "真实按键 Tab（焦点落在齿轮按钮）",
      harness: true,
      notes: "焦点环 2px --rs-focus (#7FB0FF)；截图为 fullPage",
    });
    await popF.close();

    const popH = await openPopup({ theme: "dark", harness: { targetUrl: ARTICLE_URL, mode: "broadcast" }, waitFor: "result" });
    await popH.locator("#reeval").hover();
    await sleep(100);
    await capture(popH, "popup_result_hover_dark_372.png", {
      page: "popup",
      state: "有结果态 · hover 主按钮「重新评估」",
      theme: "dark",
      viewport: { width: 372, height: 600 },
      trigger: "真实鼠标悬停；.btn.primary:hover { filter: brightness(1.12) }",
      harness: true,
      notes: "hover 反馈仅亮度 +12%，无位移/描边变化",
    });
    await popH.close();
    await target.close();
  }
}

/* ------------------------------------------------------------------ HUD 取证 */
async function hudEval(page, fn) {
  return page.evaluate((src) => {
    const h = document.getElementById("read-or-skip-host");
    if (!h || !h.shadowRoot) return null;
    return new Function("root", "return (" + src + ")(root)")(h.shadowRoot);
  }, fn.toString());
}

async function captureHud() {
  console.log("== hud ==");
  const ctx = browser.contexts()[0];
  const ARTICLE_URL = `http://127.0.0.1:${HTTP_PORT}/article.html`;

  // cached result
  {
    await closeExtraPages();
    await seedStore({
      settings: { apiKey: "apikey_TEST_DUMMY", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: { [ARTICLE_URL]: { at: Date.now(), title: "测试文章", partial: false, result: pageResult() } },
    });
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(ARTICLE_URL);
    await page.waitForFunction(() => {
      const h = document.getElementById("read-or-skip-host");
      return h && h.shadowRoot && h.shadowRoot.querySelector(".card") && h.shadowRoot.querySelector(".card").style.display === "block";
    }, { timeout: 6000 });
    await sleep(500);
    await capture(page, "hud_card_result_dark_1200.png", {
      page: "content-hud",
      state: "页面浮层 · 展开卡片（模型结果，来自缓存）",
      theme: "dark（HUD 无浅色样式）",
      viewport: { width: 1200, height: 800 },
      trigger: "真实文章页 + rs.cache 种子结果；HUD 命中缓存自动展开",
      notes: "Shadow DOM，卡片宽 348px，右下角固定",
    });
    // collapse to pill
    await hudEval(page, (root) => root.querySelector('[data-act="collapse"]').click());
    await sleep(400);
    await capture(page, "hud_pill_result_dark_1200.png", {
      page: "content-hud",
      state: "页面浮层 · 收起角标（verdict=read + 综合分）",
      theme: "dark",
      viewport: { width: 1200, height: 800 },
      trigger: "点击卡片「收起」按钮",
    });
    // expand + pause menu
    await hudEval(page, (root) => root.querySelector(".pill").click());
    await sleep(300);
    await hudEval(page, (root) => root.querySelector('[data-act="pause"]').click());
    await sleep(200);
    await capture(page, "hud_card_pause-menu_dark_1200.png", {
      page: "content-hud",
      state: "页面浮层 · 展开「暂停」菜单",
      theme: "dark",
      viewport: { width: 1200, height: 800 },
      trigger: "点击卡片「暂停 ▾」按钮",
      notes: "菜单含 暂停1小时 / 暂停到今天结束 / 暂停7天 / 永久屏蔽此站",
    });
    // refresh disabled state
    await hudEval(page, (root) => root.querySelector('[data-act="refresh"]').click());
    await sleep(300);
    await capture(page, "hud_card_refresh-disabled_dark_1200.png", {
      page: "content-hud",
      state: "页面浮层 · 点击「重新评估」后（按钮禁用、评估中…）",
      theme: "dark",
      viewport: { width: 1200, height: 800 },
      trigger: "点击「重新评估」触发 force 评估；fetch 被黑洞代理挂起",
      notes: "按钮 disabled，文案变「评估中…」",
    });
    await page.close();
  }

  // pending heuristic
  {
    await closeExtraPages();
    await seedStore({
      settings: { apiKey: "apikey_TEST_DUMMY", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {}, timeoutMs: 8000 },
      cache: {},
    });
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(ARTICLE_URL);
    await page.waitForFunction(() => {
      const h = document.getElementById("read-or-skip-host");
      const l = h && h.shadowRoot && h.shadowRoot.querySelector(".plabel");
      return l && l.textContent === "初判";
    }, { timeout: 6000 });
    await sleep(300);
    await capture(page, "hud_pill_pending_dark_1200.png", {
      page: "content-hud",
      state: "页面浮层 · 初判角标（模型请求进行中，脉冲动画）",
      theme: "dark",
      viewport: { width: 1200, height: 800 },
      trigger: "真实页面 + 空缓存 + API 请求被黑洞代理挂起（timeoutMs=8000）",
    });
    await hudEval(page, (root) => root.querySelector(".pill").click());
    await sleep(300);
    await capture(page, "hud_card_pending_dark_1200.png", {
      page: "content-hud",
      state: "页面浮层 · 初判展开卡片（本地启发式，模型请求进行中）",
      theme: "dark",
      viewport: { width: 1200, height: 800 },
      trigger: "初判态下点击角标展开",
      notes: "标题「初判」+ 来源标签「初判」+ 底部「本地 xms」；无加载进度指示",
    });
    await page.close();
  }

  // NO_KEY error
  {
    await closeExtraPages();
    await seedStore({
      settings: { apiKey: "", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: {},
    });
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(ARTICLE_URL);
    await page.waitForFunction(() => {
      const h = document.getElementById("read-or-skip-host");
      return h && h.shadowRoot && h.shadowRoot.querySelector(".warn.err");
    }, { timeout: 6000 });
    await sleep(400);
    await capture(page, "hud_card_error-nokey_dark_1200.png", {
      page: "content-hud",
      state: "页面浮层 · 判定失败：未配置 API Key（错误条 + 前往设置链接）",
      theme: "dark",
      viewport: { width: 1200, height: 800 },
      trigger: "apiKey 为空 + 真实文章页 → JevError NO_KEY；无任何网络请求",
      notes: "卡片保留本地启发式分数，来源标签变「失败」，错误条插入标题下方",
    });
    await page.close();
  }

  // timeout error
  {
    await closeExtraPages();
    await seedStore({
      settings: { apiKey: "apikey_TEST_DUMMY", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {}, timeoutMs: 1200 },
      cache: {},
    });
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(ARTICLE_URL);
    await page.waitForFunction(() => {
      const h = document.getElementById("read-or-skip-host");
      return h && h.shadowRoot && h.shadowRoot.querySelector(".warn.err");
    }, { timeout: 6000 });
    await sleep(300);
    await capture(page, "hud_card_error-timeout_dark_1200.png", {
      page: "content-hud",
      state: "页面浮层 · 判定失败：请求超时（错误条）",
      theme: "dark",
      viewport: { width: 1200, height: 800 },
      trigger: "timeoutMs=1200 + 黑洞代理挂起请求 → TIMEOUT 错误",
      notes: "错误条文案：请求超时（1200ms）。",
    });
    await page.close();
  }

  // warning redundant + low confidence
  {
    await closeExtraPages();
    const result = pageResult({
      verdict: "skim",
      relevance: 62,
      novelty: 28,
      credibility: 74,
      timelessness: 50,
      value: "medium",
      valueKey: "medium",
      warning: "redundant",
      redundancy: 0.82,
      reason: "⚠️ 可能没有太多新信息：与你已掌握的内容高度重复。",
      confidence: 0.9,
      lowConfidence: false,
    });
    await seedStore({
      settings: { apiKey: "apikey_TEST_DUMMY", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: { [ARTICLE_URL]: { at: Date.now(), title: "测试文章", partial: false, result } },
    });
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(ARTICLE_URL);
    await page.waitForFunction(() => {
      const h = document.getElementById("read-or-skip-host");
      return h && h.shadowRoot && h.shadowRoot.querySelector(".warn");
    }, { timeout: 6000 });
    await sleep(400);
    await capture(page, "hud_card_warning-redundant_dark_1200.png", {
      page: "content-hud",
      state: "页面浮层 · 警告态（可能没有太多新信息）",
      theme: "dark",
      viewport: { width: 1200, height: 800 },
      trigger: "rs.cache 种子结果 warning=redundant（redundancy 0.82）",
    });
    await page.close();
  }

  // focus-visible on HUD card button
  {
    await closeExtraPages();
    await seedStore({
      settings: { apiKey: "apikey_TEST_DUMMY", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: [], pausedSites: {} },
      cache: { [ARTICLE_URL]: { at: Date.now(), title: "测试文章", partial: false, result: pageResult() } },
    });
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto(ARTICLE_URL);
    await page.waitForFunction(() => {
      const h = document.getElementById("read-or-skip-host");
      return h && h.shadowRoot && h.shadowRoot.querySelector(".card") && h.shadowRoot.querySelector(".card").style.display === "block";
    }, { timeout: 6000 });
    await sleep(300);
    let focused = null;
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      await sleep(80);
      focused = await page.evaluate(() => {
        const h = document.getElementById("read-or-skip-host");
        const ae = h && h.shadowRoot && h.shadowRoot.activeElement;
        return ae ? { tag: ae.tagName, act: ae.getAttribute("data-act"), title: ae.getAttribute("title") } : null;
      });
      if (focused) break;
    }
    if (focused) {
      await capture(page, "hud_card_focus-visible_dark_1200.png", {
        page: "content-hud",
        state: "页面浮层 · 键盘焦点（:focus-visible）",
        theme: "dark",
        viewport: { width: 1200, height: 800 },
        trigger: "真实 Tab 键把焦点移入 Shadow DOM 内按钮",
        notes: "焦点元素: " + JSON.stringify(focused),
      });
    } else {
      failures.push({ file: "hud_card_focus-visible_dark_1200.png", error: "Tab 未能聚焦 Shadow DOM 内元素" });
    }
    await page.close();
  }
}

/* ------------------------------------------------------------------ Options 取证 */
async function reloadOptions(theme, width, height = 800) {
  await helper.setViewportSize({ width, height });
  await helper.emulateMedia({ colorScheme: theme });
  await helper.goto(`chrome-extension://${extId}/src/options/options.html`);
  await helper.waitForFunction(() => document.getElementById("ver") && document.getElementById("ver").textContent.length > 0, { timeout: 6000 });
  await sleep(250);
}

async function capturePanel(i, name, theme, meta) {
  const panel = helper.locator(".panel").nth(i);
  const file = `options_panel-${name}_${theme}_960.png`;
  const fullPath = path.join(SHOT_DIR, file);
  try {
    await panel.screenshot({ path: fullPath });
    entries.push({
      file: `screenshots/${file}`,
      page: "options",
      state: `设置面板：${meta.title}`,
      theme,
      viewport: { width: 960, height: 800 },
      trigger: "options.html，面板元素截图（不含固定底部保存条）",
      harness: false,
      notes: meta.notes || "",
      measurements: null,
    });
    console.log("  shot", file);
  } catch (e) {
    failures.push({ file, error: e.message });
    console.log("  FAIL", file, e.message);
  }
}

async function captureOptions() {
  console.log("== options ==");
  const PANELS = [
    { name: "connection", title: "模型连接（API Key / 模型 ID / 测试连接）" },
    { name: "topics", title: "当前关注主题（标签输入）" },
    { name: "hud", title: "页面浮层（开关 / 自动收起 / 隐私模式 / 摘录上限）" },
    { name: "serp", title: "搜索结果标注（开关 / 最多评估条数）" },
    { name: "blocklist", title: "跳过评估的站点 / 路径（多行文本域）" },
    { name: "advanced", title: "高级（超时 / 缓存 TTL / 最短正文 / 缓存上限）" },
    { name: "data", title: "用量与数据（统计网格 + 清空缓存 / 恢复默认设置）" },
  ];

  // first-run: empty key, zero stats
  await seedStore({
    settings: { apiKey: "", showHud: true, enabled: true, annotateSerp: true, siteBlocklist: undefined },
    cache: {},
  });
  // ensure default blocklist restored (undefined means omitted -> defaults fill, but stored object lacks key)
  await helper.evaluate(async () => {
    const s = (await chrome.storage.local.get("rs.settings"))["rs.settings"];
    delete s.siteBlocklist;
    delete s.topics;
    await chrome.storage.local.set({ "rs.settings": s });
    await chrome.storage.local.remove(["rs.cache", "rs.stats"]);
  });
  await reloadOptions("dark", 960);
  await capture(helper, "options_firstrun_empty-key_dark_960.png", {
    page: "options",
    state: "首次使用：未填 API Key、统计为 0、默认设置",
    theme: "dark",
    viewport: { width: 960, height: 800 },
    trigger: "清空 storage 后打开设置页（商店包等价物，无 config.js）",
    notes: "设置页不主动提示「尚未连接」，只有测试连接按钮可发现 Key 为空",
  });
  // test connection with empty key
  await helper.locator("#testBtn").click();
  await sleep(250);
  await capturePanel(0, "connection_test-empty-key", "dark", {
    title: "模型连接 · 点击「测试连接」且 Key 为空",
    notes: "内联错误：请先填写 API Key。",
  });
  await reloadOptions("light", 960);
  await capture(helper, "options_firstrun_empty-key_light_960.png", {
    page: "options",
    state: "首次使用：未填 API Key、统计为 0、默认设置",
    theme: "light",
    viewport: { width: 960, height: 800 },
    trigger: "同 dark 首次使用态",
  });

  // populated state
  const now = Date.now();
  const cachePopulated = {
    "http://127.0.0.1:8765/article.html": { at: now, title: "测试文章", partial: false, result: pageResult() },
    "https://example-skim.com/mv3-migration-notes": { at: now - 1000, title: "r", partial: true, result: serpCache(now)["https://example-skim.com/mv3-migration-notes"].result },
    "https://example-skip.com/ai-tools-2026": { at: now - 2000, title: "r", partial: true, result: serpCache(now)["https://example-skip.com/ai-tools-2026"].result },
  };
  const statsPopulated = {
    calls: 42,
    inputTokens: 84521,
    outputTokens: 1200,
    pages: 28,
    verdicts: { read: 9, skim: 11, skip: 8 },
    lastAt: now,
  };
  await seedStore({
    settings: {
      apiKey: "apikey_TEST_DUMMY_1234567890",
      model: "jev-latest",
      topics: ["AI / 大模型", "浏览器扩展开发", "前端工程"],
      showHud: true,
      enabled: true,
      annotateSerp: true,
      privacyMode: "full",
      hudAutoCollapseMs: 9000,
      excerptChars: 6000,
      serpMaxResults: 8,
      minTextLength: 400,
      timeoutMs: 8000,
      cacheTtlMs: 7 * 24 * 3600 * 1000,
      cacheLimit: 300,
      siteBlocklist: ["localhost", "127.0.0.1", "mail.google.com", "login.", "/login"],
      pausedSites: {},
    },
    cache: cachePopulated,
    stats: statsPopulated,
  });

  for (const theme of ["dark", "light"]) {
    await reloadOptions(theme, 960);
    await capture(helper, `options_full_${theme}_960.png`, {
      page: "options",
      state: "设置页完整页面（已填 Key、有统计与缓存）",
      theme,
      viewport: { width: 960, height: 800 },
      trigger: "options.html 真实渲染 fullPage",
      notes: "底部保存条为 position:fixed；fullPage 截图中固定条按首屏位置绘制，底部另有 viewport 截图",
    });
    for (let i = 0; i < PANELS.length; i++) {
      await capturePanel(i, PANELS[i].name, theme, PANELS[i]);
    }
  }

  for (const theme of ["dark", "light"]) {
    await reloadOptions(theme, 560);
    await capture(helper, `options_full_${theme}_560.png`, {
      page: "options",
      state: "设置页窄屏 560px（grid2 / statgrid 响应式折叠）",
      theme,
      viewport: { width: 560, height: 800 },
      trigger: "viewport 560px，options.css @media (max-width:640px)",
    });
  }

  // focus-visible, hover, savebar dirty/saved, test loading (960 dark)
  await reloadOptions("dark", 960);
  await helper.locator("#apiKey").focus();
  await sleep(150);
  await capturePanel(0, "connection_focus-input", "dark", {
    title: "模型连接 · API Key 输入框获焦",
    notes: "input:focus { border-color: accent; box-shadow: 0 0 0 3px rgba(59,130,246,.16) } + 全局 :focus-visible outline",
  });
  await helper.keyboard.press("Tab");
  await sleep(150);
  const activeId = await helper.evaluate(() => document.activeElement && document.activeElement.id);
  await capturePanel(0, "connection_focus-button", "dark", {
    title: "模型连接 · 键盘 Tab 到「显示」按钮（focus-visible）",
    notes: "当前焦点元素 id=" + activeId,
  });

  await helper.locator("#clearCache").hover();
  await sleep(150);
  await capturePanel(6, "data_hover-danger", "dark", {
    title: "用量与数据 · hover「清空缓存」（危险操作，无确认）",
    notes: "危险按钮仅 border/文字变 --rs-danger；hover 仅 brightness(1.2)",
  });

  // dirty savebar
  await helper.locator("#autoCollapse").fill("5000");
  await sleep(150);
  await helper.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await sleep(150);
  await capture(helper, "options_savebar-dirty_dark_960.png", {
    page: "options",
    state: "保存条：有未保存修改（「有未保存的修改 · Ctrl/Cmd + S 快速保存」）",
    theme: "dark",
    viewport: { width: 960, height: 800 },
    trigger: "修改自动收起延迟为 5000 触发 input 事件，滚到底部 viewport 截图",
    fullPage: false,
  });
  await helper.locator("#save").click();
  await sleep(400);
  await capture(helper, "options_savebar-saved_dark_960.png", {
    page: "options",
    state: "保存条：已保存并应用",
    theme: "dark",
    viewport: { width: 960, height: 800 },
    trigger: "点击「保存并应用」",
    fullPage: false,
  });

  // test connection loading state (dummy key, blackhole proxy)
  await helper.locator("#testBtn").click();
  await sleep(400);
  await capturePanel(0, "connection_testing", "dark", {
    title: "模型连接 · 测试连接中（按钮禁用、测试中…）",
    notes: "真实请求被黑洞代理挂起；testResult 显示「正在向 api.typesafe.ai 发送一次最小请求…」",
  });
  await reloadOptions("dark", 960); // 放弃挂起的测试请求
}

/* ------------------------------------------------------------------ SERP 取证 */
async function captureSerp() {
  console.log("== serp ==");
  const ctx = browser.contexts()[0];
  const baseSettings = {
    apiKey: "apikey_TEST_DUMMY",
    showHud: true,
    enabled: true,
    annotateSerp: true,
    serpMaxResults: 8,
    siteBlocklist: [],
    pausedSites: {},
    timeoutMs: 8000,
  };

  // results light & dark
  for (const theme of ["light", "dark"]) {
    await closeExtraPages();
    await seedStore({ settings: baseSettings, cache: serpCache() });
    const p = await ctx.newPage();
    await p.setViewportSize({ width: 1200, height: 800 });
    await p.goto(`https://www.google.com:${HTTPS_PORT}/search?q=manifest+service+worker&theme=${theme}`);
    await p.waitForFunction(() => document.querySelectorAll(".rs-serp-host").length >= 4, { timeout: 6000 });
    await p.waitForFunction(() => {
      const chips = [...document.querySelectorAll(".rs-serp-host")].map((h) => h.shadowRoot && h.shadowRoot.querySelector(".rs-serp-chip"));
      return chips.length >= 4 && chips.every((c) => c && c.textContent !== "…");
    }, { timeout: 6000 });
    await sleep(300);
    const chips = await p.evaluate(() =>
      [...document.querySelectorAll(".rs-serp-host")].map((h) => h.shadowRoot.querySelector(".rs-serp-chip").textContent)
    );
    await capture(p, `serp_results_${theme}_1200.png`, {
      page: "content-serp",
      state: `搜索结果页标注 · 已评估（4 条结果，${theme === "light" ? "浅色宿主页" : "深色宿主页"}）`,
      theme,
      viewport: { width: 1200, height: 800 },
      trigger: "本地 Google 结果页夹具（hosts 映射 www.google.com）+ rs.cache 种子 SERP 结果",
      notes: "徽章: " + chips.join(" / ") + "；汇总条位于结果列表顶部",
    });
    await p.close();
  }

  // pending
  {
    await closeExtraPages();
    await seedStore({ settings: baseSettings, cache: {} });
    const p = await ctx.newPage();
    await p.setViewportSize({ width: 1200, height: 800 });
    await p.goto(`https://www.google.com:${HTTPS_PORT}/search?q=manifest+service+worker&theme=light`);
    await p.waitForFunction(() => document.querySelectorAll(".rs-serp-host").length >= 4, { timeout: 6000 });
    await sleep(700);
    await capture(p, "serp_pending_light_1200.png", {
      page: "content-serp",
      state: "搜索结果页标注 · 评估中（4 条 pending 徽章「…」）",
      theme: "light",
      viewport: { width: 1200, height: 800 },
      trigger: "空缓存 + API 请求被黑洞代理挂起（timeoutMs=8000）",
      notes: "汇总条显示「评估中 4」",
    });
    await p.close();
  }

  // error (no key)
  {
    await closeExtraPages();
    await seedStore({ settings: Object.assign({}, baseSettings, { apiKey: "" }), cache: {} });
    const p = await ctx.newPage();
    await p.setViewportSize({ width: 1200, height: 800 });
    await p.goto(`https://www.google.com:${HTTPS_PORT}/search?q=manifest+service+worker&theme=light`);
    await p.waitForFunction(() => document.querySelectorAll(".rs-serp-host").length >= 4, { timeout: 6000 });
    await p.waitForFunction(() => {
      const chips = [...document.querySelectorAll(".rs-serp-host")].map((h) => h.shadowRoot && h.shadowRoot.querySelector(".rs-serp-chip"));
      return chips.length >= 4 && chips.every((c) => c && c.textContent === "未评估");
    }, { timeout: 6000 });
    await sleep(300);
    await capture(p, "serp_error_no-key_light_1200.png", {
      page: "content-serp",
      state: "搜索结果页标注 · 评估失败（徽章「未评估」，汇总条仍显示「评估中」）",
      theme: "light",
      viewport: { width: 1200, height: 800 },
      trigger: "apiKey 为空 → 每条结果 NO_KEY 错误，无网络请求",
      notes: "汇总条不会区分失败与进行中，计数停在「评估中 4」；错误原因只在 chip title 里",
    });
    await p.close();
  }
}

/* ------------------------------------------------------------------ 主流程 */
async function main() {
  console.log("tmp:", TMP);
  copyStoreEquivalentExtension();
  await new Promise((r) => httpSrv.listen(HTTP_PORT, "127.0.0.1", r));
  await startHttpsServer();
  await new Promise((r) => blackhole.listen(BLACKHOLE_PORT, "127.0.0.1", r));
  await launchChrome();
  console.log("extension id:", extId);

  try {
    await capturePopups();
  } catch (e) {
    failures.push({ stage: "popup", error: e.stack || e.message });
    console.error("popup stage error", e);
  }
  try {
    await captureOptions();
  } catch (e) {
    failures.push({ stage: "options", error: e.stack || e.message });
    console.error("options stage error", e);
  }
  try {
    await captureHud();
  } catch (e) {
    failures.push({ stage: "hud", error: e.stack || e.message });
    console.error("hud stage error", e);
  }
  try {
    await captureSerp();
  } catch (e) {
    failures.push({ stage: "serp", error: e.stack || e.message });
    console.error("serp stage error", e);
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    extension: {
      name: "Read or Skip — 值得读吗",
      version: JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8")).version,
      commit: execSync("git rev-parse HEAD", { cwd: ROOT }).toString().trim(),
      loadedFrom: "临时副本（与 tools/pack.mjs 白名单等价：manifest/icons/src，排除 src/lib/config.js）",
    },
    environment: {
      chrome: "/Applications/Google Chrome.app (headless=new + --enable-unsafe-extension-debugging + CDP Extensions.loadUnpacked)",
      playwright: "全局 playwright（NODE_PATH）",
      network: "所有外部请求经本地黑洞代理 127.0.0.1:9339（不应答），未访问 api.typesafe.ai",
      fixtures: {
        article: `http://127.0.0.1:${HTTP_PORT}/article.html`,
        password: `http://127.0.0.1:${HTTP_PORT}/password`,
        slow: `http://127.0.0.1:${HTTP_PORT}/slow`,
        serp: `https://www.google.com:${HTTPS_PORT}/search?q=...&theme=light|dark（本地 HTTPS 自签 + host-resolver 映射）`,
      },
    },
    method: {
      popup: "在标签页中渲染 popup.html，视口 372×600（body 固定宽度 372px）；不是浏览器工具栏中的原生 popup 窗口，但 CSS/JS 与实际 popup 相同。为把弹窗指向指定标签页，addInitScript 接管 chrome.tabs.query / chrome.tabs.sendMessage，将消息广播到唯一真实内容脚本标签页；界面与消息协议未改动。",
      hud: "真实内容脚本注入本地文章页（1200×800 视口），等待真实渲染后截图。HUD 只有深色令牌，浅色主题不适用。",
      options: "直接打开 chrome-extension://<id>/src/options/options.html；fullPage 或面板元素截图；底部保存条为 fixed。",
      serp: "本地 Google 结果页 DOM 夹具，匹配 engines.js 中 google 选择器；非真实 Google 页面。",
      api: "未调用真实外部 API：结果状态通过 rs.cache 种子数据渲染；加载/超时态通过黑洞代理挂起请求；NO_KEY 态不发请求。",
    },
    entries,
    failures,
    notCaptured: [
      {
        item: "popup 原生浏览器工具栏弹窗窗口",
        reason: "Playwright 无法点击浏览器工具栏 action 图标；改为同尺寸标签页渲染 popup.html（CSS 固定宽度 372px，界面一致）。",
      },
      {
        item: "HUD 浅色主题",
        reason: "产品未实现 HUD 浅色主题（src/content/hud.js 仅深色令牌），故无浅色截图。",
      },
      {
        item: "popup 浅色主题实际差异",
        reason: "src/popup/popup.css 注释声称跟随 prefers-color-scheme，但文件内没有浅色媒体查询；已按系统浅色偏好截取 popup_*_light_372.png，画面与深色完全一致。",
      },
      {
        item: "popup「浮层没能启动」真实触发",
        reason: "真实触发需要 chrome.storage 读取失败；已用消息夹具模拟 skipped=error 截取界面（见 popup_unsupported_error_*）。",
      },
      {
        item: "SERP 徽章悬停 title 提示",
        reason: "使用浏览器原生 title tooltip，不在页面渲染树中，页面截图无法捕获。",
      },
      {
        item: "真实 Google / 百度 / 必应等线上结果页",
        reason: "离线只读审计不发外部请求；使用本地 DOM 夹具验证注入与渲染。",
      },
      {
        item: "options 保存按钮 disabled 态",
        reason: "保存为瞬时异步（<50ms），稳定截图窗口过短；测试连接中按钮 disabled 态已截取（options_panel-connection_testing_dark_960.png）。",
      },
    ],
  };
  fs.writeFileSync(path.join(OUT_DIR, "screenshots", "manifest.json"), JSON.stringify(manifest, null, 2));
  // 同时写入 docs/audit-2026-12-31/screenshots/manifest.json；摘要打印
  console.log(`\n完成：${entries.length} 张截图，失败 ${failures.length} 项`);
  if (failures.length) console.log(JSON.stringify(failures, null, 2));

  try {
    await browser.close();
  } catch (e) {}
  try {
    chromeProc.kill();
  } catch (e) {}
  for (const s of openSockets) s.destroy();
  blackhole.close();
  httpSrv.close();
  httpsSrv.close();
}

main().catch((e) => {
  console.error(e);
  try {
    chromeProc && chromeProc.kill();
  } catch (err) {}
  process.exit(1);
});
