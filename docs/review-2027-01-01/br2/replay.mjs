#!/usr/bin/env node
/**
 * BR-2 交互回放断言（规范 §2）。
 *
 *   node docs/review-2027-01-01/br2/replay.mjs
 *
 * 在真实 Google Chrome（Playwright）里驱动 HUD：
 * - 展开/收起（点角标、Esc）：页面内容元素 bbox 变化 ≤0.5px；Esc 后焦点还原到角标
 * - 暂停菜单开合：已有元素 bbox 变化 ≤0.5px；菜单为 absolute 浮层、DOM 无新增占位元素；
 *   点击路径上 elementFromPoint 仍命中 HUD 宿主；Esc 焦点回到暂停按钮
 * - 拖拽卡片头部与角标：拖拽过程中/结束后卡片内部相对 bbox 变化 ≤0.5px、页面内容 bbox 不变、
 *   无新增占位元素、拖拽路径上 elementFromPoint 仍命中 HUD 宿主；角标拖拽不会误触展开
 * - 暂停后撤销提示：fixed 不占位、页面 bbox 不变、可点撤销恢复
 *
 * 输出 docs/review-2027-01-01/br2/replay.json。
 */
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import assert from "node:assert/strict";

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

const ARTICLE_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>浏览器扩展的 Service Worker 生命周期与状态持久化</title>
<style>
 body{margin:0;font-family:sans-serif;background:#fff;color:#1f2328}
 article{max-width:760px;margin:0 auto;padding:32px 24px 160px;line-height:1.75;font-size:16px}
 h1{font-size:28px}p{margin:12px 0}code{background:#f1f3f5;padding:1px 5px;border-radius:4px}
</style></head><body><article>
<h1>浏览器扩展的 Service Worker 生命周期与状态持久化</h1>
<p>很多开发者第一次写 Manifest V3 扩展时，会下意识地把状态放在模块级变量里。这个习惯在网页 Service Worker 里已经不成立，在扩展的 Service Worker 里同样不成立：Chrome 会在空闲约 30 秒后终止后台脚本。</p>
<h2>事件监听必须顶层同步注册</h2>
<p>浏览器扩展后台脚本被事件唤醒时，只有在顶层同步注册的监听器才来得及接收这次事件。</p>
<h2>周期性任务用 alarms，不要用 setInterval</h2>
<p>浏览器扩展的 Service Worker 不适合用 setInterval 保活。Chrome 从 120 版本起允许 chrome.alarms 设置最短 30 秒的周期。</p>
<h2>测试后台终止</h2>
<p>在 chrome://extensions 打开扩展的 Service Worker 开发者工具，切到 Application 面板手动点击 Stop，然后再触发一次功能。</p>
<p>最后，读取页面数据属于处理用户数据，即使只在本地处理也必须向用户披露，并给用户一个只发送标题与摘要的开关。</p>
<h2>补充段落</h2>
<p>这是一段用于撑开页面高度的正文内容，确保浮层出现前后页面布局有可测量的元素。</p>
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
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ARTICLE_URL = `http://127.0.0.1:${server.address().port}/article.html`;

const browser = await chromium.launch({
  executablePath: CHROME_APP,
  headless: true,
  args: ["--no-first-run", "--no-default-browser-check"]
});

const MODEL_RESULT = {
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
};

const MOCK_CONFIG = {
  store: {
    "rs.settings": {
      consentVersion: 1,
      apiKey: "demo_key_placeholder",
      siteBlocklist: [],
      hudAutoCollapseMs: 0
    }
  },
  runtimeResult: { ok: true, result: MODEL_RESULT }
};

async function newPage() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1, colorScheme: "dark" });
  const page = await context.newPage();
  await page.addInitScript((raw) => {
    const cfg = JSON.parse(raw);
    const store = JSON.parse(JSON.stringify(cfg.store));
    const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    const listeners = { changed: [] };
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
      for (const fn of listeners.changed.slice()) {
        try {
          fn(changes, "local");
        } catch (e) {}
      }
    };
    window.chrome = {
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
            for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k];
          },
          async clear() {
            for (const k of Object.keys(store)) delete store[k];
          }
        },
        onChanged: {
          addListener: (fn) => listeners.changed.push(fn),
          removeListener: (fn) => {
            const i = listeners.changed.indexOf(fn);
            if (i >= 0) listeners.changed.splice(i, 1);
          }
        }
      },
      runtime: {
        getManifest: () => ({ version: "1.2.2" }),
        onMessage: { addListener: () => {}, removeListener: () => {} },
        sendMessage: (msg) => {
          if (msg && msg.type === "RS_EVALUATE") return Promise.resolve(clone(cfg.runtimeResult));
          return Promise.resolve(undefined);
        },
        getURL: (p) => p,
        openOptionsPage: () => {}
      },
      tabs: { query: async () => [], sendMessage: async () => undefined, reload: async () => {} },
      scripting: { executeScript: async () => [] },
      permissions: { contains: async () => false, request: async () => false, remove: async () => true, onAdded: { addListener: () => {} }, onRemoved: { addListener: () => {} } },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
      commands: { onCommand: { addListener: () => {} }, getAll: async () => [{ name: "toggle-panel", shortcut: "Alt+Shift+R" }] }
    };
  }, JSON.stringify(MOCK_CONFIG));
  await page.goto(ARTICLE_URL, { waitUntil: "load" });
  for (const rel of HUD_FILES) await page.addScriptTag({ path: path.join(ROOT, rel) });
  await page.waitForFunction(() => {
    const root = document.getElementById("read-or-skip-host")?.shadowRoot;
    return root && root.querySelector(".plabel")?.textContent === "值得读" && root.querySelector(".card")?.style.display === "block";
  });
  await page.waitForTimeout(250);
  // 真实统计交互过程中新增到 shadow root 的元素节点
  await page.evaluate(() => {
    const host = document.getElementById("read-or-skip-host");
    const root = host.shadowRoot;
    window.__mutAdded = [];
    window.__mutObs = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (n.nodeType === 1) window.__mutAdded.push(n);
        }
      }
    });
    window.__mutObs.observe(root, { childList: true, subtree: true });
    window.__resetMut = () => {
      window.__mutAdded = [];
    };
  });
  return { context, page };
}

/** 统计自上次 reset 以来新增元素：总数 + 其中真正占位的（非 fixed/absolute 浮层后代） */
async function addedStats(page) {
  return page.evaluate(() => {
    const list = window.__mutAdded || [];
    const nonOccupying = [];
    const occupying = [];
    for (const n of list) {
      if (!n.isConnected) continue;
      let cur = n;
      let floating = false;
      while (cur && cur.nodeType === 1) {
        const cs = getComputedStyle(cur);
        if (cs.position === "fixed" || cs.position === "absolute") {
          floating = true;
          break;
        }
        if (cur.classList && (cur.classList.contains("card") || cur.classList.contains("wrap") || cur.id === "read-or-skip-host")) {
          break;
        }
        cur = cur.parentElement;
      }
      (floating ? nonOccupying : occupying).push({
        tag: n.tagName,
        cls: typeof n.className === "string" ? n.className : "",
        text: (n.textContent || "").trim().slice(0, 20)
      });
    }
    return {
      added_elements_total: list.length,
      added_floating_elements: nonOccupying.length,
      added_occupying_elements: occupying.length,
      floating_samples: nonOccupying.map((x) => x.tag + (x.cls ? "." + x.cls.split(/\s+/).join(".") : "")),
      occupying_samples: occupying.map((x) => x.tag + (x.cls ? "." + x.cls.split(/\s+/).join(".") : ""))
    };
  });
}

/** 记录页面文章元素的绝对 bbox */
async function pageBoxes(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("article h1, article h2, article p")].map((el, i) => {
      const r = el.getBoundingClientRect();
      return { key: el.tagName + "#" + i, x: r.left, y: r.top, w: r.width, h: r.height };
    })
  );
}

/** 记录卡片内部元素的相对 bbox（相对 card 左上角） */
async function cardRelativeBoxes(page) {
  return page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    const card = root.querySelector(".card");
    const base = card.getBoundingClientRect();
    const out = [];
    const walk = (el, idx) => {
      if (el.closest("[data-pausemenu]") || el === card) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      const act = el.getAttribute && el.getAttribute("data-act");
      out.push({
        key: (el.tagName || el.nodeName) + (act ? "[" + act + "]" : "") + "#" + idx,
        x: r.left - base.left,
        y: r.top - base.top,
        w: r.width,
        h: r.height
      });
      [...el.children].forEach((c, i) => walk(c, idx + "-" + i));
    };
    [...card.children].forEach((c, i) => walk(c, String(i)));
    return out;
  });
}

function maxDelta(a, b) {
  const mapB = new Map(b.map((x) => [x.key, x]));
  let max = 0;
  let missing = 0;
  for (const x of a) {
    const y = mapB.get(x.key);
    if (!y) {
      missing++;
      continue;
    }
    for (const k of ["x", "y", "w", "h"]) max = Math.max(max, Math.abs(x[k] - y[k]));
  }
  return { maxDelta: Math.round(max * 1000) / 1000, missing };
}

async function hostHit(page, x, y) {
  return page.evaluate(
    ({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return el ? { id: el.id || "", tag: el.tagName } : null;
    },
    { x, y }
  );
}

async function shadowInfo(page) {
  return page.evaluate(() => {
    const host = document.getElementById("read-or-skip-host");
    const root = host && host.shadowRoot;
    const card = root && root.querySelector(".card");
    const pill = root && root.querySelector(".pill");
    const ae = root && root.activeElement;
    const cr = card && card.getBoundingClientRect();
    const pr = pill && pill.getBoundingClientRect();
    return {
      cardDisplay: card && card.style.display,
      cardRect: cr ? { x: cr.left, y: cr.top, w: cr.width, h: cr.height } : null,
      pillDisplay: pill && pill.style.display,
      pillRect: pr && pr.width ? { x: pr.left, y: pr.top, w: pr.width, h: pr.height } : null,
      activeAct: ae && ae.getAttribute ? ae.getAttribute("data-act") : null,
      activeClass: ae && ae.className ? String(ae.className) : null,
      activeIsPill: !!ae && ae === pill,
      shadowElementCount: root ? root.querySelectorAll("*").length : 0,
      bodyChildrenBeforeHost: host ? host.previousElementSibling === null : null,
      hostCount: document.querySelectorAll("#read-or-skip-host").length,
      pageScrollHeight: document.documentElement.scrollHeight,
      pageWidth: document.documentElement.scrollWidth
    };
  });
}

async function center(page, selector, inCard = true) {
  return page.evaluate(
    ({ selector, inCard }) => {
      const root = document.getElementById("read-or-skip-host").shadowRoot;
      const el = root.querySelector(selector);
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, rect: { x: r.left, y: r.top, w: r.width, h: r.height } };
    },
    { selector, inCard }
  );
}

const report = {
  sourceCommit: (() => {
    try {
      return execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8" }).trim();
    } catch (e) {
      return "";
    }
  })(),
  startedAt: new Date().toISOString(),
  assertions: {},
  scenarios: {}
};

/** 场景 1：展开 / 收起 / Esc 焦点还原 */
{
  const { context, page } = await newPage();
  const pageBefore = await pageBoxes(page);
  const beforeInfo = await shadowInfo(page);
  await page.evaluate(() => window.__resetMut());

  // 1) 收起卡片（真实鼠标点击收起按钮）
  const collapse = await center(page, '[data-act="collapse"]');
  await page.mouse.click(collapse.x, collapse.y);
  await page.waitForFunction(() => document.getElementById("read-or-skip-host").shadowRoot.querySelector(".card").style.display === "none");
  const pageCollapsed = await pageBoxes(page);
  const dCollapse = maxDelta(pageBefore, pageCollapsed);

  // 2) 点角标展开 → 焦点进入卡片
  const pill = await center(page, ".pill");
  const pillHitBefore = await hostHit(page, pill.x, pill.y);
  await page.mouse.click(pill.x, pill.y);
  await page.waitForFunction(() => document.getElementById("read-or-skip-host").shadowRoot.querySelector(".card").style.display === "block");
  await page.waitForTimeout(80);
  const expandedInfo = await shadowInfo(page);
  const pageExpanded = await pageBoxes(page);
  const dExpand = maxDelta(pageBefore, pageExpanded);

  // 3) Esc 收起并还原焦点到角标
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.getElementById("read-or-skip-host").shadowRoot.querySelector(".card").style.display === "none");
  await page.waitForTimeout(80);
  const escInfo = await shadowInfo(page);
  const pageEsc = await pageBoxes(page);
  const dEsc = maxDelta(pageBefore, pageEsc);
  const pillHitAfter = await hostHit(page, pill.x, pill.y);
  const expandAdded = await addedStats(page);

  report.scenarios.expandCollapse = {
    page_bbox_max_delta_after_collapse_px: dCollapse.maxDelta,
    page_bbox_max_delta_after_expand_px: dExpand.maxDelta,
    page_bbox_max_delta_after_esc_px: dEsc.maxDelta,
    focus_entered_card_on_expand: expandedInfo.activeAct === "collapse",
    focus_restored_to_pill_on_esc: escInfo.activeIsPill === true,
    elementFromPoint_pill_center_before: pillHitBefore,
    elementFromPoint_pill_center_after_esc: pillHitAfter,
    new_elements_added: expandAdded.added_elements_total,
    new_placeholders: expandAdded.added_occupying_elements,
    added_detail: expandAdded,
    before: beforeInfo,
    after: escInfo
  };
  assert.ok(dCollapse.maxDelta <= 0.5, "收起后页面 bbox 变化 " + dCollapse.maxDelta);
  assert.ok(dExpand.maxDelta <= 0.5, "展开后页面 bbox 变化 " + dExpand.maxDelta);
  assert.ok(dEsc.maxDelta <= 0.5, "Esc 后页面 bbox 变化 " + dEsc.maxDelta);
  assert.equal(expandAdded.added_occupying_elements, 0, "展开/收起过程中不应新增占位元素");
  assert.equal(expandedInfo.activeAct, "collapse", "展开后焦点应进入卡片");
  assert.equal(escInfo.activeIsPill, true, "Esc 收起后焦点应还原到角标");
  assert.equal(pillHitBefore && pillHitBefore.id, "read-or-skip-host");
  assert.equal(pillHitAfter && pillHitAfter.id, "read-or-skip-host");
  await context.close();
}

/** 场景 2：暂停菜单开合（绝对定位、无占位、焦点管理、点击外部） */
{
  const { context, page } = await newPage();
  const pageBefore = await pageBoxes(page);
  const cardBefore = await cardRelativeBoxes(page);
  const shadowBefore = (await shadowInfo(page)).shadowElementCount;
  const pause = await center(page, '[data-act="pause"]');
  const pauseHitBefore = await hostHit(page, pause.x, pause.y);

  await page.mouse.click(pause.x, pause.y);
  await page.waitForFunction(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    return root.querySelector("[data-pausemenu]").hidden === false;
  });
  await page.waitForTimeout(80);
  const menuState = await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    const menu = root.querySelector("[data-pausemenu]");
    const btn = root.querySelector('[data-act="pause"]');
    const cs = getComputedStyle(menu);
    const ae = root.activeElement;
    const first = menu.querySelector(".pitem");
    const r = menu.getBoundingClientRect();
    return {
      ariaExpanded: btn.getAttribute("aria-expanded"),
      position: cs.position,
      focusOnFirstItem: ae === first,
      menuRect: { x: r.left, y: r.top, w: r.width, h: r.height },
      firstItemCenter: (() => {
        const fr = first.getBoundingClientRect();
        return { x: fr.left + fr.width / 2, y: fr.top + fr.height / 2 };
      })()
    };
  });
  const pageAfterOpen = await pageBoxes(page);
  const cardAfterOpen = await cardRelativeBoxes(page);
  const shadowAfterOpen = (await shadowInfo(page)).shadowElementCount;
  const dPageOpen = maxDelta(pageBefore, pageAfterOpen);
  const dCardOpen = maxDelta(cardBefore, cardAfterOpen);
  const pauseHitAfter = await hostHit(page, pause.x, pause.y);
  const itemHit = await hostHit(page, menuState.firstItemCenter.x, menuState.firstItemCenter.y);

  // Esc 关闭菜单并还原焦点到暂停按钮（卡片保持展开）
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);
  const escMenu = await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    const menu = root.querySelector("[data-pausemenu]");
    const btn = root.querySelector('[data-act="pause"]');
    const card = root.querySelector(".card");
    return {
      menuHidden: menu.hidden,
      ariaExpanded: btn.getAttribute("aria-expanded"),
      focusOnPauseBtn: root.activeElement === btn,
      cardStillOpen: card.style.display === "block"
    };
  });
  const pageAfterEsc = await pageBoxes(page);
  const dPageEsc = maxDelta(pageBefore, pageAfterEsc);

  // 再开后点击外部应关闭
  await page.mouse.click(pause.x, pause.y);
  await page.waitForTimeout(60);
  await page.mouse.click(100, 100);
  await page.waitForTimeout(60);
  const outsideClosed = await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    return root.querySelector("[data-pausemenu]").hidden === true;
  });

  report.scenarios.pauseMenu = {
    menu_position: menuState.position,
    aria_expanded_when_open: menuState.ariaExpanded,
    focus_on_first_item: menuState.focusOnFirstItem,
    page_bbox_max_delta_open_px: dPageOpen.maxDelta,
    card_content_bbox_max_delta_open_px: dCardOpen.maxDelta,
    page_bbox_max_delta_after_esc_px: dPageEsc.maxDelta,
    new_elements_while_open: shadowAfterOpen - shadowBefore,
    elementFromPoint_pause_before: pauseHitBefore,
    elementFromPoint_pause_after: pauseHitAfter,
    elementFromPoint_menu_item: itemHit,
    esc_closes_menu_focus_back_to_pause_btn: escMenu.focusOnPauseBtn,
    esc_keeps_card_open: escMenu.cardStillOpen,
    outside_click_closes_menu: outsideClosed
  };
  assert.equal(menuState.position, "absolute");
  assert.equal(menuState.ariaExpanded, "true");
  assert.equal(menuState.focusOnFirstItem, true);
  assert.ok(dPageOpen.maxDelta <= 0.5, "菜单打开页面 bbox 变化 " + dPageOpen.maxDelta);
  assert.ok(dCardOpen.maxDelta <= 0.5, "菜单打开卡片内容 bbox 变化 " + dCardOpen.maxDelta);
  assert.ok(dPageEsc.maxDelta <= 0.5);
  assert.equal(shadowAfterOpen, shadowBefore, "打开菜单不应新增 DOM 节点（菜单已存在，仅切换 hidden）");
  assert.equal(pauseHitBefore.id, "read-or-skip-host");
  assert.equal(pauseHitAfter.id, "read-or-skip-host");
  assert.equal(itemHit.id, "read-or-skip-host");
  assert.equal(escMenu.menuHidden, true);
  assert.equal(escMenu.focusOnPauseBtn, true);
  assert.equal(escMenu.cardStillOpen, true);
  assert.equal(outsideClosed, true);
  await context.close();
}

/** 场景 3：拖拽卡片头部 + 角标 */
{
  const { context, page } = await newPage();
  const pageBefore = await pageBoxes(page);
  const cardBefore = await cardRelativeBoxes(page);
  const infoBefore = await shadowInfo(page);
  const head = await center(page, ".head");

  const target = { x: head.x - 90, y: head.y - 60 };
  const steps = 12;
  const pathHits = [];
  const relativeDeltasDuring = [];
  const shadowCountsDuring = [];
  const pageDeltaDuring = [];
  await page.mouse.move(head.x, head.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    const x = head.x + ((target.x - head.x) * i) / steps;
    const y = head.y + ((target.y - head.y) * i) / steps;
    await page.mouse.move(x, y);
    await page.waitForTimeout(12);
    const hit = await hostHit(page, x, y);
    pathHits.push(hit && hit.id);
    relativeDeltasDuring.push(maxDelta(cardBefore, await cardRelativeBoxes(page)).maxDelta);
    shadowCountsDuring.push((await shadowInfo(page)).shadowElementCount);
    pageDeltaDuring.push(maxDelta(pageBefore, await pageBoxes(page)).maxDelta);
  }
  await page.mouse.up();
  await page.waitForTimeout(120);
  const infoAfterDrag = await shadowInfo(page);
  const cardAfterDrag = await cardRelativeBoxes(page);
  const pageAfterDrag = await pageBoxes(page);
  const dCardDrag = maxDelta(cardBefore, cardAfterDrag);
  const dPageDrag = maxDelta(pageBefore, pageAfterDrag);
  const movedX = Math.round((infoAfterDrag.cardRect.x - infoBefore.cardRect.x) * 100) / 100;
  const movedY = Math.round((infoAfterDrag.cardRect.y - infoBefore.cardRect.y) * 100) / 100;
  const scrollSame = infoAfterDrag.pageScrollHeight === infoBefore.pageScrollHeight && infoAfterDrag.pageWidth === infoBefore.pageWidth;

  // 收起后拖拽角标：不应误触展开
  const collapse = await center(page, '[data-act="collapse"]');
  await page.mouse.click(collapse.x, collapse.y);
  await page.waitForFunction(() => document.getElementById("read-or-skip-host").shadowRoot.querySelector(".pill").style.display === "flex");
  const pillBefore = await center(page, ".pill");
  const pillPageBefore = await pageBoxes(page);
  const pillTarget = { x: pillBefore.x + 70, y: pillBefore.y - 45 };
  const pillPathHits = [];
  const pillShadowCounts = [];
  await page.mouse.move(pillBefore.x, pillBefore.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    const x = pillBefore.x + ((pillTarget.x - pillBefore.x) * i) / steps;
    const y = pillBefore.y + ((pillTarget.y - pillBefore.y) * i) / steps;
    await page.mouse.move(x, y);
    await page.waitForTimeout(12);
    const hit = await hostHit(page, x, y);
    pillPathHits.push(hit && hit.id);
    pillShadowCounts.push((await shadowInfo(page)).shadowElementCount);
  }
  await page.mouse.up();
  await page.waitForTimeout(160);
  const pillAfter = await shadowInfo(page);
  const pillPageAfter = await pageBoxes(page);
  const dPillPage = maxDelta(pillPageBefore, pillPageAfter);
  const pillMovedBy = {
    x: Math.round((pillAfter.pillRect.x - pillBefore.rect.x) * 100) / 100,
    y: Math.round((pillAfter.pillRect.y - pillBefore.rect.y) * 100) / 100
  };

  report.scenarios.drag = {
    card_drag_moved_by_px: { x: movedX, y: movedY },
    card_relative_bbox_max_delta_during_drag_px: Math.max(...relativeDeltasDuring),
    card_relative_bbox_max_delta_after_drag_px: dCardDrag.maxDelta,
    page_bbox_max_delta_during_drag_px: Math.max(...pageDeltaDuring),
    page_bbox_max_delta_after_drag_px: dPageDrag.maxDelta,
    new_elements_during_card_drag: Math.max(...shadowCountsDuring) - infoBefore.shadowElementCount,
    elementFromPoint_path_during_card_drag: [...new Set(pathHits)],
    page_scroll_size_unchanged: scrollSame,
    pill_drag_moved_by_px: pillMovedBy,
    page_bbox_max_delta_after_pill_drag_px: dPillPage.maxDelta,
    new_elements_during_pill_drag: Math.max(...pillShadowCounts) - pillAfter.shadowElementCount,
    elementFromPoint_path_during_pill_drag: [...new Set(pillPathHits)],
    pill_drag_did_not_expand_card: pillAfter.cardDisplay === "none" && pillAfter.pillDisplay === "flex"
  };
  assert.ok(Math.abs(movedX) > 20 && Math.abs(movedY) > 20, "卡片应随拖拽移动");
  assert.ok(Math.max(...relativeDeltasDuring) <= 0.5, "拖拽中卡片内部相对 bbox 漂移");
  assert.ok(dCardDrag.maxDelta <= 0.5, "拖拽后卡片内部相对 bbox 漂移");
  assert.equal(Math.max(...pageDeltaDuring), 0, "拖拽过程中页面 bbox 不应变化");
  assert.equal(dPageDrag.maxDelta, 0);
  assert.equal(Math.max(...shadowCountsDuring) - infoBefore.shadowElementCount, 0, "拖拽过程中不应新增元素");
  assert.ok(pathHits.every((id) => id === "read-or-skip-host"), "拖拽路径 elementFromPoint 应仍是 HUD 宿主");
  assert.equal(scrollSame, true);
  assert.ok(Math.abs(pillMovedBy.x) > 20 && Math.abs(pillMovedBy.y) > 20, "角标应可拖动");
  assert.equal(dPillPage.maxDelta, 0, "角标拖拽不应改变页面 bbox");
  assert.equal(Math.max(...pillShadowCounts) - pillAfter.shadowElementCount, 0);
  assert.ok(pillPathHits.every((id) => id === "read-or-skip-host"), "角标拖拽路径 elementFromPoint 应仍是 HUD 宿主");
  assert.equal(pillAfter.cardDisplay, "none", "拖拽角标后不得误触展开卡片");
  await context.close();
}

/** 场景 4：暂停后撤销提示（fixed 不占位、可撤销） */
{
  const { context, page } = await newPage();
  const pageBefore = await pageBoxes(page);
  const infoBefore = await shadowInfo(page);
  await page.evaluate(() => window.__resetMut());
  const pause = await center(page, '[data-act="pause"]');
  await page.mouse.click(pause.x, pause.y);
  await page.waitForTimeout(80);
  const item = await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    const el = root.querySelector('[data-pause="3600000"]');
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.click(item.x, item.y);
  await page.waitForFunction(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    const t = root.querySelector(".toast");
    return t && !t.hidden && t.textContent.includes("已暂停");
  });
  await page.waitForTimeout(120);
  const toastAdded = await addedStats(page);
  const toastState = await page.evaluate(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    const t = root.querySelector(".toast");
    const undo = t.querySelector("[data-act='undo']");
    const cs = getComputedStyle(t);
    const tr = t.getBoundingClientRect();
    const ur = undo.getBoundingClientRect();
    const host = document.getElementById("read-or-skip-host");
    const at = document.elementFromPoint(ur.left + ur.width / 2, ur.top + ur.height / 2);
    return {
      position: cs.position,
      text: t.textContent.trim(),
      undoCenter: { x: ur.left + ur.width / 2, y: ur.top + ur.height / 2 },
      undoHit: at && at.id,
      toastVisible: !t.hidden,
      wrapHidden: root.querySelector(".wrap").classList.contains("hidden")
    };
  });
  const pageAfterPause = await pageBoxes(page);
  const dPause = maxDelta(pageBefore, pageAfterPause);
  await page.mouse.click(toastState.undoCenter.x, toastState.undoCenter.y);
  await page.waitForFunction(() => {
    const root = document.getElementById("read-or-skip-host").shadowRoot;
    const t = root.querySelector(".toast");
    const wrap = root.querySelector(".wrap");
    return t.hidden === true && !wrap.classList.contains("hidden");
  });
  await page.waitForTimeout(80);
  const infoAfterUndo = await shadowInfo(page);
  const pageAfterUndo = await pageBoxes(page);
  const dUndo = maxDelta(pageBefore, pageAfterUndo);

  report.scenarios.undoToast = {
    toast_position: toastState.position,
    toast_text: toastState.text,
    page_bbox_max_delta_while_toast_shown_px: dPause.maxDelta,
    page_bbox_max_delta_after_undo_px: dUndo.maxDelta,
    elementFromPoint_undo_button: toastState.undoHit,
    undo_restored_hud: infoAfterUndo.cardDisplay === "block" && infoAfterUndo.hostCount === 1,
    new_elements_added: toastAdded.added_elements_total,
    new_placeholders: toastAdded.added_occupying_elements,
    added_detail: toastAdded
  };
  assert.equal(toastState.position, "fixed");
  assert.equal(toastAdded.added_occupying_elements, 0, "撤销提示新增元素必须全部位于 fixed 浮层内");
  assert.equal(toastState.undoHit, "read-or-skip-host", "撤销按钮应命中 HUD 宿主");
  assert.ok(dPause.maxDelta <= 0.5, "撤销提示不应推动页面");
  assert.ok(dUndo.maxDelta <= 0.5);
  assert.equal(infoAfterUndo.cardDisplay, "block", "撤销后浮层应恢复");
  await context.close();
}

report.finishedAt = new Date().toISOString();
report.passed = true;
fs.writeFileSync(path.join(HERE, "replay.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report.scenarios, null, 2));
console.log("\n交互回放断言全部通过 → replay.json");
await browser.close();
server.close();
