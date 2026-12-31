/**
 * 页面浮层（hud.js）。
 * 这是用户唯一直接看到的东西：挂载条件错了会"什么都不弹"，渲染错了会显示假数字。
 */
import { describe, it } from "../harness/registry.mjs";
import * as a from "../harness/assert.mjs";
import { createEnv, loadContentScript, waitFor, sleep } from "../harness/env.mjs";
import { dispatch } from "../harness/chrome-mock.mjs";

const LONG_CN = "这是一段用于测试的正文内容，长度足够让启发式打分认为它是一篇真实文章。".repeat(20);

function articleHtml(title = "浏览器扩展开发实战：Service Worker 生命周期") {
  return (
    "<!doctype html><html lang='zh-CN'><head><title>" +
    title +
    "</title><meta name='description' content='摘要'></head><body><article><h1>" +
    title +
    "</h1><p>" +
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
      usage: { input_tokens: 900, output_tokens: 200 },
      reason: "内容新且来源可信。",
      elapsedMs: 380,
      at: Date.now()
    },
    over
  );
}

function bootHud(url, html, chromeOpts = {}) {
  const store = Object.assign({}, chromeOpts.store || {});
  store["rs.settings"] = Object.assign(
    { consentVersion: 1, apiKey: "apikey_test" },
    store["rs.settings"] || {}
  );
  const env = createEnv({
    url,
    html,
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

function askState(env) {
  return dispatch(env.chrome.__listeners.message, { type: "RS_GET_HUD_STATE" }, {});
}

describe("hud / 挂载条件", () => {
  it("普通文章页：先出本地估算，模型结果到达后原地升级", async () => {
    // 用受控的 promise 卡住模型响应，才能稳定断言"阶段一"的界面
    let release;
    const pending = new Promise((r) => {
      release = r;
    });
    const env = bootHud("https://example.com/post/service-worker", articleHtml(), {
      onRuntimeSendMessage: () => pending
    });
    await waitFor(() => shadow(env), { label: "浮层挂载" });
    await waitFor(() => shadow(env).querySelector(".plabel").textContent === "初判", {
      label: "进入初判态"
    });

    const root = shadow(env);
    a.ok(root.querySelector(".pill"), "应有角标");
    a.ok(root.querySelector(".card"), "应有卡片");
    a.includes(root.querySelector(".card").innerHTML, "初判", "初判必须自报来源，不能冒充模型结论");
    a.includes(root.querySelector(".card").innerHTML, "本地初判", "初始层应明确写本地初判");
    a.includes(root.querySelector(".card").innerHTML, "不作最终结论", "初判必须标注不是最终结论");
    a.includes(root.querySelector(".card").innerHTML, "模型评估中", "应说明模型仍在评估");
    a.notIncludes(root.querySelector(".card").innerHTML, "jev", "模型还没回来就不该出现模型名");

    release({ ok: true, result: modelResult() });
    await waitFor(() => shadow(env).querySelector(".plabel").textContent === "值得读", {
      label: "升级为模型结论"
    });

    const root2 = shadow(env);
    a.notIncludes(root2.querySelector(".card").innerHTML, "初判", "升级后不该再显示初判标记");
    a.equal(root2.querySelector(".pscore").textContent, "88%", "综合分 = 94×.45 + 78×.3 + 88×.25");
    a.includes(root2.querySelector(".card").innerHTML, "相关度");
    a.includes(root2.querySelector(".card").innerHTML, "94%");
    a.includes(root2.querySelector(".card").innerHTML, "新信息");
    a.includes(root2.querySelector(".card").innerHTML, "78%");
    a.includes(root2.querySelector(".card").innerHTML, "可信度");
    a.includes(root2.querySelector(".card").innerHTML, "阅读价值");
    a.includes(root2.querySelector(".card").innerHTML, "值得认真读");
    a.equal(root2.querySelector(".warn"), null, "没有警告时不该出现警告条");
  });

  it("渲染在 Shadow DOM 里，宿主页拿不到样式、也污染不到它", async () => {
    const env = bootHud("https://example.com/post/x", articleHtml());
    await waitFor(() => shadow(env), { label: "浮层挂载" });
    const host = env.doc.getElementById("read-or-skip-host");
    a.ok(host.attachShadow === undefined || host.shadowRoot, "应使用 Shadow DOM");
    a.equal(env.doc.querySelector(".rs-pill"), null, "浮层元素不该出现在宿主文档树里");
    a.gt(shadow(env).querySelector("style").textContent.length, 1000, "样式应内联在 shadow 里");
  });

  it("搜索结果页让位给结果标注，不弹浮层", async () => {
    const env = bootHud(
      "https://www.google.com/search?q=manifest+v3",
      "<!doctype html><html><body><div id='search'></div></body></html>",
      { store: { "rs.settings": { annotateSerp: true } } }
    );
    await sleep(150);
    a.equal(shadow(env), null, "结果页不该挂浮层");
    const st = await askState(env);
    a.equal(st.ok, true);
    a.equal(st.skipped, "serp", "应说明是「结果页交给标注脚本」");
    a.equal(env.chrome.__log.runtimeSendMessage.length, 0, "不该发评估请求，省 token");
  });

  it("未同意前：显示同意引导卡，不抽取正文、不发评估请求", async () => {
    const env = bootHud("https://example.com/post/consent", articleHtml(), {
      store: { "rs.settings": { consentVersion: 0 } }
    });
    await waitFor(() => shadow(env) && shadow(env).querySelector(".card.guide"), { label: "同意引导卡" });
    const card = shadow(env).querySelector(".card.guide");
    a.includes(card.textContent, "先确认数据怎么用");
    a.includes(card.textContent, "打开设置完成首次设置");
    a.equal(env.chrome.__log.runtimeSendMessage.length, 0, "未同意不得调用评估接口");
    a.equal(card.innerHTML.includes("可以跳过"), false, "未同意时不得显示判定结论");
  });

  it("仅本地模式（privacyMode=none）：显示本地初判，不发任何模型请求", async () => {
    const env = bootHud("https://example.com/post/local", articleHtml(), {
      store: { "rs.settings": { privacyMode: "none" } }
    });
    await waitFor(() => shadow(env) && shadow(env).querySelector(".card.heuristic"), { label: "本地初判卡片" });
    const root = shadow(env);
    a.includes(root.querySelector(".card").textContent, "仅本地模式");
    a.includes(root.querySelector(".card").textContent, "本地初判");
    a.equal(env.chrome.__log.runtimeSendMessage.length, 0, "仅本地模式不得发评估请求");
  });

  it("关掉结果页标注后，结果页仍然弹浮层（否则两边都不管）", async () => {
    const env = bootHud("https://www.google.com/search?q=x", articleHtml(), {
      store: { "rs.settings": { annotateSerp: false } }
    });
    await waitFor(() => shadow(env), { label: "浮层挂载" });
    a.ok(shadow(env).querySelector(".pill"));
  });

  it("总开关关闭时完全不动", async () => {
    const env = bootHud("https://example.com/post/x", articleHtml(), {
      store: { "rs.settings": { enabled: false } }
    });
    await sleep(120);
    a.equal(shadow(env), null);
    a.equal((await askState(env)).skipped, "off");
  });

  it("浮层开关关闭时不挂载", async () => {
    const env = bootHud("https://example.com/post/x", articleHtml(), {
      store: { "rs.settings": { showHud: false } }
    });
    await sleep(120);
    a.equal(shadow(env), null);
    a.equal((await askState(env)).skipped, "off");
  });

  it("黑名单站点不挂载", async () => {
    const env = bootHud("https://mail.google.com/mail/u/0", articleHtml());
    await sleep(120);
    a.equal(shadow(env), null);
    a.equal((await askState(env)).skipped, "blocked");
  });

  it("登录页之类的非正文页不挂载", async () => {
    // 注意别用 /signin：那种路径会先命中站点黑名单，测不到"非正文页"这条分支
    const env = bootHud(
      "https://example.com/auth/step2",
      "<!doctype html><html><body><input type='password'><p>请继续验证</p></body></html>"
    );
    await sleep(150);
    a.equal(shadow(env), null);
    a.equal((await askState(env)).skipped, "not-readable");
  });
});

describe("hud / 内容与状态", () => {
  it("命中缓存时不发请求也能先给出结论", async () => {
    const url = "https://example.com/post/cached";
    const env = bootHud(url, articleHtml(), {
      store: {
        "rs.cache": {
          [url]: { at: Date.now(), partial: false, title: "缓存标题", result: modelResult({ relevance: 91 }) }
        }
      },
      onRuntimeSendMessage: () => Promise.resolve({ ok: true, result: modelResult({ relevance: 91 }), from: "cache" })
    });
    await waitFor(() => shadow(env), { label: "浮层挂载" });
    await waitFor(() => shadow(env).querySelector(".card").innerHTML.includes("91%"), { label: "渲染缓存结果" });
    a.ok(true);
  });

  it("重复度偏高时打出「可能没有太多新信息」警告", async () => {
    const env = bootHud("https://example.com/post/dup", articleHtml(), {
      onRuntimeSendMessage: () =>
        Promise.resolve({
          ok: true,
          result: modelResult({ warning: "redundant", redundancy: 0.72, reason: "⚠️ 可能没有太多新信息：与你已掌握的内容高度重复。" })
        })
    });
    await waitFor(() => shadow(env) && shadow(env).querySelector(".warn"), { label: "警告条出现" });
    a.includes(shadow(env).querySelector(".warn").textContent, "可能没有太多新信息");
  });

  it("模型置信度偏低时提示用户自己扫一眼", async () => {
    const env = bootHud("https://example.com/post/lowconf", articleHtml(), {
      onRuntimeSendMessage: () =>
        Promise.resolve({ ok: true, result: modelResult({ confidence: 0.31, lowConfidence: true }) })
    });
    await waitFor(() => shadow(env) && shadow(env).querySelector(".warn"), { label: "低置信提示出现" });
    a.includes(shadow(env).querySelector(".warn").textContent, "31%");
  });

  it("后台报错（未配置 Key）时显示引导卡与打开设置入口，不把初判当最终结论", async () => {
    const env = bootHud("https://example.com/post/nokey", articleHtml(), {
      onRuntimeSendMessage: () =>
        Promise.resolve({ ok: false, error: { code: "NO_KEY", message: "尚未配置 TypeSafe API Key。" } })
    });
    await waitFor(() => shadow(env) && shadow(env).querySelector(".card.guide"), { label: "引导卡出现" });
    const card = shadow(env).querySelector(".card.guide");
    a.includes(card.textContent, "尚未配置");
    a.includes(card.textContent, "打开设置");
    a.equal(card.textContent.includes("可以跳过"), false, "未配置 Key 时不得把初判画成结论");
    card.querySelector("[data-act='options']").dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    await waitFor(
      () => env.chrome.__log.runtimeSendMessage.some((m) => m && m.type === env.win.RS.MSG.OPEN_OPTIONS),
      { label: "发出打开设置的消息" }
    );
    a.ok(true);
  });

  it("后台彻底联系不上时降级保留本地估算，不白屏", async () => {
    const env = bootHud("https://example.com/post/ipc", articleHtml(), {
      onRuntimeSendMessage: () => Promise.reject(new Error("message port closed"))
    });
    await waitFor(() => shadow(env), { label: "浮层挂载" });
    await waitFor(() => shadow(env).querySelector(".warn.err"), { label: "错误条出现" });
    a.includes(shadow(env).querySelector(".warn.err").textContent, "无法连接");
    a.notEqual(shadow(env).querySelector(".plabel").textContent, "", "本地初判仍应可见");
    a.includes(shadow(env).querySelector(".card").textContent, "本地初判");
    a.includes(shadow(env).querySelector(".card").textContent, "模型评估未完成");
  });

  it("卡片上的字段随后台返回的判定变化（跳过 → 灰蓝色系）", async () => {
    const env = bootHud("https://example.com/post/skip", articleHtml(), {
      onRuntimeSendMessage: () =>
        Promise.resolve({
          ok: true,
          result: modelResult({
            verdict: "skip",
            relevance: 12,
            novelty: 8,
            credibility: 30,
            value: "low",
            valueKey: "low",
            reason: "与当前关注方向关系不大。"
          })
        })
    });
    await waitFor(() => shadow(env).querySelector(".plabel").textContent === "可跳过", { label: "切到跳过" });
    a.includes(shadow(env).querySelector(".card").innerHTML, "可以跳过");
    a.includes(shadow(env).querySelector(".card").innerHTML, "低");
  });
});

describe("hud / 交互", () => {
  it("点角标能展开卡片，再点收起", async () => {
    // 把自动收起压到 60ms，才能在测试里稳定观察到"收起态"
    const env = bootHud("https://example.com/post/x", articleHtml(), {
      store: { "rs.settings": { hudAutoCollapseMs: 60 } }
    });
    await waitFor(() => shadow(env) && shadow(env).querySelector(".pill").style.display === "flex", {
      label: "自动收起到角标"
    });
    const root = shadow(env);
    root.querySelector(".pill").dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    a.equal(root.querySelector(".card").style.display, "block", "点击后卡片应可见");
    root.querySelector(".pill").dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    a.equal(root.querySelector(".card").style.display, "none", "再点应收起");
  });

  it("RS_TOGGLE_PANEL 消息能开关浮层（快捷键由 chrome.commands 统一路由）", async () => {
    const env = bootHud("https://example.com/post/x", articleHtml());
    await waitFor(() => shadow(env) && shadow(env).querySelector(".card").style.display === "block", {
      label: "卡片展开"
    });

    const res = await dispatch(env.chrome.__listeners.message, { type: "RS_TOGGLE_PANEL" }, {});
    a.equal(res.ok, true);
    a.equal(shadow(env).querySelector(".card").style.display, "none", "第一次切换应收起");

    await dispatch(env.chrome.__listeners.message, { type: "RS_TOGGLE_PANEL" }, {});
    a.equal(shadow(env).querySelector(".card").style.display, "block", "第二次切换应展开");
  });

  it("页面级 Alt+Shift+R 不再双触发；Escape 只在指针悬停浮层时响应", async () => {
    const env = bootHud("https://example.com/post/x", articleHtml());
    await waitFor(() => shadow(env) && shadow(env).querySelector(".card").style.display === "block", {
      label: "卡片展开"
    });

    // 快捷键只走 chrome.commands → RS_TOGGLE_PANEL，页面 keydown 不应再切一次
    env.doc.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "R", altKey: true, shiftKey: true, bubbles: true }));
    await sleep(30);
    a.equal(shadow(env).querySelector(".card").style.display, "block", "页面级快捷键不该再改变浮层状态");

    // 指针不在浮层上：Escape 不响应，宿主页自己的 Esc 行为不受影响
    env.doc.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(30);
    a.equal(shadow(env).querySelector(".card").style.display, "block", "无关的 Escape 不应收起卡片");

    // 指针悬停在浮层上：Escape 收起
    shadow(env).querySelector(".wrap").dispatchEvent(new env.win.MouseEvent("mouseenter"));
    env.doc.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(30);
    a.equal(shadow(env).querySelector(".card").style.display, "none", "悬停时 Escape 应收起卡片");
  });

  it("收到强制刷新消息会重新走一次评估", async () => {
    let calls = 0;
    const env = bootHud("https://example.com/post/refresh", articleHtml(), {
      onRuntimeSendMessage: () => {
        calls++;
        return Promise.resolve({ ok: true, result: modelResult() });
      }
    });
    await waitFor(() => calls >= 1, { label: "首次评估" });
    const res = await dispatch(env.chrome.__listeners.message, { type: "RS_FORCE_REFRESH" }, {});
    a.equal(res.ok, true);
    await waitFor(() => calls >= 2, { label: "刷新后再次评估" });
    a.gte(calls, 2);
  });

  it("点「重新评估」会带上 force 标记", async () => {
    const seen = [];
    const env = bootHud("https://example.com/post/force", articleHtml(), {
      onRuntimeSendMessage: (msg) => {
        seen.push(msg);
        return Promise.resolve({ ok: true, result: modelResult() });
      }
    });
    await waitFor(() => shadow(env) && shadow(env).querySelector("[data-act='refresh']"), { label: "按钮出现" });
    shadow(env)
      .querySelector("[data-act='refresh']")
      .dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    await waitFor(() => seen.some((m) => m.payload && m.payload.force), { label: "带 force 的请求" });
    a.ok(true);
  });

  it("关闭后可以通过强制刷新恢复，且自始至终只有一个浮层", async () => {
    const env = bootHud("https://example.com/post/recover", articleHtml());
    await waitFor(() => shadow(env) && shadow(env).querySelector("[data-act='close']"), { label: "关闭按钮出现" });
    shadow(env)
      .querySelector("[data-act='close']")
      .dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    a.includes(shadow(env).querySelector(".wrap").className, "hidden");

    await dispatch(env.chrome.__listeners.message, { type: "RS_FORCE_REFRESH" }, {});
    await sleep(60);
    a.notIncludes(shadow(env).querySelector(".wrap").className, "hidden", "强制刷新应让浮层回来");
    a.equal(env.doc.querySelectorAll("#read-or-skip-host").length, 1, "任何操作都不该挂出第二个浮层");
  });

  it("关闭按钮让浮层消失", async () => {
    const env = bootHud("https://example.com/post/x", articleHtml());
    await waitFor(() => shadow(env) && shadow(env).querySelector("[data-act='close']"), { label: "关闭按钮出现" });
    shadow(env)
      .querySelector("[data-act='close']")
      .dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    a.includes(shadow(env).querySelector(".wrap").className, "hidden");
  });

  it("暂停菜单选 1 小时：写入 pausedSites 并隐藏浮层，其他站点不受影响", async () => {
    const env = bootHud("https://noisy.example.com/post/9", articleHtml());
    await waitFor(() => shadow(env) && shadow(env).querySelector("[data-act='pause']"), { label: "暂停按钮出现" });
    shadow(env).querySelector("[data-act='pause']").dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    const menu = shadow(env).querySelector("[data-pausemenu]");
    a.equal(menu.hidden, false, "点暂停应展开菜单");
    menu.querySelector("[data-pause='3600000']").dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));

    await waitFor(() => {
      const s = env.chrome.__store["rs.settings"];
      const until = s && s.pausedSites && s.pausedSites["noisy.example.com"];
      return until && until > Date.now();
    }, { label: "pausedSites 写入到期时间" });
    a.includes(shadow(env).querySelector(".wrap").className, "hidden", "暂停后浮层应立即隐藏");

    const st = await askState(env);
    a.equal(st.skipped, "blocked", "popup 应能看到被暂停的原因");

    // 分站点：其他站点不受影响，浮层照常挂载
    const other = createEnv({
      url: "https://example.com/post/other",
      html: articleHtml(),
      chrome: env.chrome // 复用同一份 storage
    });
    loadContentScript(other, 0);
    await waitFor(() => shadow(other), { label: "其他站点仍挂浮层" });
  });

  it("菜单里的「永久屏蔽此站」把主机名写进黑名单并永久隐藏浮层", async () => {
    const env = bootHud("https://noisy.example.com/post/1", articleHtml());
    await waitFor(() => shadow(env) && shadow(env).querySelector("[data-act='pause']"), { label: "暂停按钮出现" });
    shadow(env).querySelector("[data-act='pause']").dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));
    shadow(env)
      .querySelector("[data-pause='forever']")
      .dispatchEvent(new env.win.MouseEvent("click", { bubbles: true }));

    await waitFor(() => {
      const s = env.chrome.__store["rs.settings"];
      return s && s.siteBlocklist && s.siteBlocklist.includes("noisy.example.com");
    }, { label: "黑名单写入主机名" });
    a.includes(shadow(env).querySelector(".wrap").className, "hidden", "屏蔽后浮层应立即隐藏");

    const st = await askState(env);
    a.equal(st.skipped, "blocked", "popup 应能看到被屏蔽的原因");

    // 同一站点再打开新页面：init 阶段就直接跳过，不再挂浮层
    const again = createEnv({
      url: "https://noisy.example.com/post/2",
      html: articleHtml(),
      chrome: env.chrome // 复用同一份 storage
    });
    loadContentScript(again, 0);
    await sleep(150);
    a.equal(shadow(again), null, "同站点的新页面不应再挂浮层");
    a.equal((await askState(again)).skipped, "blocked");
  });

  it("默认仅标题模式：state 不带正文；切到 full 才发送正文摘录", async () => {
    let payload = null;
    const env = bootHud("https://example.com/post/state", articleHtml(), {
      onRuntimeSendMessage: (msg) => {
        payload = msg.payload;
        return Promise.resolve({ ok: true, result: modelResult() });
      }
    });
    await waitFor(() => payload, { label: "请求发出" });
    a.equal(payload.page.url, "https://example.com/post/state");
    a.equal(payload.state.content, undefined, "默认仅标题模式不得发送正文");
    a.equal(payload.state.title, "浏览器扩展开发实战：Service Worker 生命周期");
    a.isArray(payload.state.focusTopics);
    a.notIncludes(JSON.stringify(payload.state), "undefined");

    let fullPayload = null;
    const envFull = bootHud("https://example.com/post/state-full", articleHtml(), {
      store: { "rs.settings": { privacyMode: "full" } },
      onRuntimeSendMessage: (msg) => {
        fullPayload = msg.payload;
        return Promise.resolve({ ok: true, result: modelResult() });
      }
    });
    await waitFor(() => fullPayload, { label: "full 模式请求发出" });
    a.isString(fullPayload.state.content);
    a.gt(fullPayload.state.content.length, 100, "full 模式应发送正文摘录");
    void envFull;
  });
});
