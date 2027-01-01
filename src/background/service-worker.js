/**
 * Read or Skip —— background service worker。
 *
 * 职责：
 *  1. 唯一持有 API Key，唯一发起跨域请求（内容脚本受页面 CORS 限制，不能直接调用）。
 *  2. 结果缓存读写、用量统计。
 *  3. 工具栏徽章。
 *  4. 快捷键 → 转发给内容脚本。
 */
importScripts("/src/lib/namespace.js");
try {
  importScripts("/src/lib/config.js");
} catch (e) {
  importScripts("/src/lib/config.example.js");
}
importScripts(
  "/src/lib/constants.js",
  "/src/lib/engines.js",
  "/src/lib/jev.js",
  "/src/lib/storage.js",
  "/src/lib/questions.js",
  "/src/lib/heuristics.js",
  "/src/lib/extract.js"
);

const RS = globalThis.RS;
const SERP_SCRIPT_ID = RS.SERP_SCRIPT_ID;

/* ---------------- 安装 / 更新 ---------------- */

chrome.runtime.onInstalled.addListener(async (details) => {
  const cur = await RS.storage.getSettings();
  const patch = {};
  if (!cur.apiKey && RS.DEFAULT_CONFIG && RS.DEFAULT_CONFIG.apiKey) {
    patch.apiKey = RS.DEFAULT_CONFIG.apiKey;
  }
  if (Object.keys(patch).length) await RS.storage.saveSettings(patch);

  if (details.reason === "install") {
    chrome.action.setBadgeText({ text: "" });
    // 首启直接打开设置页：用户必须在那里看到数据披露并明确同意后才发送页面数据
    try {
      chrome.runtime.openOptionsPage();
    } catch (e) {
      /* 无法打开设置页时不阻断安装流程 */
    }
  }
  await syncSerpScript();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.action.setBadgeText({ text: "" });
  void syncSerpScript();
});

/* ---------------- 结果页脚本的动态注册 ---------------- */

/**
 * 搜索结果页标注依赖 optional_host_permissions。
 * 只有「用户已同意 + 开启标注 + 非仅本地 + 权限已授予」同时成立时才注册，
 * 否则注销，避免无权限时留下一个永远不会成功的注入。
 */
async function syncSerpScript() {
  if (typeof chrome === "undefined" || !chrome.scripting || !chrome.scripting.registerContentScripts) return;
  let settings;
  try {
    settings = await RS.storage.getSettings();
  } catch (e) {
    return;
  }
  let granted = false;
  try {
    if (chrome.permissions && chrome.permissions.contains) {
      granted = await chrome.permissions.contains({ origins: RS.engines.allMatchPatterns() });
    }
  } catch (e) {
    granted = false;
  }
  // 旧版本遗留的 annotateSerp=true 若没有可选权限，如实关掉落盘，避免界面显示开启却永不生效
  if (settings.enabled && settings.annotateSerp && !granted) {
    try {
      await RS.storage.saveSettings({ annotateSerp: false });
    } catch (e) {
      /* 存储失败时仅按未开启处理，不阻断后续 */
    }
    settings = Object.assign({}, settings, { annotateSerp: false });
  }
  const shouldRegister = !!(settings.enabled && settings.annotateSerp && RS.remoteEnabled(settings) && granted);
  const definition = {
    id: SERP_SCRIPT_ID,
    matches: RS.engines.allMatchPatterns(),
    js: RS.SERP_SCRIPTS,
    runAt: "document_idle",
    allFrames: false,
    persistAcrossSessions: true
  };
  try {
    const registered =
      typeof chrome.scripting.getRegisteredContentScripts === "function"
        ? await chrome.scripting.getRegisteredContentScripts()
        : [];
    const existing = (registered || []).some((s) => s && s.id === SERP_SCRIPT_ID);
    if (shouldRegister) {
      if (existing && typeof chrome.scripting.updateContentScripts === "function") {
        await chrome.scripting.updateContentScripts([definition]);
      } else {
        if (existing) await chrome.scripting.unregisterContentScripts({ ids: [SERP_SCRIPT_ID] });
        await chrome.scripting.registerContentScripts([definition]);
      }
    } else if (existing) {
      await chrome.scripting.unregisterContentScripts({ ids: [SERP_SCRIPT_ID] });
    }
  } catch (e) {
    console.warn("[Read or Skip] 同步结果页脚本失败：", e);
  }
}

if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[RS.SK.SETTINGS]) void syncSerpScript();
  });
}

if (chrome.permissions && chrome.permissions.onRemoved) {
  chrome.permissions.onRemoved.addListener(() => {
    void syncSerpScript();
  });
}

/* ---------------- 徽章 ---------------- */

async function paintBadge(tabId, result) {
  if (typeof tabId !== "number") return;
  const v = RS.VERDICT[(result && result.verdict) || "unknown"] || RS.VERDICT.unknown;
  const glyph = { read: "读", skim: "扫", skip: "跳" }[v.key] || "·";
  try {
    await chrome.action.setBadgeText({ tabId, text: glyph });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: v.color });
    await chrome.action.setTitle({
      tabId,
      title: "Read or Skip — " + v.label
    });
  } catch (e) {
    /* tab 已关闭，忽略 */
  }
}

/* ---------------- 并发池 ---------------- */

async function pool(items, limit, worker) {
  const out = new Array(items.length);
  let idx = 0;
  const runners = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (true) {
      const i = idx++;
      if (i >= items.length) return;
      try {
        out[i] = { ok: true, value: await worker(items[i], i) };
      } catch (e) {
        out[i] = {
          ok: false,
          error: { code: e && e.code ? e.code : "ERROR", message: e && e.message ? e.message : String(e) }
        };
      }
    }
  });
  await Promise.all(runners);
  return out;
}

/* ---------------- 网页评估 ---------------- */

async function handleEvaluate(payload) {
  const settings = await RS.storage.getSettings();
  if (!settings.enabled) return { ok: false, error: { code: "DISABLED", message: "扩展已暂停。" } };
  if (!RS.hasConsent(settings)) {
    return {
      ok: false,
      error: { code: "NO_CONSENT", message: "尚未同意数据发送。请先在设置页完成首次设置。" }
    };
  }
  if (settings.privacyMode === "none") {
    return {
      ok: false,
      error: { code: "PRIVACY_LOCAL", message: "已选择仅本地评估，不会发送页面内容。" }
    };
  }

  const page = payload && payload.page;
  if (!page || !page.url) return { ok: false, error: { code: "NO_PAGE", message: "缺少页面数据。" } };

  // force 由界面上的「重新评估」触发：必须绕过缓存真的重新问一次模型，
  // 否则用户点了按钮却看到完全一样的结论，会以为坏了。
  if (!(payload && payload.force)) {
    const cached = await RS.storage.getCacheEntry(page.url, settings);
    if (cached && cached.result && !cached.partial) {
      return { ok: true, result: Object.assign({}, cached.result, { source: "cache" }), from: "cache" };
    }
  }

  const state = payload.state || extractStateFallback(page, settings);
  if (!state) {
    return { ok: false, error: { code: "PRIVACY_LOCAL", message: "已选择仅本地评估，不会发送页面内容。" } };
  }
  const questions = RS.questions.pageQuestions(settings);
  const t0 = Date.now();

  try {
    const resp = await RS.jev.systemOne({
      state,
      questions,
      apiKey: settings.apiKey,
      model: settings.model,
      timeoutMs: settings.timeoutMs
    });
    const result = RS.questions.normalizePage(resp.answers, {
      model: resp.model,
      usage: resp.usage
    });
    result.elapsedMs = Date.now() - t0;
    result.approximate = false;

    await RS.storage.putCacheEntry(page.url, result, { title: page.title });
    await RS.storage.bumpStats({
      calls: 1,
      inputTokens: (resp.usage && resp.usage.input_tokens) || 0,
      outputTokens: (resp.usage && resp.usage.output_tokens) || 0,
      pages: 1,
      verdict: result.verdict
    });
    return { ok: true, result, from: "jev" };
  } catch (e) {
    return {
      ok: false,
      error: {
        code: (e && e.code) || "ERROR",
        message: (e && e.message) || "评估失败",
        status: (e && e.status) || 0
      }
    };
  }
}

/**
 * 兜底：内容脚本没带 state 时，在 SW 里构造。
 * 必须走与内容脚本同一条 RS.extract.buildState 路径 ——
 * 隐私模式（titles 不发正文）、截断语义只能有一处实现，
 * 各自拼装必然出现「兜底路径绕过隐私过滤」这类缺口（详见 docs/IMPROVEMENTS.md IMP-2）。
 */
function extractStateFallback(page, settings) {
  return RS.extract.buildState(page, settings);
}

/* ---------------- 搜索结果批量评估 ---------------- */

async function handleSerp(payload) {
  const settings = await RS.storage.getSettings();
  if (!settings.enabled || !settings.annotateSerp) {
    return { ok: false, error: { code: "DISABLED", message: "搜索结果标注未开启。" } };
  }
  if (!RS.hasConsent(settings)) {
    return {
      ok: false,
      error: { code: "NO_CONSENT", message: "尚未同意数据发送。请先在设置页完成首次设置。" }
    };
  }
  if (settings.privacyMode === "none") {
    return {
      ok: false,
      error: { code: "PRIVACY_LOCAL", message: "已选择仅本地评估，不会发送页面内容。" }
    };
  }
  const items = (payload && payload.items) || [];
  const max = settings.serpMaxResults || 8;
  const list = items.slice(0, max);
  if (!list.length) return { ok: true, results: {} };

  const questions = RS.questions.serpQuestions(settings);
  const t0 = Date.now();

  const settled = await pool(list, 5, async (item) => {
    const cached = await RS.storage.getCacheEntry(item.url, settings);
    if (cached && cached.result && cached.result.kind === "serp") {
      // 带上来源标记：命中旧的预判结果不能算成一次新的 API 调用，
      // 否则翻回上一页会凭空多出一堆调用次数和 token。
      return { result: cached.result, fromCache: true };
    }

    const state = {
      url: item.url,
      domain: domainOf(item.url),
      title: item.title,
      snippet: (item.snippet || "").slice(0, 400),
      engine: payload.engine || "",
      query: payload.query || "",
      focusTopics: settings.topics || []
    };
    const resp = await RS.jev.systemOne({
      state,
      questions,
      apiKey: settings.apiKey,
      model: settings.model,
      timeoutMs: settings.timeoutMs
    });
    const result = RS.questions.normalizeSerp(resp.answers, {
      model: resp.model,
      usage: resp.usage
    });
    await RS.storage.putCacheEntry(item.url, result, { title: item.title });
    return { result, fromCache: false };
  });

  let calls = 0;
  let inTok = 0;
  let outTok = 0;
  const results = {};
  let firstError = null;

  settled.forEach((s, i) => {
    const item = list[i];
    if (!s.ok) {
      if (!firstError) firstError = s.error;
      return;
    }
    const payloadValue = s.value && s.value.result ? s.value : { result: s.value, fromCache: false };
    const value = payloadValue.result;
    if (!value) return;
    results[item.url] = value;
    if (!payloadValue.fromCache) {
      calls++;
      if (value.usage) {
        inTok += value.usage.input_tokens || 0;
        outTok += value.usage.output_tokens || 0;
      }
    }
  });

  if (calls) {
    await RS.storage.bumpStats({ calls, inputTokens: inTok, outputTokens: outTok });
  }

  return {
    ok: Object.keys(results).length > 0,
    results,
    error: firstError || undefined,
    elapsedMs: Date.now() - t0
  };
}

function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch (e) {
    return "";
  }
}

/* ---------------- 消息路由 ---------------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const type = msg && msg.type;
  if (!type) return false;

  if (type === RS.MSG.EVALUATE) {
    handleEvaluate(msg.payload)
      .then(async (res) => {
        if (res.ok && res.result && sender.tab && sender.tab.id != null) {
          await paintBadge(sender.tab.id, res.result);
        }
        sendResponse(res);
      })
      .catch((e) =>
        sendResponse({ ok: false, error: { code: "FATAL", message: String(e && e.message ? e.message : e) } })
      );
    return true;
  }

  if (type === RS.MSG.EVALUATE_SERP) {
    handleSerp(msg.payload)
      .then(sendResponse)
      .catch((e) =>
        sendResponse({ ok: false, error: { code: "FATAL", message: String(e && e.message ? e.message : e) } })
      );
    return true;
  }

  if (type === RS.MSG.REQUEST_STATE) {
    (async () => {
      try {
        const settings = await RS.storage.getSettings();
        const entry = msg.url ? await RS.storage.getCacheEntry(msg.url, settings) : null;
        sendResponse({ ok: true, entry });
      } catch (e) {
        // 任何路径都必须应答：不 respond 会让发送方挂在 "port closed" 上
        sendResponse({
          ok: false,
          error: { code: "STORAGE", message: String(e && e.message ? e.message : e) }
        });
      }
    })();
    return true;
  }

  if (type === RS.MSG.OPEN_OPTIONS) {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (type === RS.MSG.SYNC_SCRIPTS) {
    syncSerpScript()
      .then(() => sendResponse({ ok: true }))
      .catch((e) =>
        sendResponse({ ok: false, error: { code: "SYNC", message: String(e && e.message ? e.message : e) } })
      );
    return true;
  }

  if (type === RS.MSG.CLEAR_BADGE) {
    chrome.action.setBadgeText({ text: "" });
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

/* ---------------- 快捷键 ---------------- */

/**
 * 快捷键是用户主动触发的入口，享有 activeTab 授权。
 * 先尝试与已注入的 HUD 对话；没有接收方时按需注入 HUD 脚本，
 * 等 HUD 挂载后再按需展开（注入本身已会启动评估，不重复 boot）。
 */
async function waitForHud(tabId) {
  for (let i = 0; i < 25; i++) {
    try {
      const st = await chrome.tabs.sendMessage(tabId, { type: RS.MSG.GET_HUD_STATE });
      if (st && st.ok && st.mounted) return st;
    } catch (e) {
      /* HUD 还在初始化 */
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  return null;
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-panel") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return;
  let first = null;
  try {
    first = await chrome.tabs.sendMessage(tab.id, { type: RS.MSG.TOGGLE_PANEL });
  } catch (e) {
    first = null;
  }
  if (first && first.ok) return;

  if (!/^https?:/i.test(tab.url || "")) return;
  if (!chrome.scripting || typeof chrome.scripting.executeScript !== "function") return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: RS.HUD_SCRIPTS });
    const st = await waitForHud(tab.id);
    if (st && !st.expanded) await chrome.tabs.sendMessage(tab.id, { type: RS.MSG.TOGGLE_PANEL });
  } catch (e) {
    /* 页面不可注入（受限站点等）或注入被拒绝，忽略 */
  }
});
