/* Read or Skip —— 设置页逻辑 */
(function (RS) {
  const $ = (id) => document.getElementById(id);
  const DAY = 24 * 60 * 60 * 1000;
  const DEFAULT_HINT = "修改后点右下角「保存并应用」";
  const DIRTY_HINT = "有未保存的修改 · 点「保存并应用」或按 Ctrl/Cmd + S";
  const PRIVACY_MODES = ["full", "titles", "none"];

  let settings = null;
  let topics = [];
  let dirty = false;
  let bound = false;
  let lastCacheCount = 0;

  const ICON = {
    close: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    check: '<svg class="ticon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    alert: '<svg class="ticon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>'
  };

  init().catch((e) => {
    setHint("加载设置失败：" + (e && e.message ? e.message : e), "error");
  });

  async function init() {
    settings = await RS.storage.getSettings();
    const consentGiven = RS.hasConsent(settings);
    const effectivePrivacy = consentGiven ? settings.privacyMode || "titles" : "titles";

    renderVersionHeader();
    $("privacyLink1").href = RS.PRIVACY_URL;
    $("privacyLink2").href = RS.PRIVACY_URL;

    document.querySelectorAll('input[name="consentPrivacy"]').forEach((radio) => {
      radio.checked = radio.value === effectivePrivacy;
    });

    $("apiKey").value = settings.apiKey || "";
    $("model").value = settings.model || RS.DEFAULT_MODEL;
    $("enabled").checked = settings.enabled !== false;
    $("showHud").checked = settings.showHud !== false;
    $("annotateSerp").checked = settings.annotateSerp === true;
    $("privacyMode").value = effectivePrivacy;
    $("privacyMode").disabled = !consentGiven;
    $("autoCollapse").value = String(settings.hudAutoCollapseMs);
    if ($("autoCollapse").value !== String(settings.hudAutoCollapseMs)) {
      // 旧版本或手工写入的自定义值不在预设档位里时，保留成一个选项，避免静默改成默认值
      const opt = document.createElement("option");
      opt.value = String(settings.hudAutoCollapseMs);
      opt.textContent = Number(settings.hudAutoCollapseMs) > 0
        ? "自定义：" + Math.round(Number(settings.hudAutoCollapseMs) / 1000) + " 秒后收起"
        : "不自动收起";
      $("autoCollapse").appendChild(opt);
      $("autoCollapse").value = opt.value;
    }
    $("excerptChars").value = settings.excerptChars;
    $("serpMaxResults").value = settings.serpMaxResults;
    $("minTextLength").value = settings.minTextLength;
    $("timeout").value = settings.timeoutMs;
    $("cacheTtl").value = Math.round(settings.cacheTtlMs / DAY);
    $("cacheLimit").value = settings.cacheLimit;
    $("siteBlocklist").value = (settings.siteBlocklist || []).join("\n");

    topics = (settings.topics || []).slice(0, 12);
    renderTopics();
    updateKeyStatus();
    renderOnboarding();
    renderPrivacyFields();

    if (!bound) {
      bound = true;
      bind();
    }
    resetDirty();
    await renderStats();
    await renderSerpPermissionState();
  }

  function bind() {
    $("toggleKey").addEventListener("click", () => {
      const el = $("apiKey");
      const show = el.type === "password";
      el.type = show ? "text" : "password";
      $("toggleKey").textContent = show ? "隐藏" : "显示";
      $("toggleKey").setAttribute("aria-pressed", show ? "true" : "false");
    });

    $("consentAgree").addEventListener("click", agreeConsent);
    $("keyGuideBtn").addEventListener("click", () => {
      $("apiKey").focus();
      if (typeof $("apiKey").scrollIntoView === "function") $("apiKey").scrollIntoView({ block: "center" });
    });

    $("topicInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "," || e.key === "，") {
        e.preventDefault();
        addTopic($("topicInput").value);
      } else if (e.key === "Backspace" && !$("topicInput").value && topics.length) {
        topics.pop();
        renderTopics();
        markDirty();
      }
    });
    $("topicInput").addEventListener("blur", () => {
      if ($("topicInput").value.trim()) addTopic($("topicInput").value);
    });
    $("topicBox").addEventListener("click", (e) => {
      if (e.target === $("topicBox")) $("topicInput").focus();
    });

    ["apiKey", "model", "privacyMode", "autoCollapse", "excerptChars", "serpMaxResults",
     "minTextLength", "timeout", "cacheTtl", "cacheLimit", "siteBlocklist"].forEach((id) => {
      const el = $(id);
      el.addEventListener("input", markDirty);
      el.addEventListener("change", markDirty);
    });
    ["showHud", "enabled", "annotateSerp"].forEach((id) =>
      $(id).addEventListener("change", markDirty)
    );

    $("apiKey").addEventListener("input", () => {
      updateKeyStatus();
      renderKeyGuide();
    });
    $("privacyMode").addEventListener("change", () => {
      renderPrivacyFields();
    });
    $("annotateSerp").addEventListener("change", () => {
      renderSerpPermissionState();
    });

    $("save").addEventListener("click", save);
    $("testBtn").addEventListener("click", testConnection);

    $("clearCache").addEventListener("click", () => {
      $("resetConfirm").hidden = true;
      $("clearCacheConfirmText").textContent =
        "将清空全部本地缓存（" + lastCacheCount + " 条，无法恢复）。";
      $("clearCacheConfirm").hidden = false;
      $("clearCacheCancel").focus();
    });
    $("clearCacheCancel").addEventListener("click", () => {
      $("clearCacheConfirm").hidden = true;
    });
    $("clearCacheConfirmBtn").addEventListener("click", async () => {
      try {
        await RS.storage.clearCache();
        $("clearCacheConfirm").hidden = true;
        await renderStats();
        setHint("缓存已清空。", "saved");
      } catch (e) {
        setHint("清空缓存失败：" + errMsg(e), "error");
      }
    });

    $("resetSettings").addEventListener("click", () => {
      $("clearCacheConfirm").hidden = true;
      $("resetConfirm").hidden = false;
      $("resetCancel").focus();
    });
    $("resetCancel").addEventListener("click", () => {
      $("resetConfirm").hidden = true;
    });
    $("resetConfirmBtn").addEventListener("click", async () => {
      try {
        await RS.storage.saveSettings(Object.assign({}, RS.DEFAULT_SETTINGS));
        $("resetConfirm").hidden = true;
        await init();
        setHint("已恢复默认设置（API Key 已清空，需要重新同意）。", "saved");
        notifyScriptSync();
      } catch (e) {
        setHint("恢复默认设置失败：" + errMsg(e), "error");
      }
    });

    window.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty) save();
        else setHint("没有需要保存的修改。", "saved");
      }
    });

    window.addEventListener("beforeunload", (e) => {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = "";
      return "";
    });

    document.querySelectorAll("#apiKey,#model,#privacyMode").forEach((el) =>
      el.addEventListener("change", () => {
        $("testResult").hidden = true;
      })
    );
  }

  function renderVersionHeader() {
    $("ver").textContent = "v" + RS.version + " · " + ((settings && settings.model) || RS.DEFAULT_MODEL);
  }

  /* ---------- 首次同意 / 未填 Key 引导 ---------- */

  async function agreeConsent() {
    const picked = document.querySelector('input[name="consentPrivacy"]:checked');
    const privacyMode = picked && PRIVACY_MODES.includes(picked.value) ? picked.value : "titles";
    const btn = $("consentAgree");
    btn.disabled = true;
    btn.textContent = "保存中…";
    try {
      settings = await RS.storage.saveSettings({
        consentVersion: RS.CONSENT_VERSION,
        privacyMode
      });
      $("privacyMode").value = privacyMode;
      $("privacyMode").disabled = false;
      renderOnboarding();
      renderPrivacyFields();
      updateKeyStatus();
      setHint("已记录你的选择。", "saved");
    } catch (e) {
      setHint("保存同意选择失败：" + errMsg(e), "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "同意并开始使用";
    }
  }

  function renderOnboarding() {
    const consentGiven = RS.hasConsent(settings);
    $("consentPanel").hidden = consentGiven;
    renderKeyGuide();
  }

  function renderKeyGuide() {
    const consentGiven = RS.hasConsent(settings);
    const mode = $("privacyMode").value || (settings && settings.privacyMode) || "titles";
    const hasKey = !!$("apiKey").value.trim();
    $("keyGuide").hidden = !(consentGiven && mode !== "none" && !hasKey);
  }

  function updateKeyStatus() {
    const has = !!$("apiKey").value.trim();
    const el = $("keyStatus");
    el.textContent = has ? "已配置" : "未配置";
    el.className = "badge" + (has ? " ok" : " warn");
  }

  function renderPrivacyFields() {
    const mode = $("privacyMode").value;
    $("excerptChars").disabled = mode !== "full";
    $("excerptChars").title = mode === "full" ? "" : "仅「发送正文摘录」模式生效";
    renderKeyGuide();
  }

  /* ---------- 主题标签 ---------- */

  function addTopic(raw) {
    const t = String(raw || "").trim().replace(/[,，]$/, "");
    if (!t) return;
    if (topics.length >= 12) {
      setHint("主题最多 12 个，先删掉一个再添加。", "error");
      return;
    }
    if (topics.some((x) => x.toLowerCase() === t.toLowerCase())) {
      $("topicInput").value = "";
      return;
    }
    topics.push(t);
    $("topicInput").value = "";
    renderTopics();
    markDirty();
  }

  function renderTopics() {
    $("topicTags").innerHTML = topics
      .map(
        (t, i) =>
          '<span class="tag">' + esc(t) +
          '<button type="button" data-i="' + i + '" aria-label="移除主题 ' + esc(t) + '" title="移除">' +
          ICON.close + "</button></span>"
      )
      .join("");
    $("topicTags").querySelectorAll("button[data-i]").forEach((b) =>
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        topics.splice(Number(b.dataset.i), 1);
        renderTopics();
        markDirty();
      })
    );
  }

  /* ---------- 保存 ---------- */

  function collect() {
    const patch = {
      apiKey: $("apiKey").value.trim(),
      model: $("model").value.trim() || RS.DEFAULT_MODEL,
      showHud: $("showHud").checked,
      enabled: $("enabled").checked,
      annotateSerp: $("annotateSerp").checked,
      privacyMode: $("privacyMode").value,
      hudAutoCollapseMs: num("autoCollapse", 0, 60000, 9000),
      excerptChars: num("excerptChars", 500, 30000, 6000),
      serpMaxResults: num("serpMaxResults", 1, 20, 8),
      minTextLength: num("minTextLength", 100, 5000, 400),
      timeoutMs: num("timeout", 1000, 30000, 8000),
      cacheTtlMs: num("cacheTtl", 1, 90, 7) * DAY,
      cacheLimit: num("cacheLimit", 50, 2000, 300),
      topics,
      siteBlocklist: $("siteBlocklist")
        .value.split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
    };
    return patch;
  }

  function num(id, lo, hi, fallback) {
    const v = Number($(id).value);
    if (!isFinite(v)) return fallback;
    return Math.max(lo, Math.min(hi, v));
  }

  async function save() {
    if (!dirty) {
      setHint("没有需要保存的修改。", "saved");
      return;
    }
    const btn = $("save");
    btn.disabled = true;
    btn.textContent = "保存中…";
    try {
      const patch = collect();
      let serpDenied = false;
      if (patch.annotateSerp) {
        const granted = await requestSerpPermission();
        if (!granted) {
          patch.annotateSerp = false;
          $("annotateSerp").checked = false;
          $("serpPermState").textContent = "未授予访问搜索引擎页面的权限，结果页标注保持关闭。";
          serpDenied = true;
        }
      }
      settings = await RS.storage.saveSettings(patch);
      dirty = false;
      setHint(
        serpDenied ? "已保存并应用（结果页标注未授权，已关闭）。" : "已保存并应用。",
        "saved"
      );
      // 回写被夹紧过的数值
      $("autoCollapse").value = String(settings.hudAutoCollapseMs);
      if ($("autoCollapse").value !== String(settings.hudAutoCollapseMs)) $("autoCollapse").value = "9000";
      $("excerptChars").value = settings.excerptChars;
      $("cacheTtl").value = Math.round(settings.cacheTtlMs / DAY);
      renderVersionHeader();
      renderOnboarding();
      updateKeyStatus();
      await renderSerpPermissionState();
      notifyScriptSync();
    } catch (e) {
      setHint("保存失败：" + errMsg(e), "error");
    } finally {
      $("save").disabled = !dirty;
      $("save").textContent = "保存并应用";
    }
  }

  function markDirty() {
    dirty = true;
    $("save").disabled = false;
    setHint(DIRTY_HINT);
  }

  function resetDirty() {
    dirty = false;
    $("save").disabled = true;
    setHint(DEFAULT_HINT);
  }

  function setHint(text, cls) {
    const el = $("saveHint");
    // 提示区不得被写成空字符串：空提示等于「静默失败」——
    // 用户看到一片空白，不知道发生了什么，只能猜扩展坏了，然后重装
    // （重装会丢掉 API Key 与全部设置，代价极高）。
    // 因此这里兜住空值：调用方传了空文本时退回一条可读的说明。
    const msg = String(text == null ? "" : text).trim();
    el.textContent = msg || "操作未完成，请重试。";
    el.className = "savehint" + (cls ? " " + cls : "");
  }
  // 暴露出来供测试直接断言这条不变量：把提示区当成一个普通元素时，
  // 「写入空串」这件事是看不见的。
  RS.__setHint = setHint;

  /* ---------- 搜索引擎可选权限 ---------- */

  async function requestSerpPermission() {
    const origins = RS.engines.allMatchPatterns();
    if (!chrome.permissions || typeof chrome.permissions.request !== "function") return true;
    try {
      if (chrome.permissions.contains && (await chrome.permissions.contains({ origins }))) return true;
      return await chrome.permissions.request({ origins });
    } catch (e) {
      return false;
    }
  }

  async function renderSerpPermissionState() {
    const state = $("serpPermState");
    const btn = $("serpGrantBtn");
    if (!chrome.permissions || typeof chrome.permissions.contains !== "function") {
      state.textContent = "";
      btn.hidden = true;
      return;
    }
    let granted = false;
    try {
      granted = await chrome.permissions.contains({ origins: RS.engines.allMatchPatterns() });
    } catch (e) {
      granted = false;
    }
    const wantSerp = $("annotateSerp").checked;
    if (granted) {
      state.textContent = "已授权访问搜索引擎页面。";
      btn.hidden = true;
    } else if (wantSerp) {
      state.textContent = "已勾选结果页标注，但尚未授权访问搜索引擎页面；保存时会请求授权。";
      btn.hidden = false;
    } else {
      state.textContent = "尚未授权访问搜索引擎页面（开启时需要授权）。";
      btn.hidden = true;
    }
    btn.onclick = async () => {
      const ok = await requestSerpPermission();
      if (!ok) {
        setHint("未授予访问搜索引擎页面的权限。", "error");
        return;
      }
      try {
        settings = await RS.storage.saveSettings({ annotateSerp: true });
        $("annotateSerp").checked = true;
        await renderSerpPermissionState();
        notifyScriptSync();
        setHint("已授权，结果页标注已启用。", "saved");
      } catch (e) {
        setHint("保存授权结果失败：" + errMsg(e), "error");
      }
    };
  }

  function notifyScriptSync() {
    try {
      const p = chrome.runtime.sendMessage({ type: RS.MSG.SYNC_SCRIPTS });
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch (e) {
      /* 后台不可用时忽略，下次启动会重新同步 */
    }
  }

  /* ---------- 测试连接 ---------- */

  async function testConnection() {
    const btn = $("testBtn");
    const box = $("testResult");
    const key = $("apiKey").value.trim();
    const model = $("model").value.trim() || RS.DEFAULT_MODEL;

    btn.disabled = true;
    btn.textContent = "测试中…";
    box.hidden = false;
    box.className = "testresult";
    box.textContent = "正在向 api.typesafe.ai 发送一次最小请求…";

    if (!key) {
      box.className = "testresult bad";
      box.textContent = "请先填写 API Key。";
      btn.disabled = false;
      btn.textContent = "测试连接";
      return;
    }

    const t0 = performance.now();
    try {
      const resp = await RS.jev.systemOne({
        apiKey: key,
        model,
        timeoutMs: 15000,
        maxRetries: 0,
        state: "Read or Skip 正在测试与 TypeSafe Jev 的连接。",
        questions: {
          alive: { type: "noul", instructions: "Is this message a connection test?" }
        }
      });
      const ms = Math.round(performance.now() - t0);
      const u = resp.usage || {};
      box.className = "testresult ok";
      box.innerHTML =
        ICON.check + " 连接成功 · 模型返回 <b>" + esc(resp.model) + "</b> · 往返 " + ms + "ms" +
        "<small>输入 " + (u.input_tokens || 0) + " tokens / 输出 " + (u.output_tokens || 0) +
        " tokens（输出免费）。这个延迟就是浮层判定的典型耗时量级。</small>";
      setHint("连接正常。点右下角「保存并应用」生效。", "saved");
    } catch (e) {
      box.className = "testresult bad";
      box.innerHTML =
        ICON.alert + " " + esc(e && e.message ? e.message : String(e)) +
        "<small>常见原因：Key 复制时带了空格、账号还没有拿到 Jev 早期访问权限、或网络无法访问 api.typesafe.ai。</small>";
      setHint("连接失败。", "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "测试连接";
    }
  }

  /* ---------- 统计 ---------- */

  async function renderStats() {
    const s = await RS.storage.getStats();
    const c = await RS.storage.cacheStats();
    lastCacheCount = c.count;
    const v = s.verdicts || {};
    const tokens = (s.inputTokens || 0) + (s.outputTokens || 0);
    // 输入价 $0.042 / 1M tokens，按 7.1 汇率折算人民币
    const cost = ((s.inputTokens || 0) / 1e6) * 0.042 * 7.1;

    const items = [
      ["累计评估页数", s.pages || 0],
      ["模型调用次数", s.calls || 0],
      ["建议跳过", v.skip || 0],
      ["累计消耗 token", tokens.toLocaleString("zh-CN")],
      ["估算花费", "¥" + cost.toFixed(4)],
      ["缓存条目", c.count + " / " + (settings ? settings.cacheLimit : "-")],
      ["缓存体积", RS.heuristics ? RS.heuristics.formatBytes(c.bytes) : c.bytes + " B"],
      ["判定分布", "读 " + (v.read || 0) + " · 扫 " + (v.skim || 0) + " · 跳 " + (v.skip || 0)]
    ];

    $("statgrid").innerHTML = items
      .map(([k, val]) => '<div class="stat"><div class="k">' + esc(k) + '</div><div class="v">' + esc(String(val)) + "</div></div>")
      .join("");
    $("clearCache").textContent = "清空缓存（" + c.count + " 条）";
  }

  function errMsg(e) {
    return e && e.message ? e.message : String(e);
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );
  }
})(globalThis.RS);
