/**
 * BR-2 体验波次 2（suite 23）：把本轮修复的交互/可访问性/危险操作契约钉住。
 *
 * 只断言用户能感知的行为，不复制实现细节：
 * - HUD 角标 aria-label 随结论更新；展开焦点进入卡片；Esc 收起并还原焦点到角标
 * - 暂停菜单 aria-expanded / 焦点进首项 / 点击外部关闭；暂停后出现 5 秒可撤销提示
 * - 警告条只有一套图标、不再与理由重复同一句话
 * - 深浅双主题与浅色对比度令牌
 * - 设置页危险操作独立成区、按钮写明后果；主题删除按钮有可访问名称
 * - 搜索结果页失败态汇总给出失败数与重试入口
 */
import { describe, it } from "../harness/registry.mjs";
import * as a from "../harness/assert.mjs";
import { createEnv, loadContentScript, readFile, waitFor, sleep } from "../harness/env.mjs";

const LONG_CN = "这是一段用于测试的正文内容，长度足够让启发式打分认为它是一篇真实文章。".repeat(20);

function articleHtml() {
  return (
    "<!doctype html><html lang='zh-CN'><head><title>浏览器扩展开发实战：Service Worker 生命周期</title>" +
    "<meta name='description' content='摘要'></head><body><article><h1>浏览器扩展开发实战</h1><p>" +
    LONG_CN +
    "</p></article></body></html>"
  );
}

function modelResult(over = {}) {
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
      reason: "内容新且来源可信。",
      elapsedMs: 380,
      readingMinutes: 9,
      at: Date.now()
    },
    over
  );
}

function bootHud(url, chromeOpts = {}) {
  const store = Object.assign({}, chromeOpts.store || {});
  store["rs.settings"] = Object.assign(
    { consentVersion: 1, apiKey: "apikey_test", siteBlocklist: [], hudAutoCollapseMs: 0 },
    store["rs.settings"] || {}
  );
  const env = createEnv({
    url,
    html: articleHtml(),
    chromeOpts: Object.assign(
      { onRuntimeSendMessage: () => Promise.resolve({ ok: true, result: modelResult() }) },
      chromeOpts,
      { store }
    )
  });
  loadContentScript(env, 0);
  return env;
}

function shadow(env) {
  const host = env.doc.getElementById("read-or-skip-host");
  return host ? host.shadowRoot : null;
}

async function waitModel(env) {
  await waitFor(
    () => {
      const root = shadow(env);
      return !!root && root.querySelector(".plabel") && root.querySelector(".plabel").textContent === "值得读";
    },
    { label: "模型结论落地" }
  );
}

describe("BR-2 / HUD 可访问性与焦点", () => {
  it("角标 aria-label 包含当前结论与综合分，而不是固定文案", async () => {
    const env = bootHud("https://example.com/post/a");
    await waitModel(env);
    const root = shadow(env);
    const label = root.querySelector(".pill").getAttribute("aria-label");
    a.includes(label, "值得认真读");
    a.includes(label, "88%");
    a.includes(label, "按回车展开");
  });

  it("HUD 模型标签显示原始值；未配置 Key 标题不在正文重复；错误态标签不与虚线框重复", async () => {
    const env = bootHud("https://example.com/post/model");
    await waitModel(env);
    const root = shadow(env);
    a.equal(root.querySelector(".src").textContent, "jev-1.13.0", "模型名应按原始值显示");

    const nokey = bootHud("https://example.com/post/nokey2", {
      onRuntimeSendMessage: () =>
        Promise.resolve({ ok: false, error: { code: "NO_KEY", message: "尚未配置 TypeSafe API Key。" } })
    });
    await waitFor(() => shadow(nokey) && shadow(nokey).querySelector(".card.guide"), { label: "引导卡" });
    const guideText = shadow(nokey).querySelector(".card.guide").textContent;
    a.equal(guideText.split("尚未配置 TypeSafe API Key").length - 1, 1, "标题与正文不应重复同一句");

    const err = bootHud("https://example.com/post/timeout", {
      onRuntimeSendMessage: () =>
        Promise.resolve({ ok: false, error: { code: "TIMEOUT", message: "请求超时（1200ms）。" } })
    });
    await waitFor(() => shadow(err) && shadow(err).querySelector(".warn.err"), { label: "错误条" });
    const errRoot = shadow(err);
    a.equal(errRoot.querySelector(".src").textContent, "失败");
    const status = errRoot.querySelector(".evalstatus").textContent;
    a.includes(status, "模型评估未完成");
    a.notEqual(errRoot.querySelector(".src").textContent.trim(), status.trim());
  });

  it("错误态与仅本地模式的综合分进度线不显示填充（只留轨道）", async () => {
    const err = bootHud("https://example.com/post/timeout2", {
      onRuntimeSendMessage: () =>
        Promise.resolve({ ok: false, error: { code: "TIMEOUT", message: "请求超时（1200ms）。" } })
    });
    await waitFor(() => shadow(err) && shadow(err).querySelector(".warn.err"), { label: "错误条" });
    const errFill = shadow(err).querySelector(".scalefill");
    a.equal(errFill.style.width, "0%", "错误态不得显示综合分填充");

    const local = bootHud("https://example.com/post/local2", {
      store: { "rs.settings": { privacyMode: "none" } },
      onRuntimeSendMessage: () => new Promise(() => {})
    });
    await waitFor(() => shadow(local) && shadow(local).querySelector(".card.heuristic"), { label: "仅本地卡片" });
    const localFill = shadow(local).querySelector(".scalefill");
    a.equal(localFill.style.width, "0%", "仅本地模式不得显示综合分填充");
  });

  it("指标条填充元素设为块级，宽高生效（防止 inline span 塌成 0 宽）", () => {
    a.match(readFile("src/popup/popup.css"), /\.fill\s*\{[^}]*display:\s*block/);
    a.match(readFile("src/content/hud.js"), /\.fill\s*\{[^}]*display:\s*block/);
  });

  it("点角标展开时焦点进入卡片；Esc 收起并还原焦点到角标", async () => {
    const env = bootHud("https://example.com/post/focus");
    await waitModel(env);
    const root = shadow(env);
    // 先收起（模拟用户先看到角标）
    root.querySelector('[data-act="collapse"]').dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    a.equal(root.querySelector(".pill").style.display, "flex");

    root.querySelector(".pill").dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    a.equal(root.querySelector(".card").style.display, "block", "点击角标应展开卡片");
    a.equal(root.activeElement && root.activeElement.getAttribute("data-act"), "collapse", "展开后焦点应进入卡片首项");

    env.doc.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(20);
    a.equal(root.querySelector(".card").style.display, "none", "Esc 应收起卡片");
    a.equal(root.activeElement, root.querySelector(".pill"), "Esc 收起后焦点应还原到角标");
  });

  it("暂停菜单：aria-expanded 正确、焦点进入首项、点外部关闭、Esc 关闭并还原焦点", async () => {
    const env = bootHud("https://noisy.example.com/post/menu");
    await waitModel(env);
    const root = shadow(env);
    const pauseBtn = root.querySelector('[data-act="pause"]');
    const menu = root.querySelector("[data-pausemenu]");
    a.equal(pauseBtn.getAttribute("aria-expanded"), "false");
    a.equal(menu.hidden, true);

    pauseBtn.dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    a.equal(menu.hidden, false, "点暂停应展开菜单");
    a.equal(pauseBtn.getAttribute("aria-expanded"), "true");
    a.equal(root.activeElement && root.activeElement.getAttribute("data-pause"), "3600000", "焦点应进入菜单首项");

    env.doc.body.dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    a.equal(menu.hidden, true, "点击外部应关闭菜单");
    a.equal(pauseBtn.getAttribute("aria-expanded"), "false");

    pauseBtn.dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    a.equal(menu.hidden, false);
    env.doc.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(20);
    a.equal(menu.hidden, true, "Esc 应关闭菜单而不是收起卡片");
    a.equal(root.activeElement, pauseBtn, "Esc 关闭菜单后焦点应回到暂停按钮");
    a.equal(root.querySelector(".card").style.display, "block", "只关闭菜单，卡片保持展开");
  });

  it("暂停后出现 5 秒可撤销提示；点撤销恢复设置并重新显示卡片", async () => {
    const env = bootHud("https://noisy.example.com/post/undo");
    await waitModel(env);
    const root = shadow(env);
    root.querySelector('[data-act="pause"]').dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    root
      .querySelector('[data-pause="3600000"]')
      .dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));

    await waitFor(() => root.querySelector(".toast") && !root.querySelector(".toast").hidden, { label: "撤销提示出现" });
    a.includes(root.querySelector(".toast").textContent, "已暂停此站 1 小时");
    const undo = root.querySelector(".toast [data-act='undo']");
    a.ok(undo, "应有撤销按钮");
    undo.dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));

    await waitFor(
      () => {
        const s = env.chrome.__store["rs.settings"];
        return s && s.pausedSites && !s.pausedSites["noisy.example.com"];
      },
      { label: "撤销后移除暂停记录" }
    );
    a.notIncludes(root.querySelector(".wrap").className, "hidden", "撤销后浮层应重新出现");
  });

  it("警告条只用一套 SVG 图标，且不在理由行重复同一句话", async () => {
    const env = bootHud("https://example.com/post/dup", {
      onRuntimeSendMessage: () =>
        Promise.resolve({
          ok: true,
          result: modelResult({
            warning: "redundant",
            redundancy: 0.72,
            reason: "⚠️ 可能没有太多新信息：与你已掌握的内容高度重复。"
          })
        })
    });
    await waitModel(env);
    const root = shadow(env);
    const warn = root.querySelector(".warn");
    a.ok(warn, "应有警告条");
    a.notIncludes(warn.textContent, "⚠️", "警告条不应再带 emoji");
    a.ok(warn.querySelector("svg"), "警告条应有 SVG 图标");
    const reason = root.querySelector(".reason");
    a.equal(reason ? reason.textContent.trim() : "", "", "与警告条重复的理由行应隐藏");
  });
});

describe("BR-2 / 深浅双主题与令牌", () => {
  it("popup 与 HUD 都声明了 prefers-color-scheme: light 浅色覆盖", () => {
    a.includes(readFile("src/popup/popup.css"), "prefers-color-scheme: light");
    a.includes(readFile("src/content/hud.js"), "prefers-color-scheme: light");
  });

  it("主按钮使用满足 4.5:1 的实心强调色令牌（--rs-accent-solid）", () => {
    for (const rel of ["src/popup/popup.css", "src/options/options.css", "src/content/hud.js"]) {
      const css = readFile(rel);
      a.includes(css, "--rs-accent-solid: #2563EB", rel + " 应定义 --rs-accent-solid");
    }
    a.includes(readFile("src/popup/popup.css"), "background: var(--rs-accent-solid)");
    a.includes(readFile("src/options/options.css"), "background: var(--rs-accent-solid)");
    a.includes(readFile("src/content/hud.js"), "background: var(--rs-accent-solid)");
  });

  it("浅色主题的控件边框与语义文字令牌满足 3:1 / 4.5:1", () => {
    // 复算浅色主题最关键的几项：值来自 CSS 浅色覆盖块
    const hdr = readFile("src/options/options.css");
    const light = hdr.slice(hdr.indexOf("prefers-color-scheme: light"));
    a.includes(light, "--rs-read: rgb(4 120 87)");
    a.includes(light, "--rs-skim: rgb(146 64 14)");
    a.includes(light, "--rs-border-ctl: rgb(107 114 128)");
    a.includes(light, "--rs-danger: rgb(192 38 63)", "浅色危险色需深到在 tint 背景上仍 ≥4.5:1");
  });
});

describe("BR-2 / 设置页危险操作与可访问名称", () => {
  function bootOptions(store) {
    const html = readFile("src/options/options.html");
    const env = createEnv({
      url: "https://read-or-skip.test/src/options/options.html",
      html,
      chromeOpts: { store: Object.assign({}, store) }
    });
    for (const m of html.matchAll(/<script src="([^"]+)"\s*>/g)) {
      if (/lib\/config\.js$/.test(m[1])) continue;
      const rel = m[1].startsWith("../") ? "src/" + m[1].slice(3) : "src/options/" + m[1];
      env.win.eval(readFile(rel));
    }
    return env;
  }

  it("危险操作独立成区，按钮写明后果", async () => {
    const env = bootOptions({ "rs.settings": { consentVersion: 1, apiKey: "apikey_x" } });
    await waitFor(() => env.doc.getElementById("ver").textContent.length > 0, { label: "设置页就绪" });
    const panel = env.doc.getElementById("dangerPanel");
    a.ok(panel, "应有独立危险操作区");
    a.equal(panel.contains(env.doc.getElementById("clearCache")), true);
    a.equal(panel.contains(env.doc.getElementById("resetSettings")), true);
    a.includes(env.doc.getElementById("clearCache").textContent, "条", "清空缓存按钮应写明条数");
    a.includes(env.doc.getElementById("resetSettings").textContent, "API Key", "恢复默认按钮应写明会清空 Key");
    a.equal(env.doc.getElementById("clearCache").closest(".danger-panel") !== null, true);
  });

  it("主题删除按钮有可访问名称，自动收起延迟改为预设档位", async () => {
    const env = bootOptions({ "rs.settings": { consentVersion: 1, topics: ["RAG 评测"] } });
    await waitFor(() => env.doc.getElementById("ver").textContent.length > 0, { label: "设置页就绪" });
    const del = env.doc.querySelector("#topicTags .tag button");
    a.ok(del, "应有主题删除按钮");
    a.includes(del.getAttribute("aria-label"), "移除主题 RAG 评测");
    a.ok(del.querySelector("svg"), "删除按钮应使用 SVG 图标而不是字符 ×");
    const select = env.doc.getElementById("autoCollapse");
    a.equal(select.tagName, "SELECT");
    const values = [...select.options].map((o) => o.value);
    a.deepEqual(values, ["5000", "9000", "30000", "0"]);
  });

  it("危险确认条的按钮（含取消）始终有 focus 焦点环", () => {
    a.match(readFile("src/options/options.css"), /\.confirmbar button:focus[\s\S]*outline:\s*2px solid var\(--rs-focus\)/);
  });
});

describe("BR-2 / 缓存字段与来源词表", () => {
  it("缓存白名单保留 elapsedMs 与 approximate，来源词表统一为 模型 / 缓存 / 本地初判 / 预判", async () => {
    const env = createEnv({});
    env.win.eval(readFile("src/lib/namespace.js"));
    env.win.eval(readFile("src/lib/constants.js"));
    env.win.eval(readFile("src/lib/storage.js"));
    env.win.eval(readFile("src/lib/heuristics.js"));
    const storage = readFile("src/lib/storage.js");
    a.includes(storage, 'elapsedMs: "num"');
    a.includes(storage, 'approximate: "bool"');
    a.deepEqual(env.win.RS.SOURCE_LABEL, {
      jev: "模型",
      cache: "缓存",
      heuristic: "本地初判",
      partial: "预判"
    });
  });
});

describe("BR-2 / 搜索结果页失败态", () => {
  const GOOGLE_HTML = `<!doctype html><html><body><div id="search">
    <div class="MjjYud"><a href="https://developer.chrome.com/docs/extensions"><h3>扩展开发官方文档：Service Worker 生命周期</h3></a>
      <div class="VwiC3b">这一条摘要的内容足够长，能通过脚本里的长度检查。</div></div>
    <div class="MjjYud"><a href="https://example.org/post"><h3>另一条搜索结果标题</h3></a>
      <div class="VwiC3b">另一条结果的摘要内容也足够长，能通过检查。</div></div>
  </div></body></html>`;

  it("全部失败时汇总条显示评估失败数量与重试按钮，点重试会重新请求", async () => {
    let calls = 0;
    const env = createEnv({
      url: "https://www.google.com/search?q=x",
      html: GOOGLE_HTML,
      chromeOpts: {
        store: { "rs.settings": { consentVersion: 1, apiKey: "apikey_test", annotateSerp: true } },
        onRuntimeSendMessage: () => {
          calls++;
          return Promise.resolve(
            calls === 1
              ? { ok: false, error: { code: "NO_KEY", message: "尚未配置 TypeSafe API Key。" } }
              : { ok: true, results: { "https://developer.chrome.com/docs/extensions": { verdict: "read", relevance: 90, credibility: 90 } } }
          );
        }
      }
    });
    loadContentScript(env, 1);
    await waitFor(() => {
      const bar = env.doc.getElementById("rs-serp-summary");
      return bar && bar.textContent.includes("评估失败 2");
    }, { label: "断失败态汇总" });
    const bar = env.doc.getElementById("rs-serp-summary");
    a.notIncludes(bar.textContent, "评估中", "失败后不应继续显示评估中");
    const retry = bar.querySelector("[data-rs-retry]");
    a.ok(retry, "应提供重试按钮");
    retry.dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    await waitFor(() => calls >= 2, { label: "重试重新请求" });
    await waitFor(() => {
      const b = env.doc.getElementById("rs-serp-summary");
      return b && b.textContent.includes("值得读 1");
    }, { label: "重试成功更新汇总" });
  });
});
