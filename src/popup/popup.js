/* Read or Skip —— 弹窗逻辑 */
(function (RS) {
  const $ = (id) => document.getElementById(id);
  let tabId = null;
  let settings = null;
  let currentHost = "";
  let reevalTimer = 0;

  const ICON = {
    warn: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
    alert: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>'
  };

  // 启动失败必须给出可读原因。以前这里是 `init().catch(() => {})` ——
  // 存储读失败时弹窗会永久停在「正在读取当前页面…」的转圈上，
  // 一个字的原因都没有，用户只能猜扩展坏了，然后重装（重装会丢掉
  // API Key 与全部设置）。HUD 侧早就改掉了这个反模式，弹窗这边对齐。
  init().catch((e) => {
    showUnsupported("扩展没能启动", "原因：" + (e && e.message ? e.message : e) + "。请重试；若持续失败，重装扩展会丢失设置，请先备份 API Key。");
  });

  async function init() {
    settings = await RS.storage.getSettings();
    $("tg-hud").checked = settings.showHud !== false;
    $("tg-serp").checked = settings.annotateSerp === true;
    $("guidePolicy").href = RS.PRIVACY_URL;
    bindToggles(settings);
    $("gear").addEventListener("click", openOptions);
    renderShortcutHint();

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab && tab.id;

    if (!tabId) {
      showUnsupported("页面还没就绪", "无法获取当前标签页。");
      return;
    }

    const url = (tab && tab.url) || "";
    const injectable = /^https?:/i.test(url);
    if (!injectable) {
      showUnsupported("浏览器内部页面", "内部页面、本地文件与扩展页都不允许扩展注入脚本。换个网页再试。");
      return;
    }

    // 首次同意之前不联系页面、不抽取正文、不发任何评估请求
    if (!RS.hasConsent(settings)) {
      showGuide(
        "先确认数据怎么用",
        "模型判定需要把当前页的地址与标题等信息发送给 api.typesafe.ai。默认只发送标题与摘要，不发送正文；也可以选择仅本地初判。",
        "打开设置完成首次设置"
      );
      return;
    }

    // 已同意但没填 Key：不注入页面、不显示会误导的初判结论
    if (!settings.apiKey && settings.privacyMode !== "none") {
      showGuide(
        "先填写 TypeSafe API Key",
        "填写 Key 后模型才会给出最终结论；未配置前扩展只做本地初判，不会发送页面内容。",
        "填写 API Key"
      );
      return;
    }

    // 误点「屏蔽此站」必须有退路：当前站点在黑名单里时给出解除入口
    currentHost = hostnameOf(url);
    renderUnblockRow(settings);
    renderPauseRow(settings, url);

    let res = await fetchHudState(tabId);
    if (!res || !res.ok) {
      // 没有静态全站注入：由用户主动打开弹窗（activeTab）时按需注入 HUD
      const injected = await injectHud(tabId);
      res = injected ? await waitForHudState(tabId) : await fetchHudState(tabId);
    }

    if (!res || !res.ok) {
      showUnsupported(
        "页面还没就绪",
        "扩展可能刚安装或刚更新，页面还没加载它。刷新后重试。",
        { actionLabel: "刷新页面", onAction: reloadTab }
      );
    } else if (res.guide === "consent" || res.skipped === "consent" || (res.evalError && res.evalError.code === "NO_CONSENT")) {
      showGuide(
        "先确认数据怎么用",
        "模型判定需要把当前页的地址与标题等信息发送给 api.typesafe.ai。默认只发送标题与摘要，不发送正文；也可以选择仅本地初判。",
        "打开设置完成首次设置"
      );
    } else if (
      res.guide === "nokey" ||
      (res.evalError && res.evalError.code === "NO_KEY") ||
      (res.result && res.result.source === "heuristic" && !settings.apiKey && settings.privacyMode !== "none")
    ) {
      showGuide(
        "先填写 TypeSafe API Key",
        "填写 Key 后模型才会给出最终结论；未配置前扩展只做本地初判，不会发送页面内容。",
        "填写 API Key"
      );
    } else if (res.skipped === "serp") {
      showUnsupported("搜索结果页", "等级与可信度已经直接标在每条结果上，不再弹浮层。");
    } else if (res.skipped === "off") {
      showUnsupported("浮层已关闭", "浮层已在设置里关闭。打开上方「页面浮层」开关即可恢复。");
    } else if (res.skipped === "blocked") {
      const pausedUntil = RS.heuristics.pauseStateOf(url, settings);
      if (pausedUntil) {
        showUnsupported("站点已暂停", "此站点已暂停评估，到点自动恢复；下方「恢复评估」可随时提前恢复。");
      } else {
        showUnsupported(
          "站点已跳过评估",
          "此站点已加入跳过评估的名单，浮层不再出现。下方「解除屏蔽」可随时恢复。"
        );
      }
    } else if (res.skipped === "not-readable") {
      showUnsupported("不是可读页面", "这不是一个可读的正文页（可能是应用页、登录页或非 HTML 内容）。");
    } else if (res.skipped === "error") {
      // 初始化抛错时，页面上只会有一张「出错」卡片。这里补上原因和下一步，
      // 否则用户看到的是一个说不清为什么存在的红条。
      showUnsupported(
        "浮层没能启动",
        res.error ? `原因：${res.error}。刷新页面可重试。` : "刷新页面可重试。",
        { alert: true, actionLabel: "重新加载页面", onAction: reloadTab }
      );
    } else if (!res.result) {
      showUnsupported("页面还没就绪", "页面已就绪，但还没有产生判定结果。点下方「重新评估」试试。", {
        actionLabel: "刷新页面",
        onAction: reloadTab
      });
    } else {
      renderResult(res.result, res.page, {
        busy: res.busy,
        evalError: res.evalError,
        localOnly: res.result.localOnly || settings.privacyMode === "none"
      });
    }

    renderStats();
  }

  function bindToggles() {
    $("tg-hud").addEventListener("change", (e) => RS.storage.saveSettings({ showHud: e.target.checked }));
    $("tg-serp").addEventListener("change", async (e) => {
      const want = e.target.checked;
      const hint = $("serpHint");
      if (!want) {
        hint.hidden = true;
        await RS.storage.saveSettings({ annotateSerp: false });
        notifyScriptSync();
        return;
      }
      const granted = await requestSerpPermission();
      if (!granted) {
        e.target.checked = false;
        hint.hidden = false;
        hint.textContent = "需要授权访问搜索引擎页面才能开启结果页标注。";
        return;
      }
      hint.hidden = true;
      await RS.storage.saveSettings({ annotateSerp: true });
      notifyScriptSync();
    });

    $("reeval").addEventListener("click", async () => {
      const btn = $("reeval");
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = "评估中…（结果见浮层）";
      clearTimeout(reevalTimer);
      setLiveStatus("正在重新评估，结果也会显示在页面浮层里。");

      // 不再固定 900ms 后强制关弹窗：弹窗会被浏览器随时关掉，
      // 结果主载体是页面浮层；这里尽量等待并刷新结论，等不到就提示用户去浮层看。
      try {
        await chrome.tabs.sendMessage(tabId, { type: RS.MSG.FORCE_REFRESH });
      } catch (e) {}
      await refreshUntilDone(btn, 0);
    });
  }

  function setLiveStatus(text) {
    const el = $("liveStatus");
    if (el) el.textContent = text;
  }

  async function refreshUntilDone(btn, attempt) {
    const maxAttempts = 32; // 约 8 秒；超时后放开按钮，不强制关闭
    const res = await fetchHudState(tabId);
    if (res && res.ok && res.result && !res.busy) {
      renderResult(res.result, res.page, {
        busy: false,
        evalError: res.evalError,
        localOnly: res.result.localOnly || settings.privacyMode === "none"
      });
      btn.disabled = false;
      btn.textContent = "重新评估";
      setLiveStatus("评估完成。");
      if (res.evalError) showInlineError(res.evalError);
      return;
    }
    if (attempt >= maxAttempts) {
      btn.disabled = false;
      btn.textContent = "重新评估";
      setLiveStatus("评估仍未完成，结果到达后会显示在页面浮层里。");
      return;
    }
    reevalTimer = setTimeout(() => {
      void refreshUntilDone(btn, attempt + 1);
    }, 250);
  }

  function showInlineError(err) {
    const status = $("evalstatus");
    if (!status) return;
    status.hidden = false;
    status.textContent = "评估失败：" + ((err && err.message) || "请稍后重试") + "。";
    setLiveStatus(status.textContent);
  }

  async function renderShortcutHint() {
    const el = $("shortcutHint");
    if (!el) return;
    let shortcut = "Alt+Shift+R";
    try {
      if (chrome.commands && typeof chrome.commands.getAll === "function") {
        const all = await chrome.commands.getAll();
        const cmd = (all || []).find((c) => c && c.name === "toggle-panel");
        if (cmd && cmd.shortcut) shortcut = cmd.shortcut;
      }
    } catch (e) {
      /* 读不到绑定就显示默认快捷键 */
    }
    el.textContent = "快捷键：" + shortcut;
  }

  function reloadTab() {
    try {
      if (chrome.tabs && typeof chrome.tabs.reload === "function" && tabId) {
        chrome.tabs.reload(tabId);
        window.close();
        return;
      }
    } catch (e) {}
    try {
      window.location.reload();
    } catch (e) {}
  }

  async function fetchHudState(id) {
    try {
      return await chrome.tabs.sendMessage(id, { type: RS.MSG.GET_HUD_STATE });
    } catch (e) {
      return null;
    }
  }

  async function injectHud(id) {
    if (!chrome.scripting || typeof chrome.scripting.executeScript !== "function") return false;
    try {
      await chrome.scripting.executeScript({ target: { tabId: id }, files: RS.HUD_SCRIPTS });
      return true;
    } catch (e) {
      return false;
    }
  }

  async function waitForHudState(id) {
    let last = null;
    for (let i = 0; i < 15; i++) {
      const res = await fetchHudState(id);
      if (res && res.ok) {
        last = res;
        if (res.mounted || res.skipped || res.result || res.guide) return res;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    return last;
  }

  async function requestSerpPermission() {
    if (!chrome.permissions || typeof chrome.permissions.request !== "function") return true;
    try {
      return await chrome.permissions.request({ origins: RS.engines.allMatchPatterns() });
    } catch (e) {
      return false;
    }
  }

  function notifyScriptSync() {
    try {
      const p = chrome.runtime.sendMessage({ type: RS.MSG.SYNC_SCRIPTS });
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch (e) {
      /* 后台不可用时忽略，下次启动会重新同步 */
    }
  }

  function openOptions() {
    chrome.runtime.openOptionsPage();
    window.close();
  }

  function showGuide(title, desc, actionLabel) {
    $("loading").hidden = true;
    $("card").hidden = true;
    $("unsupported").hidden = true;
    $("guide").hidden = false;
    $("toggles").hidden = true;
    $("stats").hidden = true;
    $("footer").hidden = true;
    $("guideTitle").textContent = title;
    $("guideDesc").textContent = desc;
    const btn = $("guideAction");
    btn.textContent = actionLabel;
    btn.onclick = openOptions;
  }

  function showUnsupported(title, desc, opts) {
    opts = opts || {};
    $("loading").hidden = true;
    $("card").hidden = true;
    $("guide").hidden = true;
    $("unsupported").hidden = false;
    $("unsupported").setAttribute("role", opts.alert ? "alert" : "status");
    $("utitle").textContent = title;
    $("udesc").textContent = desc;
    const actionBtn = $("unsupportedAction");
    if (actionBtn) {
      const hasAction = typeof opts.onAction === "function" && opts.actionLabel;
      actionBtn.hidden = !hasAction;
      actionBtn.textContent = hasAction ? opts.actionLabel : "";
      actionBtn.onclick = hasAction ? opts.onAction : null;
    }
  }

  function renderResult(r, page, opts) {
    opts = opts || {};
    $("loading").hidden = true;
    $("unsupported").hidden = true;
    $("guide").hidden = true;
    $("card").hidden = false;

    const heuristic = r.source === "heuristic";
    const v = RS.VERDICT[r.verdict] || RS.VERDICT.unknown;
    const score = composite(r);
    // 判定色只用于最终结论；初判一律中性降权。颜色走 --rs-* 变量以便深浅主题都达标。
    const colorMap = {
      read: "var(--rs-read)",
      skim: "var(--rs-skim)",
      skip: "var(--rs-skip)",
      pending: "var(--rs-accent)",
      error: "var(--rs-danger)"
    };
    const verdictColor = heuristic ? "var(--rs-text-2)" : (colorMap[r.verdict] || "var(--rs-skip)");
    $("card").classList.toggle("heuristic", heuristic);

    $("verdictwrap").hidden = false;
    $("vlabel").textContent = heuristic ? "本地初判" : v.label;
    $("vlabel").style.color = verdictColor;
    const layer = $("layer");
    if (heuristic) {
      layer.hidden = false;
      layer.textContent = opts.localOnly || r.localOnly ? "仅本地模式" : "不作最终结论";
    } else {
      layer.hidden = true;
      layer.textContent = "";
    }
    $("score").textContent = score == null ? "–" : score + "%";
    $("score").setAttribute("aria-label", score == null ? "综合分未知" : "综合分 " + score + "%");

    const status = $("evalstatus");
    if (heuristic) {
      status.hidden = false;
      status.textContent =
        opts.localOnly || r.localOnly
          ? "仅本地模式：页面内容未发送给任何服务。"
          : opts.evalError
            ? "模型评估未完成：以上是本地初判，不是最终结论。"
            : "模型评估中… 结果到达后会在页面浮层更新。";
    } else {
      status.hidden = true;
      status.textContent = "";
    }
    $("vreason").textContent = r.reason || "";

    const rows = [
      [RS.METRIC_LABEL.relevance, r.relevance],
      [RS.METRIC_LABEL.novelty, r.novelty],
      [RS.METRIC_LABEL.credibility, r.credibility],
      [RS.METRIC_LABEL.timelessness, r.timelessness]
    ].filter((x) => typeof x[1] === "number");

    if (rows.length) {
      $("metrics").hidden = false;
      $("metrics").innerHTML = rows
        .map(
          ([label, val]) =>
            '<div class="metric"><span class="mlabel">' + label + "</span>" +
            '<span class="track" role="progressbar" aria-label="' + label + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + val + '">' +
            '<span class="fill" style="width:' + Math.max(2, val) + '%"></span></span>' +
            '<span class="mval">' + val + "%</span></div>"
        )
        .join("");
    } else {
      $("metrics").hidden = true;
    }

    const chips = [];
    if (r.warning === "redundant") {
      chips.push('<span class="chip warn">' + ICON.warn + "可能没有太多新信息</span>");
    }
    if (r.valueKey || r.value) {
      const k = r.valueKey || r.value;
      // 与 hud.js 保持一致：查不到标签就回退到原文，而原文必须转义 ——
      // valueKey 来自模型返回，缓存里的旧结果也可能带任意值。
      chips.push('<span class="chip">阅读价值 <b>' + esc(RS.VALUE_LABEL[k] || "–") + "</b></span>");
    }
    if (r.contentType) {
      // 与 hud.js 的 chipsHTML 保持一致：查不到标签就回退到原文，
      // 而原文必须转义 —— contentType 来自模型返回，缓存里的旧版本结果也可能带任意值。
      chips.push('<span class="chip">' + esc(RS.CONTENT_TYPE_LABEL[r.contentType] || r.contentType) + "</span>");
    }
    if (r.readingMinutes) {
      // 与 hud.js 的 chips 保持一致：readingMinutes 必须转义 ——
      // 它可能来自缓存里的旧结果，值里带 < 时会变成真实元素节点。
      chips.push('<span class="chip">约 <b>' + esc(String(r.readingMinutes)) + "</b> 分钟</span>");
    }
    if (r.lowConfidence) {
      chips.push('<span class="chip warn">' + ICON.alert + "置信度偏低 " + Math.round(r.confidence * 100) + "%</span>");
    }
    if (chips.length) {
      $("chips").hidden = false;
      $("chips").innerHTML = chips.join("");
    } else {
      $("chips").hidden = true;
      $("chips").innerHTML = "";
    }

    const meta = [];
    const src = RS.SOURCE_LABEL[r.source] || r.source;
    if (src && !heuristic) meta.push(src);
    if (r.model) meta.push(String(r.model));
    if (r.elapsedMs != null) meta.push("耗时 " + r.elapsedMs + "ms");
    if (page && page.charCount) meta.push(page.charCount.toLocaleString("zh-CN") + " 字");
    if (page && page.domain) meta.push(page.domain);
    $("metaline").hidden = false;
    $("metaline").innerHTML = meta.map(esc).join('<span class="sep">·</span>');
  }

  async function renderStats() {
    const s = await RS.storage.getStats();
    const cache = await RS.storage.cacheStats();
    $("stats").innerHTML =
      "<span>已评估 <b>" + (s.pages || 0) + "</b> 页 · 建议跳过 <b>" +
      ((s.verdicts && s.verdicts.skip) || 0) + "</b> 页</span>" +
      "<span>缓存 <b>" + cache.count + "</b> 条</span>";
  }

  function composite(r) {
    if (typeof r.relevance === "number" && typeof r.novelty !== "number") {
      return Math.round(r.relevance * 0.65 + (r.credibility || 50) * 0.35);
    }
    const parts = [];
    if (typeof r.relevance === "number") parts.push([r.relevance, 0.45]);
    if (typeof r.novelty === "number") parts.push([r.novelty, 0.3]);
    if (typeof r.credibility === "number") parts.push([r.credibility, 0.25]);
    if (!parts.length) return null;
    const total = parts.reduce((a, p) => a + p[1], 0);
    return Math.round(parts.reduce((a, p) => a + p[0] * p[1], 0) / total);
  }

  /** 主机名是否被黑名单条目拦下：与 heuristics.isBlocked 的域名条目规则一致 */
  function hostMatchesBlocklist(host, list) {
    if (!host) return false;
    return (list || []).some((entry) => {
      const e = String(entry || "").toLowerCase();
      if (!e) return false;
      if (!e.includes("/") && e.includes(".") && !e.startsWith(".") && !e.endsWith(".")) {
        return host === e || host.endsWith("." + e);
      }
      return false;
    });
  }

  function hostnameOf(url) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch (e) {
      return "";
    }
  }

  /** 当前站点已被屏蔽时显示解除入口；点击后从黑名单移除并给出反馈 */
  function renderUnblockRow(settings) {
    if (!currentHost) return;
    if (!hostMatchesBlocklist(currentHost, (settings && settings.siteBlocklist) || [])) return;
    $("unblockHost").textContent = currentHost;
    $("unblockRow").hidden = false;
    $("unblockBtn").addEventListener("click", async () => {
      const cur = ((await RS.storage.getSettings()).siteBlocklist) || [];
      const next = cur.filter((entry) => !hostMatchesBlocklist(currentHost, [entry]));
      await RS.storage.saveSettings({ siteBlocklist: next });
      $("unblockLabel").innerHTML = "已解除屏蔽<small>刷新页面后浮层会重新出现</small>";
      $("unblockBtn").hidden = true;
    });
  }

  /** 当前站点处于分站点暂停期时显示恢复入口；与 heuristics.pauseStateOf 同一套判定 */
  function renderPauseRow(settings, url) {
    const until = RS.heuristics.pauseStateOf(url, settings);
    if (!until || !currentHost) return;
    const d = new Date(until);
    const hhmm =
      String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    // 重写时必须保留 <small id="pauseHost">，否则外部按 id 取主机名会拿到 null
    $("pauseLabel").innerHTML =
      "此站点已暂停至 " + esc(hhmm) + "<small id=\"pauseHost\">" + esc(currentHost) + "</small>";
    $("pauseRow").hidden = false;
    $("pauseBtn").addEventListener("click", async () => {
      const cur = ((await RS.storage.getSettings()).pausedSites) || {};
      delete cur[currentHost];
      await RS.storage.saveSettings({ pausedSites: cur });
      $("pauseLabel").innerHTML = "已恢复评估<small>刷新页面后浮层会重新出现</small>";
      $("pauseBtn").hidden = true;
    });
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );
  }
})(globalThis.RS);
