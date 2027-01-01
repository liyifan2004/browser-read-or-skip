# 合规审计报告（Chrome Web Store / MV3）

- **仓库**：`browser-read-or-skip`（`Read or Skip — 值得读吗`）
- **审计日期**：2026-12-31
- **审计基线**：`manifest.json` version `1.2.1`，commit `eac94da`（2026-11-16）
- **依据**：
  - `work/research/chrome-store-policy.md`
  - `work/research/mv3-best-practices.md`
  - 真实运行：Chrome 159（`--headless=new`）通过 CDP `Extensions.loadUnpacked` 加载「商店包等价物」，截图 68 张（见 `screenshots/manifest.json`）
- **静态验证**：`npm test` 354/354 通过；`node tools/pack.mjs --check` 通过；`node tools/sync-engines.mjs --check` 通过；现有 `read-or-skip.zip`（25 个文件）与当前源码逐字节一致。
- **安全约束**：未调用任何真实外部 API；截图中所有模型结果来自 `rs.cache` 种子数据或 `NO_KEY`/超时路径，外部请求由本地黑洞代理挂起。
- **结论口径**：`通过` / `不通过` / `不适用` / `未覆盖`。每条附证据；无法验证的写「未验证」。

---

## 0. 总结论

| 审计域 | 结论 | 核心依据 |
| --- | --- | --- |
| manifest 字段合法性 | 部分通过 | 名称/描述/版本/图标格式合法；128 图标不符合 96+16 商店规格；UI 版本号与 manifest 不一致 |
| 权限最小化 | **不通过** | 静态 content script 覆盖 `http://*/*` + `https://*/*`（全站警告）；`activeTab` 实际冗余 |
| 远程代码（RHC） | 通过（开发工具除外） | `src/` 无 `eval` / `new Function` / 远程脚本；`tools/*.mjs` 使用 `(0, eval)` 但不在商店包 |
| 外部请求与数据发送 | **不通过（隐私风险最高）** | 默认把页面 URL/标题/正文摘录（≤6000 字符）或搜索词与结果摘要 POST 到 `https://api.typesafe.ai/v1/systemone` |
| 隐私披露 | **不通过** | 无隐私政策文件/URL、无 Limited Use 声明、无首次同意或 UI 告知；options 文案称 Key「不会上传到任何第三方」但实际随请求发送给 TypeSafe |
| 密钥与打包 | 基本通过，有风险点 | `src/lib/config.js` 含真实 Key，从未提交 git；当前 zip 无该文件、无 `apikey_` 串；但 `options.html:185` 引用包外 `config.js`，打包自检只按文件名排除 |
| Service Worker | 通过 | 监听器顶层同步注册；无 `setInterval` 保活；无 Web Storage；缓存落 `chrome.storage.local` |
| 消息传递 | 部分通过 | 异步分支均 `return true`；错误处理完整；消息名字符串散落/有未用常量；缓存白名单缺 `elapsedMs` |
| 内容脚本 | 部分通过 | HUD/SERP 徽章使用 Shadow DOM；但全站静态注入、SERP 页共享库重复注入两次 |
| 单一用途 / 审核可测性 | 未覆盖 / 风险 | 页面判定与结果页标注同源；核心模型功能需 TypeSafe Jev waitlist Key，审核员无 Key 时只见本地初判与错误 |

---

## 1. manifest.json 全字段逐条

| # | 字段 | 结论 | 证据 | 说明 / 不通过时最小修法 |
| --- | --- | --- | --- | --- |
| 1.1 | `manifest_version` | 通过 | `manifest.json:2` = `3` | — |
| 1.2 | `name` 长度 | 通过 | `manifest.json:3` `Read or Skip — 值得读吗`，19 字符（≤75） | — |
| 1.3 | `short_name` | 通过 | `manifest.json:4` `Read or Skip`，12 字符 | — |
| 1.4 | `description` 长度 | 通过 | `manifest.json:6` 72 字符（≤132） | — |
| 1.5 | 本地化 `_locales` / `default_locale` | 通过（仅中文） | 仓库无 `_locales/`；manifest 无 `default_locale` | 符合「无 `_locales` 不得写 `default_locale`」；全部 UI 文案硬编码中文（`popup.html`、`options.html`、`hud.js`、`serp.js`），多语言化**未覆盖** |
| 1.6 | `version` 格式 | 通过 | `manifest.json:5` = `1.2.1` | 合法。**但界面显示不一致**：`src/lib/namespace.js:10` 写死 `RS.version = "1.0.0"`，设置页右上角显示 `v1.0.0 · Jev latest`（截图 `options_full_dark_960.png`、`options_firstrun_empty-key_light_960.png`）。最小修法：改为从 `chrome.runtime.getManifest().version` 读取，或纳入 `tools/version-sync.mjs` 同步 |
| 1.7 | `icons` 格式/尺寸 | 通过 | `manifest.json:28-33`；`icons/icon16.png` 16×16、`icon32.png` 32×32、`icon48.png` 48×48、`icon128.png` 128×128，均为 PNG RGBA | 非 SVG/WebP，尺寸齐全 |
| 1.8 | 商店 128 图标规格（96×96 画面 + 16px 透明边距） | **不通过** | 实测 `icons/icon128.png` 非透明像素包围盒 `(0,0)-(127,127)`，四边透明边距均为 0；`tools/make_icons.py` 未留白 | 最小修法：`make_icons.py` 生成 128 图标时把主图形缩到 96×96 并居中置于 128×128 透明画布（16px padding），同步 `assets/icon.png` 展示稿 |
| 1.9 | `minimum_chrome_version` | 通过 | `manifest.json:7` = `"116"` | 值合法。代码用到的新特性（`color-mix()` Chrome 111、`:focus-visible` Chrome 86）均低于 116；116 可运行但未给出必要理由，可降到实际最低值或保留（非阻塞） |
| 1.10 | `action` | 通过 | `manifest.json:17-26`：`default_title`、`default_popup`、16/32/48/128 图标齐全 | 有 popup 时 `action.onClicked` 不会触发（代码也未监听），一致 |
| 1.11 | `options_ui` | 通过 | `manifest.json:35-38`：`open_in_tab: true` | 全页设置页，符合分组/长表单场景。**附注**：`src/options/options.html:185` 引用 `../lib/config.js`，而商店包不含此文件，打包版设置页加载时产生一次 404 控制台错误（非致命）。最小修法：删除该 `<script>` 标签（`config.example.js` 已在 183 行加载，SW 侧有缺失回退 `service-worker.js:11-15`） |
| 1.12 | `commands` | 通过 | `manifest.json:80-85`：`toggle-panel`，`Alt+Shift+R`，带 `description`；仅 1 个建议快捷键（≤4）；SW 顶层注册 `service-worker.js:311` | 快捷键真实可用；**未在 popup/HUD 显示快捷键提示**（UX 项，见 `ux-issues.md`） |
| 1.13 | `background.service_worker` | 通过 | `manifest.json:13-15` → `src/background/service-worker.js`；经典脚本使用 `importScripts`（`service-worker.js:10-24`） | 与 `manifest_version: 3` 兼容；缺 `config.js` 时 `try/catch` 回退 `config.example.js`（11-15 行） |
| 1.14 | `content_scripts` 匹配规则 | **不通过** | `manifest.json:40-54`：首条 `matches: ["http://*/*", "https://*/*"]`、`run_at: "document_start"`；`manifest.json:55-77`：9 条搜索引擎结果页匹配、`run_at: "document_idle"` | 全站静态注入等价于宽 host 权限，安装警告「读取和更改所有网站上的数据」；且与 `activeTab` 并存却不减少权限。最小修法见 §2 |
| 1.15 | `web_accessible_resources` | 通过 | `manifest.json` 未声明 | 默认不暴露任何资源，符合最小暴露面 |
| 1.16 | `content_security_policy` | 通过 | `manifest.json` 未声明；使用 MV3 默认策略；`src/` 无 `eval` / `new Function` / 内联脚本 | CSP 默认禁止远程脚本与 `unsafe-eval` |
| 1.17 | `externally_connectable` | 不适用 | 未声明 | 外部网页/其它扩展不能直接给扩展发消息（`onMessage` 仅接收本扩展 content script / 扩展页面消息） |
| 1.18 | `host_permissions` | 通过（有实际用途） | `manifest.json:11` = `https://api.typesafe.ai/*`；使用处 `src/lib/jev.js:74` | 与远程请求强绑定，必须与隐私披露一起申报（见 §4） |
| 1.19 | `permissions` | 部分不通过 | `manifest.json:9` = `storage`, `activeTab`；见 §2 | `storage` 使用；`activeTab` 实际冗余 |
| 1.20 | `optional_permissions` / `optional_host_permissions` | 不适用（未声明） | `manifest.json` 未声明 | 建议把宽 host 改为可选权限（见 §2） |

---

## 2. 权限最小化

### 2.1 逐项权限清单与代码使用证据

| 权限/范围 | 声明位置 | 实际使用位置（文件:行） | 结论 | 说明 |
| --- | --- | --- | --- | --- |
| `storage` | `manifest.json:9` | `src/lib/storage.js:9,19,26,31,109,115,116`；`src/popup/popup.js`（通过 `RS.storage`）；`src/options/options.js`（通过 `RS.storage`） | 通过 | 仅访问 `chrome.storage.local` / `onChanged`，无 `unlimitedStorage`；无警告文本 |
| `activeTab` | `manifest.json:9` | `src/popup/popup.js:23`（`chrome.tabs.query`）、`:32,:53` 读取 `tab.url`；`src/background/service-worker.js:313`（`tabs.query` 只取 `tab.id`，不需要 tabs/activeTab） | **不通过（冗余）** | popup 读取 `tab.url` 的能力已由静态 `content_scripts.matches`（`http://*/*`,`https://*/*`）授予的 host 权限覆盖；`tabs.sendMessage` 不要求主动授权；`activeTab` 没有带来提示减少，属于「申请了但未独立发挥作用」。最小修法二选一：① 保留全站静态注入则删除 `activeTab`；② 按政策推荐改为「`activeTab` + `scripting`」程序化注入（见 2.3） |
| `host_permissions: https://api.typesafe.ai/*` | `manifest.json:11` | `src/lib/jev.js:74`（`fetch(RS.API_URL)`，`RS.API_URL` 定义于 `src/lib/constants.js:6`）；调用方 `src/background/service-worker.js:111-117,188-194`、`src/options/options.js:234` | 通过（用途明确） | SW 跨域调用必需。安装警告新增「读取和更改 api.typesafe.ai 上的数据」 |
| `tabs` | 未申请 | `src/popup/popup.js:23`、`src/background/service-worker.js:313,316` | 通过（未申请） | `tabs.query` / `tabs.sendMessage` 基础用法不需要 `tabs`；popup 读 `tab.url` 依赖 content script host 权限/activeTab。**没有「用了但没申请」的 API** |
| `scripting` | 未申请 | 代码未使用 `chrome.scripting` | 通过（未申请） | 静态 content_scripts 不需要 `scripting`；若改为程序化注入才需要 |
| `commands` | manifest 顶层键，不在 `permissions` | `src/background/service-worker.js:311` | 通过 | 不产生警告 |
| `content_scripts.matches`（全站） | `manifest.json:42` | 注入 `src/content/hud.js` 到所有 http/https 页面（`document_start`） | **不通过** | 全站 host 权限，等价于 `<all_urls>` 级警告；在体验上每个网页都会加载 7 个脚本并在页面加载后抽取正文（`hud.js:271-299`），且被屏蔽站点也会先注入再在 JS 内退出（`hud.js:241-244`） |
| `content_scripts.matches`（SERP 9 条） | `manifest.json:56-66` | 由 `src/lib/engines.js` 派生，`tools/sync-engines.mjs --check` 通过 | 通过（较窄） | 只覆盖 6 个搜索引擎结果路径。若配合方案②可改为 `optional_host_permissions` |

### 2.2 安装警告（按 `permissions-list` 官方文案推定）

- 来自 `content_scripts.matches: ["http://*/*","https://*/*"]`：**“Read and change all your data on all websites.”**（中文：读取和更改你在所有网站上的所有数据）
- 来自 `host_permissions: https://api.typesafe.ai/*`：**“Read and change your data on api.typesafe.ai”**
- `storage`、`activeTab`：无警告。
- **未验证**：未把 `.crx`/zip 实际拖入 Chrome 读取本地化警告原文（按政策文档 `permissions-list` 推定）。总体上用户在安装页看到的仍是「所有网站」级警告。

### 2.3 能否用 `activeTab + scripting` 替代宽泛 host

- **现状功能决定**：扩展在**页面加载时自动**给出初判/模型判定（`hud.js:271-299`），并在**每次打开搜索结果页时自动**批量评估结果（`serp.js:179-197`）。自动评估必须提前拥有对应站点的 host 权限，`activeTab` 只在用户点击图标/快捷键时授权。
- **可选路径与后果**：
  1. **推荐：把全站注入改为「用户主动触发」**。删除 `content_scripts[0]`，权限改为 `storage` + `activeTab` + `scripting`；用户点击图标/`Alt+Shift+R` 时 `chrome.scripting.executeScript({ target: {tabId}, files: [...] })` 注入 HUD 并评估；popup 展示当前页结果。搜索结果标注改为 `optional_host_permissions`（6 个引擎域），在用户首次开启「搜索结果标注」时用带说明的弹窗请求。后果：安装 0 警告；但失去「打开网页自动出卡片」的默认体验（可加可选开关：开启自动评估时请求全站可选 host）。
  2. **保留自动体验，降低权限意味**：`content_scripts` 保留但 manifest 增加说明性 UI 与隐私披露；同时删除冗余的 `activeTab`。代价是仍保留「所有网站」警告，审核仍可能质询最小权限。
  3. **折中**：只自动运行当前活跃标签（仍需要 host）或仅对用户手动加入白名单的站点自动评估 —— 复杂度过高，不建议首版做。
- **最小修法（首版可做）**：删除 `activeTab`（若保留静态注入）；或在重构中采用路径 1 的 `activeTab + scripting`，把 `content_scripts[0].matches` 从 `http://*/*`,`https://*/*` 收窄到 SERP 匹配并迁入 `optional_host_permissions`。

---

## 3. 远程代码与外部请求（最高风险）

### 3.1 远程代码（RHC）/ 动态求值

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| `src/` 中 `eval` / `new Function` / `Function(` | 通过（无） | `grep -rnE '\beval\s*\(|new Function|Function\s*\(' src/ manifest.json` 无命中 |
| 远程 `<script>` / 动态 `import()` | 通过（无） | `src/popup/popup.html:82-87`、`src/options/options.html:182-191` 全部本地相对路径；无 `import(` |
| 远程 JS/WASM 下载执行 | 通过（无） | 唯一 `fetch` 在 `src/lib/jev.js:74`，响应只 `res.json()`（`jev.js:85`），不执行 |
| 开发脚本 `tools/test_jev.mjs`、`tools/bench_latency.mjs`、`tools/test_serp_calibrate.mjs` 使用 `(0, eval)(code)` 载入本地 `src/lib/*.js` | 不适用（不进包） | `tools/test_jev.mjs:15-18`、`tools/bench_latency.mjs:12-14`、`tools/test_serp_calibrate.mjs:17`；`tools/pack.mjs:57-58,72-91` 白名单不含 `tools/`，`read-or-skip.zip` 文件清单无 `tools/` |
| 代码混淆 | 通过 | 无构建步骤，源码原样；无 minify/obfuscator；zip 内文件即源码 |
| CSP | 通过 | 未声明自定义 CSP，MV3 默认 `script-src 'self'`；无 inline script（所有脚本外链） |

### 3.2 是否存在外部请求：**确定结论 = 有，且是核心功能**

**唯一外部端点**：`POST https://api.typesafe.ai/v1/systemone`
- 定义：`src/lib/constants.js:6`（`RS.API_URL`）
- 发起：`src/lib/jev.js:74-82`（`fetch(RS.API_URL, { method:"POST", headers:{ Authorization:"Bearer "+apiKey, "Content-Type":"application/json" }, body: JSON.stringify({ model, state, questions }), signal })`）

**发送字段（正文级数据，非仅元数据）**：

| 场景 | 触发方式 | 发送内容 | 证据 |
| --- | --- | --- | --- |
| 页面评估（默认） | 每个 http/https 页面加载后自动（`hud.js:271-299` → `evaluate()` `hud.js:365-397` → `RS_EVALUATE`） | `state = { url, domain, title, metaDescription, focusTopics, stats:{charCount,paragraphs,headings,codeBlocks,images,linkDensity}, content: 正文前 excerptChars 字符（默认 6000）, truncated? }` + 8 个问题定义 | `src/lib/extract.js:134-162`（`state.content` 在 157 行；`privacyMode` 默认 `"full"` 见 `src/lib/constants.js:104`、`excerptChars: 6000` 见 105 行）；`hud.js:372-377`；`service-worker.js:106-117`；`questions.js:46-117` |
| 页面评估（隐私模式 `titles`） | 设置页切换 `privacyMode = "titles"` | 仅 `{ url, domain, title, metaDescription, focusTopics, note }`，不含正文/统计 | `src/lib/extract.js:144-147` |
| 搜索结果页批量评估 | 打开 Google/必应/百度/DuckDuckGo/Brave/搜狗 结果页且 `annotateSerp=true`（默认 true） | 每条结果：`{ url, domain, title, snippet (≤400 字符), engine, query (搜索词), focusTopics }`，最多 `serpMaxResults` 条（默认 8），并发 5 路 | `src/content/serp.js:547-558`；`src/background/service-worker.js:158-238`（state 在 179-187 行；`slice(0,400)` 在 183 行）；`constants.js:100-101,104-105` |
| 设置页「测试连接」 | 用户点击 | 固定测试字符串 `"Read or Skip 正在测试与 TypeSafe Jev 的连接。"` + 1 个 noul 问题 | `src/options/options.js:234-243` |

**网络行为补充**：
- 默认 `enabled=true`、`showHud=true`、`privacyMode="full"`、`annotateSerp=true`（`constants.js:87-146`），即**安装后首次打开任意网页就会把正文摘录发往第三方**，无需用户任何动作或同意。
- 请求为 HTTPS（现代加密满足 Handling Requirements）；无遥测、无其它域名（`grep "https?://" src/` 仅 `api.typesafe.ai`、`console.typesafe.ai` 链接、注释）。
- 缓存与统计仅存本机 `chrome.storage.local`（`storage.js:25-27`），不上传；但缓存键是完整 URL（含路径、部分查询参数），值与结果含标题（`service-worker.js:125,199`）。
- **未验证**：TypeSafe `api.typesafe.ai` 的隐私政策/数据处理条款与数据保留时长（仓库内无资料；本审计未访问外部网络）。

### 3.3 API Key 来源与是否可能进包

| 问题 | 结论 | 证据 |
| --- | --- | --- |
| 密钥从哪来 | 两条来源：① 用户在设置页填写 → `settings.apiKey` 存 `chrome.storage.local`（`options.js:143`；`storage.js:89-99`）；② 本地文件 `src/lib/config.js` 的 `RS.DEFAULT_CONFIG.apiKey`，在 `storage.js:92-94` 与 `service-worker.js:33-35` 作为兜底/安装时复制。设置页 `options.html:183,185` 加载 `config.example.js` 与 `config.js` | `src/lib/config.js:7` 当前**确实存在一个真实格式的 Key**（`apikey_…`，文件权限 `600`，11 月 20 日创建；本文不转录明文）。`src/lib/config.example.js:15` 为空串 |
| 密钥是否曾被提交 git | **否** | `.gitignore:2` 忽略 `src/lib/config.js`；`git log --all -- src/lib/config.js` 无记录；`git log --all -S "<Key 前缀>"` 无记录；`git ls-files` 仅含 `config.example.js`；受跟踪文件 grep 无真实 Key |
| 密钥是否会被打进当前 zip | **否（已验证）** | `tools/pack.mjs:61-63` `NEVER_SHIP = ["src/lib/config.js"]`；`collectFiles` 在 `pack.mjs:116` 跳过；`node tools/pack.mjs --check` 输出 `ok src/lib/config.js 未进包`；`unzip -l read-or-skip.zip` 25 个文件无 `src/lib/config.js`；对 zip 解压 grep `apikey_` 命中 0；zip 内 `src/lib/config.example.js` 为空 Key |
| 潜在泄露风险 | **存在 3 个口子** | ① `README.md:71` 指导从仓库根目录加载未打包扩展，此时 `config.js` 会被加载、SW 会把真实 Key 复制进 `chrome.storage.local`（本地调试会消耗作者额度；若把工作目录打包/分享即泄露）；② `pack.mjs` 只按文件名排除，若将 Key 移到其它文件或复制一份不会报警，且 `checkFiles` 不做内容扫描；③ `options.html:185` 指向包外文件，打包版每次打开设置页 404，而开发版直接加载真实 Key。**最小修法**：删除 `options.html:185`；`pack.mjs` 增加对打包内容的正则扫描（`apikey_[A-Za-z0-9_]{16,}`、`-----BEGIN .*PRIVATE KEY-----`），命中即失败；`pack.mjs` 改用 `RUNTIME_SRC` 严格白名单收集文件而不是整目录遍历；发布前轮换该 Key（若仓库或工作目录曾被共享） |
| 密钥是否发往外部 | **是** | 每次模型请求头 `Authorization: Bearer <apiKey>`（`jev.js:76-78`）。设置页文案 `options.html:31` 写「Key 只保存在本机 … 不会上传到任何第三方」——**不准确**：它确实被发送给第三方 TypeSafe API（只是不发给别家）。最小修法：改为「Key 只保存在本机，仅在请求时发送给 api.typesafe.ai」 |

> **任务要求的确定结论**：扩展**确实**把页面数据发送到外部服务 `https://api.typesafe.ai/v1/systemone`。默认发送字段包含页面 URL、域名、标题、meta 描述、正文前 6000 字符、结构统计、关注主题；搜索结果页另外发送搜索词与每条结果的 URL/标题/摘要（≤400 字符）。密钥来自本地 `chrome.storage.local` 或 `src/lib/config.js`；当前 Key 文件存在于工作树但从未进入 git，当前商店 zip 也**不含**该 Key（已实测）；不会进当前包，但存在上述 3 个需加固的口子。

---

## 4. 隐私

| 检查项 | 结论 | 证据 | 最小修法 |
| --- | --- | --- | --- |
| 是否有隐私政策 | **不通过** | 仓库无 `PRIVACY.md` / `privacy.html` / 隐私政策 URL；`grep -rniE "隐私政策|privacy policy|limited use"` 无命中（仅 README「隐私」段落与 `privacyMode` 变量名） | 编写 `PRIVACY.md`（中文+英文），部署到自有站点 HTTPS 并在 Developer Dashboard 指定字段填写链接；内容需列明：收集/处理的数据类别、目的、接收方（TypeSafe AI / api.typesafe.ai）、保留方式（本地 7 天缓存可清）、用户控制（关闭浮层/暂停站点/清空缓存/删除扩展）、联系信息 |
| 本地处理是否也需披露 | **不通过** | 正文抽取 `extract.js:94-131` 与站点黑名单/浏览 URL 读取属于 User Data FAQ Q2 的 clipping/scraping 与 browsing activity；当前仅 README:229-235 一段非正式说明，未在商店页/UI 披露 | 在 Dashboard Privacy 标签页的 Data usage 勾选并说明：**Website content**（页面正文摘录、标题、SERP 摘要）与 **Web browsing activity**（URL/域名、搜索词、站点列表）；若仅本地评估也需披露本地处理 |
| 是否把数据发给第三方 | **是**（见 §3） | `jev.js:74`；`extract.js:157`；`service-worker.js:179-187` | 隐私政策必须点名第三方 TypeSafe AI（`api.typesafe.ai`）及用途「远程模型判定」；Dashboard 认证中说明传输方（*All parties the user data will be shared with*） |
| 是否需要 Limited Use 声明 | **需要但缺失 → 不通过** | 仓库无 Limited Use 语句；`grep -rni "limited use"` 无命中 | 在隐私政策页顶部加入官方原文句式：「The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.」并确保后台勾选认证一致 |
| 浏览活动采集红线 | **不通过（按现状披露口径）** | 页面 URL/域名/标题随每次自动评估上送；SERP 上送搜索词与结果 URL（`service-worker.js:179-187`）。Limited Use 要求浏览活动采集必须「为商店页与产品 UI 中显著描述的用户可见功能所必需」；当前 UI 无显著说明（设置页把「发送给模型的内容」折叠在「页面浮层」面板内，`options.html:92-98`） | ① 在 HUD/popup 首次运行显示一次性说明（发送内容、目的地、关闭/仅标题开关）；② 商店描述显著写明；③ 将默认改为 `privacyMode = "titles"` 或首次询问用户是否允许发送正文摘录；④ 在 HUD 卡片底部或设置入口标注「本页正文已发送至 api.typesafe.ai」链接 |
| 首次同意 / 告知 | **不通过** | 安装后默认 `privacyMode:"full"`、`showHud:true`，无 onboarding；`onInstalled` 仅复制 Key 与清徽章（`service-worker.js:30-41`）；设置页首屏无「数据会发给谁」提示（截图 `options_firstrun_empty-key_dark_960.png`）；HUD 无任何上传提示（截图 `hud_card_result_dark_1200.png`） | 增加 `onInstalled` 欢迎/同意页（`options.html` 顶部 banner 或首次打开 HUD 时的说明卡），提供「仅发送标题与摘要」「不发送」选项；在 `options.html` 隐私模式下写明具体发送字段与上限 |
| 设置页文案与实际行为一致性 | **不通过** | `options.html:31`「Key 只保存在本机 … 不会上传到任何第三方」；实际 Key 随每个请求发往 `api.typesafe.ai` | 改写为「Key 保存在本机，仅随请求发送给 api.typesafe.ai，不会发送给其它服务」；同时在该面板写明正文摘录默认会上传 |
| 采集浏览活动是否有用户可见功能支撑 | 部分（功能存在但未披露） | 判定当前页与结果页等级确为用户可见功能（`hud.js`、`serp.js`）；但未显著说明 | 见上 |
| 数据安全 | 通过（传输） / 不通过（披露） | HTTPS `https://api.typesafe.ai/v1/systemone`（`constants.js:6`）；本地 `chrome.storage.local` 明文保存 API Key 与页面缓存（Chrome 扩展标准做法，但需在隐私政策说明） | 隐私政策说明本地明文存储与清理方式；不要在缓存里保存完整正文（当前缓存只存结果与标题 `storage.js:247-266`，可接受） |
| `privacyMode` 是否真正生效 | 通过（双路径已统一） | `extract.js:134-162`；SW 兜底 `service-worker.js:152-154` 调用同一 `RS.extract.buildState`；`tests/cases/06-extract.test.mjs:204` 覆盖 | 注意：`titles` 模式仍发送 URL/域名/标题/metaDescription/focusTopics，并非完全匿名 |
| 本地缓存含 URL/标题 | 需披露 | `service-worker.js:125,199` 以归一化 URL 为键写入 `rs.cache`（`storage.js:121-135,247-266`），TTL 7 天/300 条 | 在隐私政策披露本地缓存内容与清除方式（设置页「清空缓存」`options.html:167`） |

---

## 5. Service Worker（`src/background/service-worker.js`）

| 检查项 | 结论 | 证据 | 说明 |
| --- | --- | --- | --- |
| 事件监听器顶层同步注册 | 通过 | `onInstalled` `service-worker.js:30`；`onStartup` `:43`；`onMessage` `:250`；`onCommand` `:311`，均在顶层 | 无嵌套在异步回调内的注册 |
| 顶层 `importScripts` 阻塞 | 通过 | `:10-24` 同步加载；`config.js` 缺失时 `try/catch` 回退 `config.example.js`（11-15） | — |
| 用 `setInterval`/`setTimeout` 保活或周期任务 | 通过（无） | SW 内无 `setInterval`；`setTimeout` 仅在 `jev.js:30` 重试退避与 `:72` 超时定时器 | 内容脚本 `hud.js:839-845` 的 `setInterval(1200ms)` 用于 SPA 路由检测，不属 SW 保活（但会常驻页面，见 §7） |
| `alarms` 用法 | 不适用 | 无 `chrome.alarms` 使用 | 无需周期任务；暂停到期靠时间戳比较（`heuristics.js:197-208`） |
| 全局变量状态 | 通过 | SW 仅模块常量与 `RS` 命名空间；设置/缓存/统计全在 `chrome.storage.local`（`storage.js:17-33`） | `storage.js:236-245` 的 `writeChain` Promise 链是进程内写锁，SW 终止即重置；数据已落 storage，重启后不影响正确性（但并发写锁在重启瞬间不跨实例，属理论边界） |
| Web Storage 误用 | 通过（无） | `grep localStorage\|sessionStorage\|indexedDB src/` 无命中 | — |
| 缓存层在 SW 被杀后是否失效 | 不会 | `storage.js:247-266` 读写 `chrome.storage.local`（`rawGet/rawSet` `:17-33`）；无内存缓存 | HUD 也直接读 `RS.storage.getCacheEntry`（`hud.js:273,863`） |
| SW 长任务/超时 | 通过 | 单次 fetch 超时 `timeoutMs` 默认 8000（`constants.js:144`），重试 2 次，退避 400/1200ms（`jev.js:70-117`）；消息通道 `return true` 保持（`service-worker.js:265,274,291`） | 总时长约 25s < 5 分钟；fetch 单次 < 30s |
| 未检查 `runtime.lastError` | 通过（mostly） | 全项目使用 Promise 形式 `await chrome.*`（`storage.js`、`popup.js:38`、`hud.js:374`、`serp.js:551`）；`paintBadge` 有 `try/catch`（`service-worker.js:53-62`）；`tabs.sendMessage` 在 `onCommand` try/catch（`:315-319`） | 小瑕疵：`service-worker.js:39,44,301` 的 `setBadgeText` 未 await/catch；`hud.js:340` 点击「前往设置」的 `sendMessage` 未 catch（可能产生未处理 rejection） |
| 消息 sender 校验 | 通过（低风险，建议加固） | `service-worker.js:250` 未检查 `sender.id` / `sender.tab` | 未声明 `externally_connectable`，外部网页/扩展无法直接发消息；仍建议 `if (sender.id !== chrome.runtime.id) return false;` |

---

## 6. 消息传递与缓存协议

| 检查项 | 结论 | 证据 | 说明 |
| --- | --- | --- | --- |
| `sendMessage` 异步分支 `return true` | 通过 | `EVALUATE` `service-worker.js:254-266`（`return true` 265）；`EVALUATE_SERP` `:268-275`（274）；`REQUEST_STATE` `:277-292`（291） | 同步分支 `OPEN_OPTIONS`/`RS_CLEAR_BADGE` 同步 `sendResponse` 后 `return false`（`:294-304`） |
| 每一路径都有应答 | 通过 | `handleEvaluate` 内部 catch 返回 `{ok:false,error}`（`:134-143`）；`REQUEST_STATE` 有 try/catch（`:279-290`）；`.then/.catch` 包住（`:256-264,269-273`） | — |
| 发送方错误处理 | 通过 | `popup.js:37-41,93-96` try/catch；`hud.js:374-392` try/catch；`serp.js:550-562` try/catch；`service-worker.js:314-319` try/catch | `hud.js:340` 例外（未 catch） |
| 协议一致性（弹窗 ↔ 内容脚本） | 通过 | 弹窗发 `RS_GET_HUD_STATE`（`popup.js:38`），HUD 应答 `{ok,mounted,expanded,skipped,error,result,page}`（`hud.js:923-933`）；弹窗消费 `skipped/error/result/page`（`popup.js:43-80,178-182`）；`RS_FORCE_REFRESH` 对应 `hud.js:916-922`；`RS_TOGGLE_PANEL` 对应 `hud.js:911-915` 与 `service-worker.js:311-319` | 字段一致 |
| 协议常量定义 | **不通过（轻微）** | `constants.js:168-175` 定义 `EVALUATE/EVALUATE_SERP/REQUEST_STATE/RESULT_UPDATE/GET_SETTINGS/OPEN_OPTIONS`；但实际使用中的 `RS_GET_HUD_STATE`、`RS_FORCE_REFRESH`、`RS_TOGGLE_PANEL`、`RS_CLEAR_BADGE` 是字面量（`popup.js:38,95`；`hud.js:911,916,923`；`service-worker.js:300,316`）；`RESULT_UPDATE`/`GET_SETTINGS` 无任何使用处 | 最小修法：全部消息名收进 `RS.MSG`，删除未用常量；`tests/21-schema-and-errors` 可加断言 |
| 缓存白名单一致性 | 部分通过 | `storage.js:168-191` `RESULT_SCHEMA` 白名单；测试 `tests/cases/21-schema-and-errors.test.mjs` 断言 normalizePage 字段都在表中 | 白名单缺 `elapsedMs`（`hud.js:381` 设置、`:691` 使用）与 `approximate`（`heuristics.js:406`），导致缓存结果丢失「耗时」字段（截图 `hud_card_result_dark_1200.png` 底部显示「来自缓存」而非耗时）。不是安全问题，但属协议字段漂移。最小修法：把 `elapsedMs: "num"`、`approximate: "bool"` 加入 `RESULT_SCHEMA` |
| 缓存读脏数据防护 | 通过 | `getCacheEntry` 走 `coerceResult`（`storage.js:154,208-227`）；`coerceSettings` 类型校正（`:49-87`） | — |
| 消息内容校验 | 通过（低风险） | `handleSerp` 对 `items` 按 `serpMaxResults` 截断（`service-worker.js:163-165`）；`handleEvaluate` 检查 `page.url`（`:94-95`）；内容由本方 content script 构造 | — |

---

## 7. 内容脚本注入、重复注入与样式隔离

| 检查项 | 结论 | 证据 | 说明 / 最小修法 |
| --- | --- | --- | --- |
| 注入范围与时机 | **不通过（宽范围）** | `manifest.json:40-54`：`http://*/*`、`https://*/*`，`document_start`，`all_frames:false`；`hud.js:233-299` 在页面加载后抽取正文并自动发请求 | 见 §2；所有网页都会注入 7 个脚本并执行抽取（被屏蔽页面也在 JS 内先注入再退出 `hud.js:241-244`）。最小修法：路径 1（activeTab+scripting）或至少 `run_at: document_idle` 并接受警告；加入 `privacy` 说明 |
| 重复注入 | **不通过（轻微）** | SERP 页面同时匹配两条 content_scripts：条目 1 注入 `namespace/constants/engines/storage/heuristics/extract/hud`（`manifest.json:43-51`），条目 2 再注入 `namespace/constants/engines/storage/heuristics/serp`（`:68-73`）。共享库 5 个文件执行两次（`document_start` 与 `document_idle`） | `namespace.js:8` 的 `RS.__ready` 只防止重复初始化 namespace，其余库会二次执行覆盖 `RS.*`（如 `storage.js:236` 的 `writeChain` 重置）。`hud.js:12-14`、`serp.js:26-28` 有 `window.__RS_*_LOADED__` 自保护。最小修法：条目 2 只保留 `ns/constants/engines/storage/heuristics` 的复用或删除条目 1 的重复 libs；更好的做法是把公共库合并为一个 `content_common` 并由两条目各自仅注入入口脚本（Chrome 无法跨条目去重） |
| 样式污染（HUD） | 通过 | `hud.js:405-433`：`host.attachShadow({mode:"open"})` + `<style>` 在 shadow 内；`:host { all: initial }`（`hud.js:46-52`）；宿主 `position:fixed; width/height:0`（`:407-413`） | 不污染宿主页，也不受宿主样式影响 |
| 样式污染（SERP 徽章） | 通过 | `serp.js:353-380`：每枚徽章独立 Shadow DOM，`:host { all: initial; display:contents !important }`（`:99-110`）；宿主样式审计 `:442-523` | 设计充分 |
| 样式污染（SERP 汇总条） | 通过（低风险） | `serp.js:199-206` 向页面 `<head>` 注入 `<style id="rs-serp-style">`；汇总条 `#rs-serp-summary` 留在 light DOM（`:597-621`） | 选择器带 `rs-` 前缀、ID 唯一，污染面小；若要彻底隔离可将汇总条也放入 Shadow DOM。另：它会把宿主 `<div>` 插入搜索结果容器首部（DOM 改动） |
| 是否做正文重排/阅读视图 | 不适用 | 无阅读模式；只有浮层卡片与 SERP 徽章/汇总条 | 若未来做阅读模式重排，须 Shadow DOM 隔离 |
| XSS 转义 | 通过 | `hud.js:940-944` `esc()` 用于 `r.reason`、`r.model`、`r.chapter`、`chips`；`popup.js:265-269` 用于 `innerHTML` 拼接；`options.js:290-294`；`serp.js` 用 `textContent` 写徽章文案，汇总条 `innerHTML` 仅拼常量/数字（`:614-621`） | 近期提交修复了模型名/chip 字段转义（`f39a75d`、`eac94da`）；缓存读取另有 `RESULT_SCHEMA` 白名单（`storage.js:168-227`） |
| `hud.js` SPA 轮询 | 通过（非 SW） | `hud.js:839-845` 每 1200ms 比较 `location.href` | 常驻内容脚本定时器，每个标签页都有；对性能影响小但可改为 `popstate`/`hashchange` + `MutationObserver` 或 `navigation` API 降低常驻开销（非合规阻塞） |

---

## 8. 打包（`tools/pack.mjs` 与发布链路）

| 检查项 | 结论 | 证据 | 说明 / 最小修法 |
| --- | --- | --- | --- |
| 白名单完整性 | 通过 | `pack.mjs:57-58` 顶层 `manifest.json, README.md, LICENSE` + 目录 `src`, `icons`；`RUNTIME_SRC:72-91` 列全运行时文件；自检 `:134-155` 校验所有 manifest 引用文件在包内 | 当前 `read-or-skip.zip` 25 个文件：manifest/icons(4)/src(18)/README/LICENSE，无 tests/tools/docs/assets |
| 是否可能把本地密钥打进 zip | **不会（当前配置已实测）**，但防护可加固 | `NEVER_SHIP` `pack.mjs:61-63`；排除 `:116`；`pack.mjs --check` ok；zip 解压无 `config.js`、无 `apikey_`；`src/lib/config.js` 未被 git 跟踪（`.gitignore:2`） | 加固项：① `pack.mjs:103-123` 使用目录遍历 + 单文件黑名单，若 `src/` 新增任何本地文件（如 `.env`、`*_key.js`）都会进包；改为仅收集 `RUNTIME_SRC` 列表；② `checkFiles` 增加对全部打包文件内容扫描密钥模式；③ 删除 `options.html:185` 的 `config.js` 引用（打包版 404）；④ `README.md` 进包但包含「cp config.example.js config.js」开发指引与内部 `docs/` 目录描述，可考虑精简或排除（非违规） |
| zip 结构 | 通过 | `manifest.json` 位于 zip 根；路径与 manifest 引用一致（`icons/icon16.png` 等）；25 文件 86KB≪2GB | — |
| source map | 不适用（无构建） | 无 `.map` 文件；`src/` 为未压缩可读源码 | 无构建/压缩/混淆，审核可读性最好；符合「可 minify 不可 obfuscate」 |
| 发布工作流 | 通过 | `.github/workflows/release.yml:39-54` 先跑 `npm test`、`pack --check`、校验 tag 与 manifest version 一致再打包；`ci.yml:36-46` 每次 push/PR 跑测试 + sync-engines check + pack check | GitHub Release 资产由 CI 构建，避免本地手工 zip 夹带 Key；建议在 release workflow 增加密钥内容扫描（同 pack check） |
| 现有 zip 与源码一致性 | 通过 | 解压 `read-or-skip.zip` 与工作树逐文件 `cmp` 无差异（`src/lib/config.js` 除外，本就不该进包） | — |
| 商店截图/宣传图 | 未覆盖 | 仓库 `assets/hud.png` 1968×1660、`assets/serp.png` 1986×1973、`assets/settings.png` 1991×1843、`assets/icon.png` 512×512；无 1280×800 或 640×400 商店截图，无 440×280 small promo 图 | 需单独产出 ≥1（建议 5）张 1280×800 整幅截图与可选 promo 图；Listing Requirements：缺截图会被拒 |
| README/文档数字准确性 | 未覆盖（非合规阻塞） | `README.md:9,167` 称 304 用例，实际 `npm test` 354/354；`docs/FEATURE_LEDGER.md:4` 最近核对 2026-10-23 | 更新文档数字，避免审核/协作者困惑 |

---

## 9. 单一用途、Minimum Functionality 与审核可测性

| 检查项 | 结论 | 证据 | 说明 / 最小修法 |
| --- | --- | --- | --- |
| 单一用途（Single Purpose） | 通过（需申报口径） | 功能：① 页面判定浮层（`hud.js`）；② 搜索结果页结果等级标注（`serp.js`）；③ 预判缓存与用量统计。三者共用同一判定模型与同一问题集（`questions.js:46-117,131-175`），输出形态不同但叙事都是「判断是否值得读」 | 按研究 §1.4：需在 Dashboard Single purpose description 写明「判断当前网页/搜索结果是否值得阅读，并提供页面浮层与结果页标注两种呈现」；不要再叠加「稍后读/翻译/AI 摘要」等独立功能 |
| Minimum Functionality / 坏掉的功能 | **风险（不通过）** | 核心判定依赖 TypeSafe Jev API Key；`README.md:76-81`、`options.html:41-42` 说明 Jev 为「早期访问（waitlist）」，需在 console.typesafe.ai 申请；无 Key 时每次评估返回 `NO_KEY`（`jev.js:65`；截图 `hud_card_error-nokey_dark_1200.png`）。审核员无 Key 时只能看到本地初判（且我们的夹具文章上本地初判给出「可以跳过（初判）/ 相关度 0%」，见 `popup_firstrun_heuristic_dark_372.png`） | 最小修法：① 提供无 Key 可用的完整「本地评估模式」并在 UI 明说（不要把本地初判伪装成模型结论）；② 或在 Dashboard 审核说明中提供可用测试 Key / 演示步骤，并确保商店描述与 UI 对「需自行申请 Key」如实说明；③ 修复本地初判主题匹配（见 `ux-issues.md`） |
| 功能名不副实 / 未实现的承诺 | 部分 | `namespace.js:10` 版本 1.0.0 vs manifest 1.2.1；`README.md:43` 与 `hud.js:7` 声称「角标可拖动」，但 `bindHeadDrag` 仅绑定卡片 `.head`（`hud.js:788-825`），`bindDrag` 只监听 resize（`:784-786`） | 修 UI 版本号；实现角标拖拽或修正文档与注释 |
| 商店描述/关键词堆砌/好评 | 未覆盖 | 仓库无商店描述与截图；`README` 中无虚假好评 | 上架前人工核对 Listing Requirements |
| 2SV / publisher 配额 / 账号信息 | 未覆盖 | 账号侧信息不在仓库 | 上架前确认 |

---

## 10. 合规不通过项 Top 10（按被拒风险排序）

| 排名 | 问题 | 证据 | 最小修法 |
| --- | --- | --- | --- |
| 1 | **无隐私政策、无 Limited Use 声明**；正文摘录与浏览活动默认发送到 TypeSafe，却未在商店页/UI 披露 | 仓库无隐私文件；`extract.js:134-162`；`jev.js:74`；`constants.js:104`；`options.html:92-98`；截图 `hud_card_result_dark_1200.png` | 编写并托管 `PRIVACY.md`，填 Dashboard 隐私政策 URL；加入 Limited Use 官方句式；补齐 Data usage 勾选与传输方（TypeSafe AI） |
| 2 | **默认自动把页面正文摘录（≤6000 字符）+ URL/标题发送第三方**，安装后无任何同意/告知；首页 UI 无上传说明 | `constants.js:100-105`（`privacyMode:"full"`、`annotateSerp:true`）；`extract.js:157`；`hud.js:271-299`；`service-worker.js:179-187`；截图 `options_firstrun_empty-key_dark_960.png` | 首启同意页/横幅；默认改为 `titles` 或显式 opt-in 正文；HUD/popup 显示「已发送至 api.typesafe.ai」入口；商店描述显著说明 |
| 3 | **宽 host 权限**：静态内容脚本匹配 `http://*/*` + `https://*/*`（全站读取/更改数据警告），且 `activeTab` 冗余 | `manifest.json:40-54`；`manifest.json:9`；`popup.js:23` | 改为 `activeTab + scripting` 按需注入，或把全站/SERP host 移入 `optional_host_permissions` 运行时请求；删除冗余 `activeTab` |
| 4 | **隐私字段/文案与实际行为矛盾**：设置页称 Key「不会上传到任何第三方」，实际随 Bearer 头发送给 api.typesafe.ai；未说明页面内容上传 | `options.html:31`；`jev.js:76-78` | 改写文案为「仅发送给 api.typesafe.ai」并明示发送字段；同步隐私政策、Dashboard 与代码三方一致（官方：矛盾可致下架） |
| 5 | **核心功能审核不可验证**：需 waitlist API Key；无 Key 时只有会误判的本地初判 + `NO_KEY` 错误 | `README.md:76-81`；`options.html:41-42`；`jev.js:65`；截图 `hud_card_error-nokey_dark_1200.png`、`popup_firstrun_heuristic_dark_372.png` | 提供本地模式/演示说明或为审核提供测试 Key；修正初判并在无 Key 时明确引导设置 |
| 6 | **128 图标不符合商店规格**：无 16px 透明边距（实测 0 边距） | `icons/icon128.png` alpha bbox 0-127；`tools/make_icons.py` | 生成 96×96 居中画面 + 16px 透明边距的 128×128 PNG |
| 7 | **密钥/打包风险口子**：`options.html:185` 引用包外 `config.js`（打包版 404、开发版载入真实 Key）；`pack.mjs` 仅按文件名排除、不扫描内容；`README.md:71` 指导从仓库根加载扩展 | `options.html:185`；`pack.mjs:61-63,103-123`；`src/lib/config.js` 存在；`git log` 无记录 | 删除 `options.html:185`；`pack.mjs` 按 `RUNTIME_SRC` 精确收集 + 内容正则扫描 Key；发布前轮换本地 Key |
| 8 | **UI 显示的版本号与 manifest 不一致**（v1.0.0 vs 1.2.1） | `namespace.js:10`；`options.js:16`；截图 `options_full_dark_960.png` | `RS.version = chrome.runtime.getManifest().version` 或纳入 `version-sync.mjs` |
| 9 | **内容脚本重复注入**（SERP 页共享库加载两次） | `manifest.json:43-51` 与 `:68-73`；`namespace.js:8` | 合并公共库注入或删除重复项 |
| 10 | **消息协议常量漂移 + 缓存字段白名单缺 `elapsedMs`**：`RS_GET_HUD_STATE` 等 4 个消息名是字面量，`RESULT_UPDATE/GET_SETTINGS` 未使用；缓存结果丢失耗时字段 | `constants.js:168-175`；`popup.js:38,95`；`hud.js:911-933`；`storage.js:168-191`；`hud.js:381,691` | 消息名收进 `RS.MSG` 并删除死常量；`RESULT_SCHEMA` 增加 `elapsedMs: "num"`、`approximate: "bool"` |

---

## 11. 未验证 / 未覆盖清单

| 项 | 状态 | 原因 |
| --- | --- | --- |
| 安装时实际本地化权限警告原文 | 未验证 | 未制作 `.crx` 实际安装；按 `permissions-list` 官方文案推定 |
| TypeSafe `api.typesafe.ai` 服务端数据保留/训练政策 | 未验证 | 仓库无资料，且审计不访问外部网络 |
| Dashboard Privacy 字段当前填写内容、2SV 状态、publisher 配额 | 未覆盖 | 账号后台信息不在仓库 |
| 商店 Listing 截图/宣传图/描述终稿 | 未覆盖 | 仓库无 1280×800/640×400 截图与 promo 图；需另行生成 |
| 真实 Google/百度/必应线上结果页 DOM 兼容性 | 未验证（本轮） | 离线只读审计，使用本地夹具验证注入与渲染；线上选择器漂移需实机复测 |
| `.crx` 安装与 `chrome://extensions` 实际权限 UI | 未验证 | 使用 CDP `Extensions.loadUnpacked` 加载商店包等价物截图 |
| 真实 API 响应质量（Jev 判定） | 未验证 | 约束禁止调用真实/付费 API；截图结果来自 `rs.cache` 种子数据 |
