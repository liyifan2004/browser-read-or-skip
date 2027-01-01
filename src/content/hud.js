/**
 * Read or Skip —— 页面浮层（HUD）。
 *
 * 交互设计：
 *  - 页面加载后先出「初判」（毫秒级），模型结果到达后原地升级，不闪烁、不跳位。
 *  - 命中缓存或搜索结果预判时，几乎立刻给出结论。
 *  - 默认展开一览，超时后自动收成角标；焦点或指针在卡片上时不收起；角标可拖动、可点击展开。
 *  - 全部渲染在 Shadow DOM 内，不污染宿主页样式，也不被宿主页样式污染。
 *  - 快捷键由 chrome.commands 统一路由（经 RS_TOGGLE_PANEL 消息），本脚本不抢页面按键。
 */
(function (RS) {
  if (window !== window.top) return;
  if (window.__RS_HUD_LOADED__) return;
  window.__RS_HUD_LOADED__ = true;

  const HOST_ID = "read-or-skip-host";
  const POS_KEY = "rs.hud.pos";

  const S = {
    settings: null,
    page: null,
    result: null,
    host: null,
    shadow: null,
    wrap: null,
    pill: null,
    card: null,
    expanded: false,
    hidden: false,
    mounted: false,
    collapseTimer: 0,
    currentUrl: location.href,
    navGuard: 0,
    busy: false,
    localElapsed: 0,
    skipped: null,
    error: null,
    guide: null,
    evalError: null,
    hover: false,
    menuOpen: false,
    toastTimer: 0,
    dragMoved: false,
    focusViaKeyboard: false,
    bootAt: performance.now()
  };

  /* ================= 样式 ================= */
  /* 令牌与 popup / options 共用同一套 --rs-*；Shadow DOM 里 :root 不可达，落在 :host 上。 */

  const CSS = `
:host {
  all: initial;
  --rs-canvas: #0C0E13; --rs-surface: #15181E; --rs-surface-2: #1E222A; --rs-field: #0A0C10;
  --rs-border: #262B34; --rs-border-ctl: #5E6675; --rs-text: #EDEFF4; --rs-text-2: #9CA4B3;
  --rs-accent: #3B82F6; --rs-accent-solid: #2563EB; --rs-focus: #7FB0FF; --rs-read: #4ADE9E;
  --rs-skim: #F2C14E; --rs-skip: #A7B0BE; --rs-warn: #FBBF24; --rs-danger: #FD8A9B;
  --rs-pill-bg: rgba(18,20,26,.90);
  --rs-card-bg: rgba(21,24,30,.97);
  --rs-shadow: 0 18px 48px rgba(0,0,0,.55);
  --rs-menu-shadow: 0 12px 32px rgba(0,0,0,.5);
}
* { box-sizing: border-box; margin: 0; padding: 0; }
[hidden] { display: none !important; }
:focus-visible { outline: 2px solid var(--rs-focus); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  * { animation: none !important; transition: none !important; }
}
.sronly {
  position: absolute; width: 1px; height: 1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap;
}
.wrap {
  position: fixed; z-index: 2147483646;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB",
               "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif;
  font-size: 13px; line-height: 1.5; color: var(--rs-text);
  -webkit-font-smoothing: antialiased;
  transition: opacity .18s ease, transform .18s ease;
}
.wrap.dragging { transition: none; cursor: grabbing; }
.wrap.hidden { opacity: 0; pointer-events: none; transform: translateY(8px) scale(.98); }

/* ---------- 角标 ---------- */
.pill {
  display: flex; align-items: center; gap: 8px;
  height: 40px; padding: 0 16px 0 12px;
  border-radius: 999px; cursor: grab; user-select: none; touch-action: none;
  background: var(--rs-pill-bg);
  border: 1px solid var(--rs-border-ctl);
  box-shadow: 0 6px 24px rgba(0,0,0,.42);
  backdrop-filter: blur(14px) saturate(160%);
  -webkit-backdrop-filter: blur(14px) saturate(160%);
  transition: transform .16s cubic-bezier(.2,.8,.3,1), box-shadow .16s ease;
}
.pill:hover { transform: translateY(-2px); box-shadow: 0 12px 32px rgba(0,0,0,.5); }
.wrap.dragging .pill, .wrap.dragging .pill:hover { transform: none; box-shadow: 0 6px 24px rgba(0,0,0,.42); }
.pill .dot { width: 9px; height: 9px; border-radius: 50%; flex: none; box-shadow: 0 0 0 3px var(--glow); }
.pill .plabel { font-weight: 600; letter-spacing: .2px; white-space: nowrap; }
.pill .pscore { font-variant-numeric: tabular-nums; color: var(--rs-text-2); font-size: 12px; }
.pill .chev { opacity: .5; flex: none; }
.pill.pending .dot { animation: rs-pulse 1.1s ease-in-out infinite; }
@keyframes rs-pulse {
  0%,100% { box-shadow: 0 0 0 0 var(--glow); }
  50%     { box-shadow: 0 0 0 6px rgba(96,165,250,0); }
}
.wrap.fresh .pill { animation: rs-in .34s cubic-bezier(.2,.9,.3,1.1); }
@keyframes rs-in { from { transform: translateY(10px) scale(.94); opacity: 0; } to { transform: none; opacity: 1; } }

/* ---------- 卡片 ---------- */
.card {
  position: relative;
  width: 348px; max-width: calc(100vw - 24px); border-radius: 12px; overflow: hidden;
  background: var(--rs-card-bg);
  border: 1px solid var(--rs-border);
  box-shadow: var(--rs-shadow);
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  transform-origin: bottom right;
  animation: rs-card-in .2s cubic-bezier(.2,.9,.3,1);
}
@keyframes rs-card-in { from { transform: translateY(6px) scale(.97); opacity: 0; } to { transform: none; opacity: 1; } }

/* 顶栏：判定词 20px 是唯一第一视觉，综合分是右端的等宽数字 */
.head { display: flex; align-items: flex-start; gap: 12px; padding: 16px 16px 12px; cursor: grab; touch-action: none; }
.head:active { cursor: grabbing; }
.headtext { flex: 1; min-width: 0; }
.verdict { font-size: 20px; font-weight: 600; letter-spacing: .2px; color: var(--accent); display: flex; align-items: center; gap: 8px; line-height: 1.25; }
.verdict .src {
  font-size: 11.5px; font-weight: 600; color: var(--rs-text-2); border: 1px solid var(--rs-border-ctl);
  border-radius: 4px; padding: 1px 6px; letter-spacing: 0; white-space: nowrap;
}
.verdict .src.live { color: var(--rs-focus); border-color: var(--rs-accent); animation: rs-blink 1.5s ease-in-out infinite; }
@keyframes rs-blink { 0%,100% { opacity: 1 } 50% { opacity: .45 } }
.reason { font-size: 12.5px; color: var(--rs-text-2); margin-top: 4px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.score {
  flex: none; font-size: 13px; font-weight: 600; color: var(--rs-text-2);
  font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  padding-top: 4px;
}
.iconbtn {
  position: relative; flex: none; width: 28px; height: 28px; border-radius: 8px; border: 1px solid var(--rs-border-ctl);
  background: transparent; color: var(--rs-text-2); cursor: pointer; display: grid; place-items: center;
  transition: background .14s ease, color .14s ease;
}
.iconbtn::after { content: ""; position: absolute; inset: -8px; }
.iconbtn:hover { background: var(--rs-surface-2); color: var(--rs-text); }

/* 综合分刻度：同一像素位，真实数据替代装饰光条 */
.scale { height: 2px; background: var(--rs-border); }
.scalefill { display: block; height: 100%; width: 0; background: var(--accent);
  transition: width .55s cubic-bezier(.2,.8,.25,1); }

/* 警告 */
.warn {
  display: flex; align-items: flex-start; gap: 8px; margin: 12px 16px 0;
  padding: 8px 12px; border-radius: 8px;
  background: rgba(251,191,36,.10); border: 1px solid var(--rs-warn);
  color: var(--rs-warn); font-size: 12px; line-height: 1.45;
}
.warn.err { background: rgba(253,138,155,.10); border-color: var(--rs-danger); color: var(--rs-danger); }
.warn svg { flex: none; margin-top: 1px; }
.warn .fix { color: var(--rs-warn); text-decoration: underline; cursor: pointer; }
.warn.err .fix { color: var(--rs-danger); }

/* 初判层：中性/降权样式，与 20px 彩色最终结论明确分层 */
.card.heuristic .verdict { color: var(--rs-text-2); font-size: 15px; font-weight: 600; }
.card.heuristic .scalefill { background: var(--rs-border-ctl); }
.card.heuristic .score { color: var(--rs-text-2); font-weight: 500; }
.evalstatus {
  margin: 10px 16px 0; padding: 7px 10px; border-radius: 8px;
  border: 1px dashed var(--rs-border-ctl); font-size: 12px; line-height: 1.45; color: var(--rs-text-2);
}

/* 设置引导卡（首次同意 / 未配置 Key） */
.card.guide .guide-title { color: var(--rs-warn); font-size: 17px; font-weight: 600; }
.card.guide .reason { -webkit-line-clamp: unset; overflow: visible; }
.guide-actions { display: flex; align-items: center; gap: 12px; padding: 12px 16px 14px; }
.privacy-link { font-size: 12px; color: var(--rs-focus); text-decoration: underline; }

/* 指标：数值条一律 accent 色相，不按高低换色。
   track 6px：太细（2px）在真实渲染里像分隔线，21% 和 92% 根本分不出来；
   顶部综合分刻度 .scale 保持 2px——那是刻度线不是进度条。 */
.metrics { padding: 12px 16px 4px; display: flex; flex-direction: column; gap: 8px; }
.metric { display: grid; grid-template-columns: 72px 1fr 44px; align-items: center; gap: 8px; }
.mlabel { font-size: 12px; color: var(--rs-text-2); white-space: nowrap; }
.track { height: 6px; border-radius: 999px; background: var(--rs-border); overflow: hidden; }
.fill { height: 100%; border-radius: 999px; width: 0; background: var(--rs-accent);
  transition: width .55s cubic-bezier(.2,.8,.25,1); }
.fill.skeleton { background: var(--rs-border); width: 100% !important; }
.mval { font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; color: var(--rs-text); font-weight: 600; }
.mval.dim { color: var(--rs-text-2); font-weight: 500; }

/* 芯片行：全部中性（次要文字色 + 细描边），只有警告类允许琥珀 */
.chips { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 16px 0; }
.chip {
  font-size: 12px; padding: 3px 8px; border-radius: 8px;
  background: transparent; border: 1px solid var(--rs-border-ctl); color: var(--rs-text-2);
  display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;
}
.chip b { color: var(--rs-text); font-weight: 600; }

/* 底栏：元信息独立一行（放不下时省略号），按钮组在下一行右对齐 */
.foot { display: flex; flex-direction: column; align-items: stretch; gap: 8px;
  margin-top: 12px; padding: 8px 16px 12px; border-top: 1px solid var(--rs-border); }
.footmeta { font-size: 12px; line-height: 1.5; color: var(--rs-text-2); display: block; width: 100%; min-width: 0; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; }
.footmeta .sep { opacity: .4; margin: 0 4px; }
.footactions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
.tbtn {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: 12px; font-family: inherit; padding: 6px 12px; border-radius: 8px; cursor: pointer;
  background: transparent; border: 1px solid var(--rs-border-ctl); color: var(--rs-text); min-height: 28px;
  transition: background .14s ease, color .14s ease; white-space: nowrap;
}
.tbtn:hover { background: var(--rs-surface-2); color: var(--rs-text); }
.tbtn:active { filter: brightness(.95); }
.tbtn.primary { background: var(--rs-accent-solid); border-color: transparent; color: #fff; font-weight: 600; }
.tbtn.primary:hover { filter: brightness(1.12); }
.tbtn.ticon { padding: 6px 8px; }
.tbtn[disabled] { opacity: .55; cursor: default; }

/* ---------- 暂停菜单：绝对定位浮层，开合不推动卡片内容 ---------- */
.pausemenu {
  position: absolute; right: 16px; bottom: 56px; z-index: 3; width: 188px;
  display: flex; flex-direction: column; gap: 2px;
  padding: 6px; border-radius: 8px; border: 1px solid var(--rs-border-ctl);
  background: var(--rs-surface-2); box-shadow: var(--rs-menu-shadow);
}
.pausemenu .pitem {
  font: 500 12px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  text-align: left; padding: 7px 9px; border: none; border-radius: 4px;
  background: none; color: var(--rs-text); cursor: pointer; min-height: 32px;
}
.pausemenu .pitem:hover { background: var(--rs-surface); }
.pausemenu .pitem:focus-visible { outline: 2px solid var(--rs-focus); outline-offset: 1px; }
.pausemenu .pitem.danger { color: var(--rs-danger); }
.pausemenu .pdiv { height: 1px; background: var(--rs-border); margin: 3px 4px; }
.pausemenu .phint { font-size: 12px; color: var(--rs-text-2); padding: 4px 9px 2px; }

/* ---------- 结果提示（撤销条）：fixed 不占位 ---------- */
.toast {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 2147483647;
  display: flex; align-items: center; gap: 12px;
  padding: 8px 10px 8px 16px; border-radius: 8px;
  background: var(--rs-surface-2); border: 1px solid var(--rs-border-ctl);
  color: var(--rs-text); box-shadow: var(--rs-menu-shadow);
  font: 500 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
        "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif;
}
.toast .tbtn { min-height: 28px; }
.warn .fix {
  font: inherit; color: inherit; background: none; border: none; padding: 0;
  text-decoration: underline; cursor: pointer;
}
@media (prefers-color-scheme: light) {
  :host {
    --rs-canvas: rgb(245 246 248);
    --rs-surface: rgb(255 255 255);
    --rs-surface-2: rgb(238 241 245);
    --rs-field: rgb(255 255 255);
    --rs-border: rgb(216 221 229);
    --rs-border-ctl: rgb(107 114 128);
    --rs-text: rgb(26 29 35);
    --rs-text-2: rgb(74 83 97);
    --rs-accent: rgb(37 99 235);
    --rs-accent-solid: rgb(37 99 235);
    --rs-focus: rgb(29 78 216);
    --rs-read: rgb(4 120 87);
    --rs-skim: rgb(146 64 14);
    --rs-skip: rgb(100 116 139);
    --rs-warn: rgb(180 83 9);
    --rs-danger: rgb(217 47 76);
    --rs-pill-bg: rgba(255,255,255,.96);
    --rs-card-bg: rgba(255,255,255,.98);
    --rs-shadow: 0 16px 40px rgba(15,23,42,.18);
    --rs-menu-shadow: 0 10px 28px rgba(15,23,42,.2);
  }
}
`;

  /* ================= 图标 ================= */

  const ICON = {
    book: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4h6a3 3 0 0 1 3 3v13a2.5 2.5 0 0 0-2.5-2.5H2z"/><path d="M22 4h-6a3 3 0 0 0-3 3v13a2.5 2.5 0 0 1 2.5-2.5H22z"/></svg>',
    scan: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5a1 1 0 0 1 1-1h2M20 7V5a1 1 0 0 0-1-1h-2M4 17v2a1 1 0 0 0 1 1h2M20 17v2a1 1 0 0 1-1 1h-2"/><path d="M3 12h18"/></svg>',
    skip: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4l10 8-10 8z"/><path d="M19 4v16"/></svg>',
    alert: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
    chev: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 15l-6-6-6 6"/></svg>',
    collapse: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M5 12h14"/></svg>',
    close: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    chevDown: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    retry: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>',
    warn: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>'
  };

  /**
   * 结果页交给 serp.js 打等级，浮层让位，避免同一屏两套标注打架。
   * 但标注功能关掉时必须自己顶上，否则用户两边都得不到结论。
   */
  function looksLikeSearchResultsPage() {
    if (!S.settings || !S.settings.annotateSerp) return false;
    if (!RS.remoteEnabled(S.settings) || !S.settings.apiKey) return false;
    return RS.heuristics.isSearchResultsPage(location.href);
  }

  /* ================= 启动 ================= */

  init().catch((err) => fail(err, false));

  async function init() {
    S.settings = await RS.storage.getSettings();
    // 每种"不出浮层"的原因都要留下记号：弹出面板用 skipped 告诉用户为什么没动静，
    // 否则用户只会看到"什么都没发生"。
    if (!S.settings.enabled || !S.settings.showHud) {
      S.skipped = "off";
      return;
    }
    if (RS.heuristics.isBlocked(location.href, S.settings)) {
      S.skipped = "blocked";
      return;
    }
    if (looksLikeSearchResultsPage()) {
      S.skipped = "serp";
      return;
    }
    if (!RS.heuristics.isReadablePage()) {
      S.skipped = "not-readable";
      return;
    }

    RS.storage.onSettingsChanged((next) => {
      const wasOn = S.settings && S.settings.showHud;
      S.settings = next;
      if (!next.enabled || !next.showHud) {
        if (wasOn) hide(true);
        return;
      }
      const consentJustGiven = S.guide === "consent" && RS.hasConsent(next);
      const keyJustGiven = S.guide === "nokey" && !!next.apiKey && RS.hasConsent(next);
      if (consentJustGiven || keyJustGiven) {
        S.guide = null;
        S.skipped = null;
        S.evalError = null;
        S.result = null;
        if (S.card) S.card.className = "card";
        if (S.wrap) S.wrap.classList.remove("guide");
        void boot();
        return;
      }
      if (!S.mounted) void boot();
    });

    // 只保留 Escape 处理，且仅在焦点 / 指针位于浮层上时响应（见 onKey）。
    // Alt+Shift+R 由 chrome.commands 统一路由，经 RS_TOGGLE_PANEL 消息进来。
    document.addEventListener("keydown", onKey, true);
    watchNavigation();
    await boot();
  }

  function decorateLocalOnly(result) {
    result.localOnly = true;
    return result;
  }

  async function boot() {
    if (!S.settings || !S.settings.enabled || !S.settings.showHud) {
      S.skipped = "off";
      return;
    }
    // 首次同意之前不读取缓存、不抽取正文、不发任何评估请求
    if (!RS.hasConsent(S.settings)) {
      S.skipped = "consent";
      if (!S.mounted) mount(true);
      renderConsentGuide();
      return;
    }
    if (S.guide === "consent") {
      S.guide = null;
      S.skipped = null;
      if (S.card) S.card.className = "card";
    }
    const localOnly = S.settings.privacyMode === "none";

    // ① 命中缓存 / 搜索结果预判：近乎零延迟出结论
    if (!localOnly && !S.result) {
      const cached = await RS.storage.getCacheEntry(location.href, S.settings);
      if (cached && cached.result) {
        S.result = Object.assign({}, cached.result, {
          source: cached.partial ? "partial" : "cache"
        });
        if (!S.mounted) mount(false);
        else {
          show();
          render();
        }
      }
    }

    whenReady(async () => {
      try {
        const t0 = performance.now();
        S.page = RS.extract.page();
        S.localElapsed = Math.round(performance.now() - t0);

        if (!S.result) {
          const h = RS.heuristics.scorePage(S.page, S.settings);
          if (localOnly) decorateLocalOnly(h);
          S.result = h;
          if (!S.mounted) mount(true);
          else {
            show();
            render();
          }
        } else if (!S.mounted) {
          mount(false);
        }

        if (localOnly) {
          render();
          expand(true);
          return;
        }
        await evaluate();
      } catch (err) {
        fail(err, true);
      }
    });
  }

  /**
   * 启动或抽取失败时的唯一出口。
   *
   * 以前这里是 `init().catch(() => {})` 加一个没有 try 的异步回调：只要
   * extract / scorePage 抛一次错，就是 promise 静默 rejection —— 页面上什么
   * 都不出现，控制台没有一行日志，弹窗只会说「页面还没就绪」。用户和作者
   * 都无从判断发生了什么。
   *
   * @param {*} err
   * @param {boolean} showCard - 读设置阶段失败时不知道用户要不要浮层，不挂卡片，
   *   只在弹窗里说明；已经确定要浮层之后失败，才在页面上留一张带原因的卡片。
   */
  function fail(err, showCard) {
    const message = (err && err.message) || String(err);
    S.skipped = "error";
    S.error = message;
    console.warn("[Read or Skip] 浮层初始化失败：", err);
    if (!showCard) return;
    try {
      renderFailure({ code: "INIT", message: "浮层没能启动：" + message });
    } catch (inner) {
      console.warn("[Read or Skip] 错误卡片也没能渲染：", inner);
    }
  }

  /**
   * 错误条：只写原因。NO_KEY 时附带一个直达设置页的入口；其它失败给「重试」。
   */
  function errorBox(err) {
    const needKey = err && err.code === "NO_KEY";
    const box = document.createElement("div");
    box.className = "warn err";
    box.setAttribute("role", "alert");
    box.innerHTML =
      ICON.warn +
      "<span>" + esc((err && err.message) || "评估失败") +
      (needKey
        ? ' <button type="button" class="fix" data-act="options">前往设置填写 API Key</button>'
        : ' <button type="button" class="fix" data-act="retry">' + ICON.retry + " 重试</button>") +
      "</span>";
    box.querySelectorAll("[data-act='options']").forEach((el) =>
      el.addEventListener("click", () => sendOpenOptions())
    );
    box.querySelectorAll("[data-act='retry']").forEach((el) =>
      el.addEventListener("click", () => void evaluate(true))
    );
    return box;
  }

  function sendOpenOptions() {
    try {
      const p = chrome.runtime.sendMessage({ type: RS.MSG.OPEN_OPTIONS });
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch (e) {
      /* 消息通道不可用时不让 click 处理器抛出未捕获异常 */
    }
  }

  function bindGuideEvents() {
    if (!S.card) return;
    S.card.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const act = btn.getAttribute("data-act");
        if (act === "collapse") expand(false, { focus: true });
        else if (act === "options") sendOpenOptions();
      });
    });
  }

  function renderGuideCard(opts) {
    if (!S.mounted || !S.wrap || !S.card) return;
    S.guide = opts.kind;
    S.menuOpen = false;
    S.wrap.classList.remove("heuristic");
    S.wrap.classList.add("guide");
    S.wrap.style.setProperty("--accent", "var(--rs-warn)");
    S.wrap.style.setProperty("--glow", "rgba(251,191,36,.35)");
    const dot = S.pill.querySelector(".dot");
    if (dot) dot.style.background = "var(--rs-warn)";
    const plabel = S.pill.querySelector(".plabel");
    if (plabel) {
      plabel.textContent = opts.pillLabel || "需要设置";
      plabel.style.color = "var(--rs-warn)";
    }
    const pscore = S.pill.querySelector(".pscore");
    if (pscore) pscore.textContent = "";
    S.pill.setAttribute("aria-label", "Read or Skip：" + opts.title + "，按回车展开");
    if (S.live) S.live.textContent = opts.title;
    S.card.className = "card guide";
    S.card.innerHTML =
      '<div class="head">' +
        '<div class="headtext">' +
          '<div class="verdict guide-title">' + esc(opts.title) + "</div>" +
          '<div class="reason">' + esc(opts.body) + "</div>" +
        "</div>" +
        '<button class="iconbtn" data-act="collapse" type="button" title="收起" aria-label="收起">' + ICON.collapse + "</button>" +
      "</div>" +
      '<div class="guide-actions">' +
        '<button class="tbtn primary" type="button" data-act="options">' + esc(opts.actionLabel) + "</button>" +
        '<a class="privacy-link" href="' + esc(opts.privacyUrl || RS.PRIVACY_URL) + '" target="_blank" rel="noreferrer">隐私政策</a>' +
      "</div>";
    bindGuideEvents();
    requestAnimationFrame(() => applyPosition());
    expand(true);
  }

  function renderConsentGuide() {
    renderGuideCard({
      kind: "consent",
      pillLabel: "需同意",
      title: "先确认数据怎么用",
      body:
        "模型判定需要把当前页的地址与标题等信息发送给 api.typesafe.ai。默认只发送标题与摘要，不发送正文；也可以选择仅本地初判。请先在设置页选择并同意。",
      actionLabel: "打开设置完成首次设置"
    });
  }

  function renderKeyGuide(err) {
    renderGuideCard({
      kind: "nokey",
      pillLabel: "未配置",
      title: "尚未配置 TypeSafe API Key",
      body: (err && err.message ? err.message + " " : "") + "填写 Key 后模型才会给出最终结论；未配置前不会发送页面内容。",
      actionLabel: "打开设置"
    });
  }

  /**
   * 没有可用正文时的失败卡片：角标写「出错」、分数清空、卡片只放原因。
   *
   * 这里刻意不算启发式分数 —— 空页面算出来的分数是假数字，把它和错误提示画在
   * 一起，用户会以为那是这页的判定结果。
   */
  function renderFailure(err) {
    if (!S.mounted) mount(true);
    if (!S.card) return;
    S.menuOpen = false;
    const label = S.wrap.querySelector(".plabel");
    if (label) {
      label.textContent = "出错";
      label.style.color = "var(--rs-danger)";
    }
    const score = S.wrap.querySelector(".pscore");
    if (score) score.textContent = "";
    S.pill.setAttribute("aria-label", "Read or Skip：出错，按回车展开");
    if (S.live) S.live.textContent = "Read or Skip 出错：" + ((err && err.message) || "浮层没能启动");
    S.card.textContent = "";
    S.card.className = "card";
    S.card.appendChild(errorBox(err));
    expand(true);
  }

  /* ================= 评估 ================= */

  async function evaluate(force) {
    if (S.busy) return;
    if (!RS.hasConsent(S.settings)) {
      S.skipped = "consent";
      if (!S.mounted) mount(true);
      renderConsentGuide();
      return;
    }
    if (S.settings.privacyMode === "none") {
      if (S.result) render();
      return;
    }
    S.busy = true;
    setBusyUI(true);
    const t0 = performance.now();

    try {
      const page = S.page || RS.extract.page();
      const state = RS.extract.buildState(page, S.settings);
      if (!state) {
        renderError({ code: "PRIVACY_LOCAL", message: "已选择仅本地评估，不会发送页面内容。" });
        return;
      }
      const resp = await chrome.runtime.sendMessage({
        type: RS.MSG.EVALUATE,
        payload: { page, state, force: !!force }
      });

      if (resp && resp.ok && resp.result) {
        S.evalError = null;
        const r = Object.assign({}, resp.result);
        if (r.source !== "cache") r.elapsedMs = Math.round(performance.now() - t0);
        r.readingMinutes = r.readingMinutes || RS.heuristics.readingMinutes(page.charCount, page.cjkRatio);
        S.result = r;
        S.guide = null;
        render();
        expand(true);
      } else if (resp && resp.error) {
        renderError(resp.error);
      } else {
        renderError({ code: "EMPTY", message: "未收到结果。" });
      }
    } catch (e) {
      renderError({ code: "IPC", message: "无法连接到扩展后台：" + (e && e.message ? e.message : e) });
    } finally {
      S.busy = false;
      setBusyUI(false);
    }
  }

  /* ================= 挂载 / 渲染 ================= */

  function mount(isFresh) {
    if (S.mounted) return;
    S.mounted = true;

    const host = document.createElement("div");
    host.id = HOST_ID;
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.zIndex = "2147483646";
    host.style.top = "0";
    host.style.left = "0";
    host.style.width = "0";
    host.style.height = "0";
    S.host = host;

    const shadow = host.attachShadow({ mode: "open" });
    S.shadow = shadow;

    const style = document.createElement("style");
    style.textContent = CSS;

    const wrap = document.createElement("div");
    wrap.className = "wrap" + (isFresh ? " fresh" : "");
    wrap.innerHTML =
      '<div class="pill" role="button" tabindex="0" aria-expanded="false" aria-label="Read or Skip 判定">' +
        '<span class="dot"></span>' +
        '<span class="plabel">初判</span>' +
        '<span class="pscore"></span>' +
        '<span class="chev">' + ICON.chev + "</span>" +
      "</div>" +
      '<div class="card" style="display:none"></div>';

    const live = document.createElement("div");
    live.className = "sronly";
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    live.setAttribute("aria-atomic", "true");

    const toast = document.createElement("div");
    toast.className = "toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    toast.hidden = true;

    shadow.append(style, wrap, live, toast);
    (document.body || document.documentElement).appendChild(host);

    S.wrap = wrap;
    S.pill = wrap.querySelector(".pill");
    S.card = wrap.querySelector(".card");
    S.live = live;
    S.toast = toast;

    // 指针是否悬停在浮层上：Escape 响应与自动收起都要看它
    wrap.addEventListener("mouseenter", () => { S.hover = true; });
    wrap.addEventListener("mouseleave", () => { S.hover = false; });

    applyPosition();
    bindDrag();

    S.pill.addEventListener("click", (e) => {
      if (S.dragMoved) {
        S.dragMoved = false;
        return;
      }
      if (S.wrap.classList.contains("dragging")) return;
      S.focusViaKeyboard = e && e.detail === 0;
      expand(!S.expanded, { focus: true });
    });
    S.pill.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        S.focusViaKeyboard = true;
        expand(!S.expanded, { focus: true });
      }
    });

    document.addEventListener("click", onDocClick, true);

    render();
    if (isFresh) setTimeout(() => S.wrap.classList.remove("fresh"), 500);
  }

  function hide(permanent) {
    if (S.wrap) S.wrap.classList.add("hidden");
    if (permanent) S.hidden = true;
  }

  function show() {
    if (S.wrap) S.wrap.classList.remove("hidden");
    S.hidden = false;
  }

  /**
   * 暂停菜单：承诺感从轻到重，最后一项收编了原来的「屏蔽此站」。
   * 放在卡片内部随内容展开，不用浮层定位，避免被 overflow 裁切。
   */
  function pauseMenuHTML() {
    return (
      '<div class="pausemenu" id="rs-pausemenu" data-pausemenu role="menu" aria-label="暂停或屏蔽此站" hidden>' +
        '<button class="pitem" type="button" role="menuitem" data-pause="3600000">暂停 1 小时</button>' +
        '<button class="pitem" type="button" role="menuitem" data-pause="today">暂停到今天结束</button>' +
        '<button class="pitem" type="button" role="menuitem" data-pause="604800000">暂停 7 天</button>' +
        '<span class="pdiv" role="separator"></span>' +
        '<button class="pitem danger" type="button" role="menuitem" data-pause="forever" title="这个站点不再弹浮层，可在弹窗里解除">永久屏蔽此站</button>' +
        '<span class="phint" aria-hidden="true">快捷键 Alt+Shift+R</span>' +
      "</div>"
    );
  }

  /**
   * 「暂停 / 永久屏蔽」：
   * - 暂停写进 settings.pausedSites = { 主机名: 到期时间戳 }，只对记下的主机名生效，到期自动恢复；
   * - forever 走黑名单（siteBlocklist），撤销入口在弹窗的「解除屏蔽」。
   * 分站点而不是全局：在 X 上暂停 1 小时，不应该影响同时开着的 GitHub 文档页。
   */
  async function pauseOrBlock(mode) {
    let host = "";
    try {
      host = location.hostname;
    } catch (e) {}
    if (!host) return;

    const before = await RS.storage.getSettings();
    const prevPaused = Object.assign({}, before.pausedSites || {});
    const prevBlock = (before.siteBlocklist || []).slice();
    let toastText = "已更新此站点的浮层设置";

    if (mode === "forever") {
      const cur = before.siteBlocklist || [];
      if (cur.indexOf(host) === -1) {
        await RS.storage.saveSettings({ siteBlocklist: cur.concat([host]) });
      }
      toastText = "已永久屏蔽此站";
    } else if (mode === "today") {
      const d = new Date();
      d.setHours(24, 0, 0, 0);
      const cur = Object.assign({}, before.pausedSites || {});
      cur[host] = d.getTime();
      await RS.storage.saveSettings({ pausedSites: cur });
      toastText = "已暂停此站到今天结束";
    } else {
      const ms = Number(mode);
      const until = Date.now() + (isFinite(ms) && ms > 0 ? ms : 3600000);
      const cur = Object.assign({}, before.pausedSites || {});
      cur[host] = until;
      await RS.storage.saveSettings({ pausedSites: cur });
      toastText = ms === 3600000 ? "已暂停此站 1 小时" : "已暂停此站 7 天";
    }
    S.skipped = "blocked";
    hide(true);
    showToast(toastText, async () => {
      await RS.storage.saveSettings({ pausedSites: prevPaused, siteBlocklist: prevBlock });
      S.skipped = null;
      show();
      if (S.result) render();
      expand(true, { focus: true });
    });
  }

  function showToast(message, onUndo) {
    if (!S.shadow || !S.toast) return;
    clearTimeout(S.toastTimer);
    const el = S.toast;
    el.innerHTML = '<span class="tmsg">' + esc(message) + "</span>" +
      '<button class="tbtn" type="button" data-act="undo">撤销</button>';
    el.hidden = false;
    const undo = el.querySelector('[data-act="undo"]');
    if (undo) {
      undo.addEventListener("click", () => {
        clearTimeout(S.toastTimer);
        el.hidden = true;
        el.textContent = "";
        try {
          const p = onUndo();
          if (p && typeof p.catch === "function") p.catch(() => {});
        } catch (e) {}
      });
    }
    S.toastTimer = setTimeout(() => {
      el.hidden = true;
      el.textContent = "";
    }, 5000);
  }

  function onDocClick(e) {
    if (!S.menuOpen || !S.card) return;
    const path = typeof e.composedPath === "function" ? e.composedPath() : [];
    const menu = S.card.querySelector("[data-pausemenu]");
    const btn = S.card.querySelector('[data-act="pause"]');
    if ((menu && path.includes(menu)) || (btn && path.includes(btn))) return;
    closePauseMenu(false);
  }

  function openPauseMenu() {
    if (!S.card) return;
    const menu = S.card.querySelector("[data-pausemenu]");
    const btn = S.card.querySelector('[data-act="pause"]');
    if (!menu) return;
    menu.hidden = false;
    S.menuOpen = true;
    if (btn) btn.setAttribute("aria-expanded", "true");
    const first = menu.querySelector(".pitem");
    if (first && typeof first.focus === "function") first.focus({ preventScroll: true });
  }

  function closePauseMenu(returnFocus) {
    if (!S.card) return;
    const menu = S.card.querySelector("[data-pausemenu]");
    const btn = S.card.querySelector('[data-act="pause"]');
    if (menu) menu.hidden = true;
    const wasOpen = S.menuOpen;
    S.menuOpen = false;
    if (btn) btn.setAttribute("aria-expanded", "false");
    if (returnFocus && wasOpen && btn && typeof btn.focus === "function") {
      btn.focus({ preventScroll: true });
    }
  }

  /* ---------- 渲染 ---------- */

  function verdictCssColor(key) {
    const map = {
      read: "var(--rs-read)",
      skim: "var(--rs-skim)",
      skip: "var(--rs-skip)",
      pending: "var(--rs-accent)",
      error: "var(--rs-danger)"
    };
    return map[key] || "var(--rs-skip)";
  }

  function render() {
    if (!S.mounted || !S.wrap) return;
    const r = S.result;
    if (!r) return;

    const heuristic = r.source === "heuristic";
    S.guide = null;
    S.menuOpen = false;
    const v = RS.VERDICT[r.verdict] || RS.VERDICT.unknown;
    const color = verdictCssColor(r.verdict);
    const accent = heuristic ? "var(--rs-text-2)" : color;
    S.wrap.classList.toggle("heuristic", heuristic);
    S.wrap.classList.toggle(
      "pending",
      r.verdict === "pending" || (heuristic && !r.localOnly && !S.evalError)
    );
    S.wrap.classList.remove("guide");
    S.wrap.style.setProperty("--accent", accent);
    S.wrap.style.setProperty("--glow", v.glow);

    // 角标
    const score = composite(r);
    const dot = S.pill.querySelector(".dot");
    if (dot) dot.style.background = heuristic ? "var(--rs-accent)" : color;
    const plabel = S.pill.querySelector(".plabel");
    const pillLabel = heuristic ? "初判" : v.short;
    plabel.textContent = pillLabel;
    plabel.style.color = accent;
    const pscore = score == null ? "" : score + "%";
    S.pill.querySelector(".pscore").textContent = pscore;
    S.pill.setAttribute(
      "aria-label",
      "Read or Skip：" + (heuristic ? "本地初判" : v.label) +
        (score == null ? "" : "，综合分 " + score + "%") + "，按回车展开"
    );
    if (S.live) {
      S.live.textContent =
        (heuristic ? "本地初判" : v.label) +
        (score == null ? "" : "，综合分 " + score + "%") +
        (heuristic && !r.localOnly && !S.evalError ? "，模型评估中" : "");
    }

    // 卡片
    const pctText = score == null ? "–" : String(score);
    const pctNum = score == null ? 0 : Math.max(0, Math.min(100, score));
    const srcTag = heuristic ? (r.localOnly ? "仅本地模式" : "不作最终结论") : srcLabel(r);
    const layerClass = heuristic ? " heuristic-title" : "";
    const heading = heuristic ? "本地初判" : v.label;
    const reasonText = displayReason(r);
    let statusLine = "";
    if (heuristic) {
      const status = r.localOnly
        ? "仅本地模式：页面内容未发送给任何服务。"
        : S.evalError
          ? "模型评估未完成：以上是本地初判，不是最终结论。"
          : "模型评估中… 结果到达后会覆盖为最终结论。";
      statusLine = '<div class="evalstatus">' + esc(status) + "</div>";
    }

    S.card.className = "card" + (heuristic ? " heuristic" : "");
    S.card.innerHTML =
      '<div class="head">' +
        '<div class="headtext">' +
          '<div class="verdict' + layerClass + '">' +
            heading +
            '<span class="src">' + esc(srcTag) + "</span>" +
          "</div>" +
          (reasonText ? '<div class="reason">' + esc(reasonText) + "</div>" : "") +
        "</div>" +
        '<span class="score" aria-label="' + (score == null ? "综合分未知" : "综合分 " + pctText + "%") + '">' + pctText + "%</span>" +
        '<button class="iconbtn" data-act="collapse" type="button" title="收起" aria-label="收起">' + ICON.collapse + "</button>" +
      "</div>" +
      '<div class="scale"><span class="scalefill" style="width:' + pctNum.toFixed(1) + '%"></span></div>' +
      statusLine +
      warnHTML(r) +
      '<div class="metrics">' +
        metric(RS.METRIC_LABEL.relevance, r.relevance, heuristic) +
        metric(RS.METRIC_LABEL.novelty, r.novelty, heuristic) +
        metric(RS.METRIC_LABEL.credibility, r.credibility, heuristic) +
        metric(RS.METRIC_LABEL.timelessness, r.timelessness, heuristic) +
      "</div>" +
      chipsHTML(r) +
      pauseMenuHTML() +
      '<div class="foot">' +
        '<div class="footmeta">' + footMeta(r) + "</div>" +
        '<div class="footactions">' +
          '<button class="tbtn primary" type="button" data-act="refresh">重新评估</button>' +
          '<button class="tbtn" type="button" data-act="pause" aria-haspopup="menu" aria-expanded="false" aria-controls="rs-pausemenu" title="这段时间内这个站点不再弹浮层">暂停' + ICON.chevDown + "</button>" +
          '<button class="tbtn ticon" type="button" data-act="close" title="本次不再显示" aria-label="关闭本次浮层">' + ICON.close + "</button>" +
        "</div>" +
      "</div>";

    S.card.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const act = btn.getAttribute("data-act");
        if (act === "collapse") expand(false, { focus: true });
        else if (act === "refresh") {
          btn.disabled = true;
          btn.textContent = "评估中…";
          evaluate(true).then(() => {
            btn.disabled = false;
            btn.textContent = "重新评估";
          });
        } else if (act === "pause") {
          if (S.menuOpen) closePauseMenu(true);
          else openPauseMenu();
        } else if (act === "close") {
          hide(true);
        } else if (act === "options") {
          sendOpenOptions();
        }
      });
    });

    S.card.querySelectorAll("[data-pause]").forEach((item) => {
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        closePauseMenu(false);
        void pauseOrBlock(item.getAttribute("data-pause"));
      });
    });

    const menu = S.card.querySelector("[data-pausemenu]");
    if (menu) {
      menu.addEventListener("keydown", (e) => {
        const items = [...menu.querySelectorAll(".pitem")];
        const idx = items.indexOf(S.shadow.activeElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          const next = (idx + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
          if (items[next]) items[next].focus({ preventScroll: true });
        } else if (e.key === "Home" || e.key === "End") {
          e.preventDefault();
          e.stopPropagation();
          const target = e.key === "Home" ? items[0] : items[items.length - 1];
          if (target) target.focus({ preventScroll: true });
        }
      });
    }

    // 内容变化会改变卡片高度：渲染完再定位一次
    requestAnimationFrame(() => applyPosition());

    // 拖动把手只认头部空白区域
    bindHeadDrag();
  }

  function warningText(r) {
    if (r.warning === "redundant") return "可能没有太多新信息：与你已掌握的内容高度重复。";
    if (r.warning === "intent") return "标题与内容可能不符，或属于商业页 / 登录墙，谨慎投入时间。";
    if (r.lowConfidence) {
      return "模型对这个判断的置信度偏低（" + Math.round(r.confidence * 100) + "%），建议自行扫一眼再决定。";
    }
    return "";
  }

  function displayReason(r) {
    const text = String(r.reason || "").replace(/^⚠️\s*/, "").trim();
    const w = warningText(r);
    if (!w) return text;
    if (!text) return "";
    if (text.includes(w.slice(0, 12)) || w.includes(text) || text.slice(0, 12) === w.slice(0, 12)) return "";
    return text;
  }

  function renderError(err) {
    S.evalError = err || { code: "ERROR", message: "评估失败" };
    const code = S.evalError.code;
    if (code === "NO_CONSENT") {
      S.skipped = "consent";
      if (!S.mounted) mount(true);
      renderConsentGuide();
      return;
    }
    if (code === "NO_KEY") {
      S.skipped = "no_key";
      if (!S.mounted) mount(true);
      renderKeyGuide(S.evalError);
      return;
    }
    if (code === "PRIVACY_LOCAL") {
      if (S.result) {
        decorateLocalOnly(S.result);
        render();
        expand(true);
      }
      return;
    }
    // 拿不到正文就没有判定依据。原先这里会拿空页面算一份启发式分数画在错误
    // 提示旁，等于把"没有数据"显示成一个具体结论；现在只报原因。
    if (!S.mounted || !S.page || !S.page.text) {
      renderFailure(S.evalError);
      return;
    }
    if (!S.result) S.result = RS.heuristics.scorePage(S.page, S.settings);
    S.skipped = "error";
    render();
    if (!S.expanded) expand(true);
    const head = S.card.querySelector(".head");
    if (!head) {
      renderFailure(S.evalError);
      return;
    }
    head.insertAdjacentElement("afterend", errorBox(S.evalError));
    const tag = S.card.querySelector(".src");
    if (tag) tag.textContent = S.result && S.result.source === "heuristic" ? "模型评估未完成" : "模型评估失败";
  }

  function warnHTML(r) {
    const text = warningText(r);
    if (!text) return "";
    return '<div class="warn" role="status">' + ICON.warn + "<span>" + esc(text) + "</span></div>";
  }

  function metric(label, value, approximate) {
    const has = typeof value === "number";
    const w = has ? Math.max(2, value) : 0;
    const aria = has
      ? ' role="progressbar" aria-label="' + label + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + value + '"'
      : ' aria-busy="true"';
    return (
      '<div class="metric">' +
        '<span class="mlabel">' + label + "</span>" +
        '<span class="track"' + aria + ">" +
          '<span class="fill' + (has ? "" : " skeleton") + '" style="width:' + (has ? w : 100) + '%"></span>' +
        "</span>" +
        '<span class="mval' + (approximate ? " dim" : "") + '">' + (has ? value + "%" : "…") + "</span>" +
      "</div>"
    );
  }

  function chipsHTML(r) {
    const out = [];
    if (r.value || r.valueKey) {
      const key = r.valueKey || r.value;
      out.push('<span class="chip">阅读价值 <b>' + esc(RS.VALUE_LABEL[key] || "–") + "</b></span>");
    }
    if (r.contentType) {
      out.push('<span class="chip">' + esc(RS.CONTENT_TYPE_LABEL[r.contentType] || r.contentType) + "</span>");
    }
    if (r.readingMinutes) {
      // 必须转义：readingMinutes 来自 result，而 result 可能来自**缓存**
      // （rs.cache 里的旧条目不做字段白名单校验）。此前此处直接拼接，
      // 值里带 < 的内容会变成真实元素节点 —— 扩展注入到用户页面里的
      // 真实 XSS 通道。
      out.push('<span class="chip">约 <b>' + esc(String(r.readingMinutes)) + "</b> 分钟</span>");
    }
    if (r.kind === "serp") {
      out.push('<span class="chip">结果页预判</span>');
    }
    return out.length ? '<div class="chips">' + out.join("") + "</div>" : "";
  }

  function footMeta(r) {
    const bits = [];
    // 数值字段不能用真值判断：抽取/评估足够快时耗时就是 0，`if (r.elapsedMs)`
    // 会让"耗时"整段凭空消失，而且消失与否取决于那次运行是不是恰好 0ms。
    if (r.elapsedMs != null) bits.push("耗时 " + r.elapsedMs + "ms");
    else if (r.source === "cache") bits.push("缓存");
    else if (r.source === "partial") bits.push("预判");
    else if (r.source === "heuristic" && S.localElapsed != null) bits.push("本地 " + S.localElapsed + "ms");
    if (S.page && S.page.charCount) bits.push(S.page.charCount.toLocaleString("zh-CN") + " 字");
    const d = S.page && S.page.domain;
    if (d) bits.push(d);
    return bits.map(esc).join('<span class="sep">·</span>');
  }

  /**
   * 判定来源标签。
   *
   * 必须转义：`r.model` 来自**远端 API 响应**（service-worker.js 把 resp.model
   * 原样透传），而这里的返回值会被拼进 `S.card.innerHTML`。
   * 一旦模型名里带 `<` / `>`，页面里就会多出可执行 DOM —— 这是扩展注入到
   * 用户页面里的真实 XSS 通道。
   *
   * 其余分支是本地固定文案，无需转义，但为了「返回的就是可安全插入的文本」
   * 这一契约成立，统一走 esc()。
   */
  function srcLabel(r) {
    if (r.source === "heuristic") return "不作最终结论";
    if (r.source === "cache") return "缓存";
    if (r.source === "partial") return "预判";
    if (r.model) return String(r.model).replace(/^jev-/, "jev ");
    return "模型";
  }

  function composite(r) {
    const parts = [];
    if (typeof r.relevance === "number") parts.push([r.relevance, 0.45]);
    if (typeof r.novelty === "number") parts.push([r.novelty, 0.3]);
    if (typeof r.credibility === "number") parts.push([r.credibility, 0.25]);
    if (typeof r.relevance === "number" && typeof r.novelty !== "number") {
      return Math.round(r.relevance * 0.65 + (r.credibility || 50) * 0.35);
    }
    if (!parts.length) return null;
    const total = parts.reduce((a, p) => a + p[1], 0);
    return Math.round(parts.reduce((a, p) => a + p[0] * p[1], 0) / total);
  }

  function setBusyUI(on) {
    if (!S.mounted) return;
    const heuristicPending = !!(
      S.result &&
      S.result.source === "heuristic" &&
      !S.result.localOnly &&
      !S.evalError
    );
    S.wrap.classList.toggle("pending", !!on || heuristicPending);
  }

  /* ================= 展开 / 收起 ================= */

  function expand(on, opts) {
    opts = opts || {};
    if (!S.mounted) return;
    S.expanded = !!on;
    S.pill.style.display = S.expanded ? "none" : "flex";
    S.card.style.display = S.expanded ? "block" : "none";
    S.pill.setAttribute("aria-expanded", S.expanded ? "true" : "false");
    clearTimeout(S.collapseTimer);
    if (S.expanded) {
      closePauseMenu(false);
      if (opts.focus) {
        const first = S.card.querySelector('[data-act="collapse"]');
        if (first && typeof first.focus === "function") first.focus({ preventScroll: true });
      }
      const ms = (S.settings && S.settings.hudAutoCollapseMs) || 9000;
      if (ms > 0) {
        S.collapseTimer = setTimeout(() => {
          // 键盘用户把焦点移进卡片、或指针悬停在卡片上时，不打断阅读
          const ae = (S.shadow && S.shadow.activeElement) || null;
          const focusInside = !!(ae && S.card.contains(ae) && S.focusViaKeyboard);
          if (!focusInside && !S.hover && !S.card.matches(":hover")) expand(false);
        }, ms);
      }
    } else {
      closePauseMenu(false);
      if (opts.focus && typeof S.pill.focus === "function") S.pill.focus({ preventScroll: true });
    }
    applyPosition();
  }

  /* ================= 位置 / 拖动 ================= */

  async function applyPosition() {
    if (!S.wrap) return;
    const saved = (await RS.storage.rawGet(POS_KEY)) || null;
    // 实测尺寸，替代硬编码估计值（卡片高度随警告条与芯片数量变化）
    const rect = S.wrap.getBoundingClientRect();
    const w = rect.width || (S.expanded ? 348 : 150);
    const h = rect.height || (S.expanded ? 300 : 40);
    let left;
    let top;
    if (saved && typeof saved.left === "number") {
      left = Math.min(Math.max(6, saved.left), Math.max(6, window.innerWidth - w - 6));
      top = Math.min(Math.max(6, saved.top), Math.max(6, window.innerHeight - h - 6));
    } else {
      left = Math.max(12, window.innerWidth - w - 18);
      top = Math.max(12, window.innerHeight - h - 18);
    }
    S.wrap.style.left = left + "px";
    S.wrap.style.top = top + "px";
    S.wrap.style.right = "auto";
    S.wrap.style.bottom = "auto";
  }

  function bindDrag() {
    window.addEventListener("resize", () => applyPosition(), { passive: true });
    bindPointerDrag(S.pill);
  }

  function bindPointerDrag(el) {
    if (!el) return;
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.target && typeof e.target.closest === "function" && e.target.closest("button")) return;
      const startX = e.clientX;
      const startY = e.clientY;
      const rect = S.wrap.getBoundingClientRect();
      const ox = rect.left;
      const oy = rect.top;
      const w = rect.width || (S.expanded ? 348 : 150);
      const h = rect.height || (S.expanded ? 300 : 40);
      let moved = false;
      S.dragMoved = false;

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        moved = true;
        S.dragMoved = true;
        S.wrap.classList.add("dragging");
        S.wrap.style.left = Math.min(Math.max(4, ox + dx), Math.max(4, window.innerWidth - w - 4)) + "px";
        S.wrap.style.top = Math.min(Math.max(4, oy + dy), Math.max(4, window.innerHeight - h - 4)) + "px";
      };
      const onUp = () => {
        document.removeEventListener("pointermove", onMove, true);
        document.removeEventListener("pointerup", onUp, true);
        S.wrap.classList.remove("dragging");
        if (moved) {
          const rect2 = S.wrap.getBoundingClientRect();
          RS.storage.rawSet(POS_KEY, { left: Math.round(rect2.left), top: Math.round(rect2.top) });
          setTimeout(() => { S.dragMoved = false; }, 120);
        }
      };
      document.addEventListener("pointermove", onMove, true);
      document.addEventListener("pointerup", onUp, true);
      e.preventDefault();
    });
  }

  function bindHeadDrag() {
    bindPointerDrag(S.card.querySelector(".head"));
  }

  /* ================= 导航 / 快捷键 / 消息 ================= */

  function whenReady(cb) {
    const run = () => {
      // 让出两帧，等首屏布局稳定后再抽取正文，避免拿到骨架屏文本
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(cb, 0)));
    };
    if (document.readyState === "complete") run();
    else if (document.readyState === "interactive") run();
    else document.addEventListener("DOMContentLoaded", run, { once: true });
  }

  function watchNavigation() {
    setInterval(() => {
      if (location.href === S.currentUrl) return;
      S.currentUrl = location.href;
      onNavigate();
    }, 1200);
  }

  async function onNavigate() {
    if (looksLikeSearchResultsPage()) {
      S.skipped = "serp";
      hide(true);
      return;
    }
    if (RS.heuristics.isBlocked(location.href, S.settings)) {
      S.skipped = "blocked";
      hide(true);
      return;
    }
    S.skipped = null;
    S.page = null;
    S.result = null;
    clearTimeout(S.navGuard);
    S.navGuard = setTimeout(async () => {
      const cached = await RS.storage.getCacheEntry(location.href, S.settings);
      if (cached && cached.result) {
        S.result = Object.assign({}, cached.result, { source: cached.partial ? "partial" : "cache" });
      }
      whenReady(() => {
        S.page = RS.extract.page();
        if (!S.result || (S.result.kind === "serp")) {
          S.result = RS.heuristics.scorePage(S.page, S.settings);
        }
        show();
        render();
        expand(true);
        // 不带 force：缓存命中直接用缓存，未命中才调模型。
        // force 的既定语义是「重新评估」按钮（绕缓存真的重问一次），
        // 导航不是重新评估 —— 新 URL 该命中缓存就命中，别每翻一页都花一次调用。
        evaluate();
      });
    }, 700);
  }

  /**
   * 只处理 Escape，且有条件响应：焦点在卡片内、或指针悬停在浮层上时才收起，
   * 并阻断传播，避免吃掉宿主页自己的 Esc 行为（反向：也不让宿主页抢走收起动作）。
   */
  function onKey(e) {
    const ae = (S.shadow && S.shadow.activeElement) || null;
    const focusInside = !!(ae && S.card.contains(ae));
    if (focusInside) S.focusViaKeyboard = true;
    if (e.key !== "Escape" || !S.expanded) return;
    if (!focusInside && !S.hover) return;
    if (S.menuOpen) {
      e.stopPropagation();
      e.preventDefault();
      closePauseMenu(true);
      return;
    }
    e.stopPropagation();
    e.preventDefault();
    expand(false, { focus: focusInside });
  }

  function toggle() {
    if (!S.mounted) {
      void boot();
      return;
    }
    if (S.expanded) {
      const ae = (S.shadow && S.shadow.activeElement) || null;
      const focusInside = !!(ae && S.card.contains(ae));
      expand(false, { focus: focusInside });
    } else {
      show();
      expand(true, { focus: true });
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false;
    if (msg.type === (RS.MSG && RS.MSG.TOGGLE_PANEL) || msg.type === "RS_TOGGLE_PANEL") {
      toggle();
      sendResponse({ ok: true, expanded: S.expanded });
      return false;
    }
    if (msg.type === (RS.MSG && RS.MSG.FORCE_REFRESH) || msg.type === "RS_FORCE_REFRESH") {
      show();
      expand(true);
      evaluate(true);
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === (RS.MSG && RS.MSG.GET_HUD_STATE) || msg.type === "RS_GET_HUD_STATE") {
      sendResponse({
        ok: true,
        mounted: S.mounted,
        expanded: S.expanded,
        skipped: S.skipped || null,
        guide: S.guide || null,
        busy: S.busy,
        error: S.error || null,
        evalError: S.evalError || null,
        result: S.result,
        page: S.page ? { title: S.page.title, domain: S.page.domain, charCount: S.page.charCount } : null
      });
      return false;
    }
    return false;
  });

  /* ================= 小工具 ================= */

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );
  }
})(globalThis.RS);
