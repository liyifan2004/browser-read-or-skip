# 视觉清单（Visual Inventory）

- **审计日期**：2026-12-31　**扩展版本**：1.2.1（commit `eac94da`）
- **截图总数**：68 张，全部位于 `docs/audit-2026-12-31/screenshots/`
- **机器可读元数据**：`docs/audit-2026-12-31/screenshots/manifest.json`（逐文件记录页面、状态、主题、视口、触发方式、是否使用夹具、实测尺寸）
- **取证脚本**：`tools/audit/capture.mjs`（可复跑；本报告所有画面均由该脚本从真实 Chrome 159 截取）

## 0. 取证方式与局限（先读）

| 项目 | 做法 |
| --- | --- |
| Chrome | 本机 Google Chrome 159（`--headless=new`），CDP `Extensions.loadUnpacked` 加载临时副本；该副本与 `tools/pack.mjs` 白名单等价（`manifest.json` + `src/` + `icons/`，**排除** `src/lib/config.js`），因此截图反映的是商店包等价物，不含作者真实 API Key |
| 外网 | 全部外部请求走本地黑洞代理（`127.0.0.1:9339`，接受连接但不应答），**未到达 api.typesafe.ai**；本地夹具由 `127.0.0.1:8765` HTTP 与 `www.google.com:8766` HTTPS 自签服务提供 |
| 模型结果态 | 通过向 `rs.cache` 写入种子结果渲染（`kind:"page"` / `kind:"serp"`），不调用真实 API；加载/超时态通过黑洞代理挂起请求；无 Key 态不发任何请求 |
| popup | 在标签页中以 372×600 视口渲染 `popup.html`（CSS 固定 `body{width:372px}`，画面与实际 action popup 一致）；Playwright 无法点击浏览器工具栏原生 popup 窗口。为让弹窗指向指定页面，`addInitScript` 接管 `chrome.tabs.query/sendMessage`，把消息广播到当前唯一的内容脚本标签页；**界面与业务脚本未改动**（`harness:true` 已在 manifest 标注） |
| HUD | 真实内容脚本注入本地文章夹具（`http://127.0.0.1:8765/article.html`），1200×800 视口截取真实渲染。HUD 只有深色令牌，无浅色主题 |
| options | 直接打开 `chrome-extension://<id>/src/options/options.html`；全页截图、面板元素截图、560/960 两档宽度、深/浅双主题 |
| SERP | 本地 Google 结果页 DOM 夹具，结构与选择器对齐 `src/lib/engines.js` 的 google 配置；非 Google 线上真实页面 |
| 未截到项 | 见 `manifest.json → notCaptured`：原生工具栏 popup 窗口、HUD 浅色主题（产品未实现）、popup 浅色主题差异（产品未实现，light 截图与 dark 字节一致）、popup「浮层没能启动」真实触发（用消息夹具模拟 skipped=error）、SERP 徽章原生 title tooltip、真实线上搜索引擎页面、options 保存瞬间 disabled 态 |

> 说明：下文「层级」描述按画面自上而下；「交互形式」指该状态当前呈现或可用的点击/键盘/悬停行为。

---

## 1. Popup（`src/popup/popup.html` + `popup.css` + `popup.js`，视口 372×600）

**通用层级**（所有 popup 状态共享）：
1. `<header class="top">`：左侧品牌（蓝色圆角方块 logo + 文字 `Read or Skip`）；右侧 28×28 图标按钮（齿轮 SVG，`title="设置"`，`aria-label="打开设置"`，`::after` 扩大命中区）。
2. `<main>`：业务区（按状态显示：loading 卡片 / 结果卡 / unsupported 空态 / 开关组 / 条件行「解除屏蔽」「恢复评估」 / 统计行）。
3. 开关组 `.toggles`：两行（「页面浮层」副文案「打开网页时显示判定卡片」；「搜索结果标注」副文案「在 Google / 必应 / 百度 结果上打等级」），每行右侧 40×22 滑块开关，整行 `<label>` 可点，`change` 即时写 storage。
4. `<footer>`：全宽蓝色主按钮「重新评估」。
5. 实测高度（`manifest.json`）：loading 325px；结果缓存 554px；初判态 574px；blocked/paused 505px；其余 unsupported ≈450–490px；均 < 600px 上限，但初判态 574px 仅余 26px 余量。

| 文件 | 画面内容 / 层级 | 当前交互形式与状态说明 |
| --- | --- | --- |
| `popup_loading_dark_372.png` | 顶栏 → main 顶部一张卡片，左侧 12px 旋转圆环 + 文案「正在读取当前页面…」→ 开关组两行（均开）→ 底部主按钮「重新评估」。统计行缺失（未渲染）。 | 加载态；圆环 `animation: sp`（`prefers-reduced-motion` 下停止）；`tabs.query` 完成前停留。按钮此时仍可点。 |
| `popup_loading_light_372.png` | 与 dark 完全相同（`popup.css` 无浅色媒体查询）。 | 同上；系统浅色偏好下无变化（已验证字节一致）。 |
| `popup_result_cached_dark_372.png` | 顶栏 → 结果卡：标题行左「值得认真读」20px 绿色 + 右上等宽「83%」；下方理由「内容新且来源可信。」；4 条指标条（相关度 86% / 新信息 74% / 可信度 90% / 时效性 68%，轨道 6px，填充蓝 `--rs-accent`，右侧等宽百分比）；chips「阅读价值 高」「教程」「约 6 分钟」；分隔线；meta 行「缓存结果 · jev latest · 1,108 字 · 127.0.0.1」。→ 开关组（两行）→ 统计行「已评估 0 页 · 建议跳过 0 页」「缓存 1 条」→ 蓝色主按钮「重新评估」。 | 有结果态（缓存完整评估，verdict=read）；指标为只读展示（无 ARIA progress 角色）；chips 不可点击；主按钮点击触发 `RS_FORCE_REFRESH`。 |
| `popup_result_cached_light_372.png` | 与 dark 相同。 | 同上；浅色偏好未生效（缺口）。 |
| `popup_result_reeval-disabled_dark_372.png` | 同结果卡；底部主按钮变为低透明度蓝底、文案「评估中…」，整体禁用。 | 点击「重新评估」后 `btn.disabled=true`；`tabs.sendMessage(RS_FORCE_REFRESH)` 后固定 900ms `window.close()`（`popup.js:90-102`）——真实浏览器里弹窗此时已经关闭，用户看不到新结果。 |
| `popup_result_heuristic-pending_dark_372.png` | 结果卡标题为蓝色「可以跳过（初判）」+ 右上 29%；理由「本地快速估算（模型结果加载中）：相关度约 0%，可信度约 55%。」；指标 0%/50%/55%/50%；chips「阅读价值 低」「教程」「约 2 分钟」；meta「初判 · 1,108 字 · 127.0.0.1」。下方开关组/统计「缓存 0 条」/主按钮。 | 初判态（模型请求被挂起）。**无任何 loading 指示**，初判结果以与最终结果相同的视觉权重展示；同一夹具文章在模型态为「值得认真读 83%」，初判却给出「可以跳过 29%」——首屏结论会反转。 |
| `popup_result_heuristic-pending_light_372.png` | 与 dark 相同。 | 同上（浅色未实现）。 |
| `popup_firstrun_heuristic_dark_372.png` | 与初判态几乎一致：标题「可以跳过（初判）」29%，理由「本地快速估算（模型结果加载中）…」。 | 首次使用 / 未配置 API Key 时（此时 HUD 卡片已有红色「尚未配置 TypeSafe API Key」错误条）：**popup 不显示缺 Key 错误，也没有「去填写 Key」入口**，只显示误导性的初判结论与「重新评估」。 |
| `popup_firstrun_heuristic_light_372.png` | 与 dark 相同。 | 同上。 |
| `popup_unsupported_blocked_dark_372.png` | 顶栏 → unsupported 区：居中圆圈斜杠 SVG 图标 + 标题「站点已跳过评估」+ 说明「此站点已跳过评估，浮层不再出现。下方「恢复评估 / 解除屏蔽」可随时恢复。」→ 开关组 → 条件行卡片「此站点已跳过评估 / 127.0.0.1」右侧描边按钮「解除屏蔽」→ 统计行 → 主按钮。 | 站点在黑名单（`siteBlocklist`），HUD `skipped=blocked`。点击「解除屏蔽」后文案变「已解除屏蔽」、按钮隐藏（`popup.js:236-242`）。说明文案同时提到「恢复评估 / 解除屏蔽」两个按钮但该态只显示一个。 |
| `popup_unsupported_blocked_light_372.png` | 与 dark 相同。 | 同上。 |
| `popup_unsupported_paused_dark_372.png` | 与 blocked 同版式：图标 + 标题仍为「站点已跳过评估」+ 同一说明；下方条件行显示「此站点已暂停至 21:52 / 127.0.0.1」+ 按钮「恢复评估」。 | 分站点暂停（`pausedSites`）；点击「恢复评估」立即删除暂停记录并隐藏按钮。标题/说明与「暂停」语义不符（仍称「已跳过评估」）。 |
| `popup_unsupported_paused_light_372.png` | 与 dark 相同。 | 同上。 |
| `popup_unsupported_serp_dark_372.png` | 图标 + 标题「搜索结果页」+ 说明「等级与可信度已经直接标在每条结果上，不再弹浮层。」→ 开关组 → 统计「已评估 0 页 · 建议跳过 0 页」「缓存 4 条」→ 主按钮。 | 当前页是搜索页，HUD 让位给 SERP 标注；无「查看标注位置」等动作。 |
| `popup_unsupported_serp_light_372.png` | 与 dark 相同。 | 同上。 |
| `popup_unsupported_off_dark_372.png` | 图标 + 标题「浮层已关闭」+ 说明「浮层已在设置里关闭。打开上方「页面浮层」开关即可恢复。」→ 开关组（「页面浮层」开关处于关闭态，灰色）→ 统计 → 主按钮。 | `showHud=false`；用户可直接在弹窗拨回开关（即时保存）。 |
| `popup_unsupported_off_light_372.png` | 与 dark 相同。 | 同上。 |
| `popup_unsupported_not-readable_dark_372.png` | 图标 + 标题「不是可读页面」+ 说明「这不是一个可读的正文页（可能是应用页、登录页或非 HTML 内容）。」→ 开关组 → 统计 → 主按钮。 | 登录页夹具触发 `not-readable`；主按钮「重新评估」仍可点但不会改变结果（无「强制尝试」次级按钮）。 |
| `popup_unsupported_not-readable_light_372.png` | 与 dark 相同。 | 同上。 |
| `popup_unsupported_internal_dark_372.png` | 图标 + 标题「浏览器内部页面」+ 说明「内部页面、本地文件与扩展页都不允许扩展注入脚本。换个网页再试。」→ 开关组 → 统计 → 主按钮。 | 非 http(s) 页面（chrome://、file:// 等）；无按钮动作。 |
| `popup_unsupported_internal_light_372.png` | 与 dark 相同。 | 同上。 |
| `popup_unsupported_not-ready_dark_372.png` | 图标 + 标题「页面还没就绪」+ 说明「扩展可能刚安装或刚更新，页面还没加载它。刷新后重试。」→ 开关组 → 统计 → 主按钮。 | http 页面尚未注入内容脚本（`/slow` 夹具）；文案让用户手动刷新，未提供「刷新页面」按钮。 |
| `popup_unsupported_not-ready_light_372.png` | 与 dark 相同。 | 同上。 |
| `popup_unsupported_error_dark_372.png` | 图标 + 标题「浮层没能启动」+ 说明「原因：模拟存储读取失败。刷新页面可重试。」→ 开关组 → 统计 → 主按钮。 | HUD 初始化失败的弹窗态。真实触发需 storage 读取异常，无法自然复现；界面为真实渲染，消息响应由夹具注入（`skipped:'error'`）。 |
| `popup_unsupported_error_light_372.png` | 与 dark 相同。 | 同上。 |
| `popup_result_focus-visible_dark_372.png` | 结果卡同 `popup_result_cached_dark_372.png`；顶栏右侧齿轮按钮外围出现 2px 蓝色焦点环（`--rs-focus #7FB0FF`，offset 2px）。 | 按键 Tab 后第一个焦点落在齿轮按钮；`:focus-visible` 生效。 |
| `popup_result_hover_dark_372.png` | 结果卡同上；底部主按钮悬停态（`filter: brightness(1.12)`，肉眼几乎无差别）。 | 鼠标 hover 主按钮；无位移、无描边变化。 |

---

## 2. Options 设置页（`src/options/options.html` + `options.css` + `options.js`）

**通用层级**（全页截图 `options_full_*`）：
1. `<header class="hero">`：40×40 蓝色 logo + `<h1>Read or Skip</h1>` + 副标题「网页打开即刻判断：值得认真读 / 快速扫 / 可以跳过。由 TypeSafe **Jev** 决策模型驱动。」+ 右上角版本标签「v1.0.0 · Jev latest」（**实际 manifest 1.2.1，版本显示错误**；下方来源 `namespace.js:10` 写死 1.0.0）。
2. `<main>` 7 个圆角面板（`.panel`，宽 ≤820px）依次为：模型连接 / 当前关注主题 / 页面浮层 / 搜索结果标注 / 跳过评估的站点·路径 / 高级 / 用量与数据。
3. 固定底栏 `.savebar`（`position:fixed; bottom:0`，磨砂背景）：左侧 `#saveHint`（默认「修改后会自动保存」——与实际必须点保存按钮矛盾），右侧蓝色按钮「保存并应用」。
4. 交互形式总览：文本/数字输入、下拉 select、开关 checkbox（40×22 视觉，整行 label 可点）、主题标签（回车/逗号新增、× 删除、Backspace 删尾）、纯文本多行 textarea、测试连接按钮（异步反馈框）、危险描边按钮两枚、`Ctrl/Cmd+S` 保存。**所有表单改动仅标记 dirty，不会自动保存**（`options.js:191-194`），与默认提示文案不一致。

| 文件 | 画面内容 / 层级 | 当前交互形式与状态说明 |
| --- | --- | --- |
| `options_firstrun_empty-key_dark_960.png` | 全页：hero（v1.0.0 标签）→ 7 面板。连接面板：API Key 输入框显示占位符 `apikey_xxxxxxxx_xxxxxxxx` + 右侧「显示」按钮；模型 ID 预填 `jev-latest` +「测试连接」；两条 hint 说明申请方式与常用模型。主题面板默认 3 个标签；浮层/结果标注开关默认开；黑名单默认 13 行；高级 4 个数字；用量与数据 8 个统计块全 0（缓存体积 `2 B`）；两枚红色描边危险按钮；保存条默认文案。 | 首次使用（空 Key、零统计）。首屏**没有任何「尚未配置 API Key」提示或主行动按钮**；用户只能自己注意到占位符或点测试连接才发现。 |
| `options_panel-connection_test-empty-key_dark_960.png` | 连接面板元素截图：同一表单，模型 ID 下方出现红色描边结果框「请先填写 API Key。」。 | 空 Key 点击「测试连接」的即时反馈（无网络请求）；提示出现在按钮下方而非 Key 输入框旁。 |
| `options_firstrun_empty-key_light_960.png` | 与 dark 同结构的浅色版：画布 `#F5F6F8`、卡片白、文字 `#1A1D23`、蓝色主调 `#2563EB`。 | 系统浅色偏好下 `@media (prefers-color-scheme: light)` 生效（`options.css:183-201`）。 |
| `options_full_dark_960.png` | 已填 Key、有统计的完整页：Key 输入框显示 31 个圆点；主题 3 标签；浮层面板含「启用浮层」「启用扩展」两开关（`启用扩展` 在「页面浮层」组内）、自动收起延迟 `9000` 毫秒、发送给模型的内容下拉（选中「正文摘录（推荐，判定最准）」）、正文摘录上限 `6000` 字符（单位说明含「Jev 单次上限 64K tokens」）；结果标注面板开关 + 每条结果页最多评估 `8` 条；黑名单多行文本；高级 2×2 数字网格（8000 ms / 7 天 / 400 字符 / 300 条）；数据面板 8 个统计块（累计评估页数 28、模型调用次数 42、建议跳过 8、累计消耗 token 85,721、估算花费 ¥0.0252、缓存条目 3/300、缓存体积 1.1 KB、判定分布「读 9 · 扫 11 · 跳 8」换行）；下方红描边「清空缓存」「恢复默认设置」；计费 hint。固定保存条在 fullPage 截图中绘制于首屏视口底（覆盖在「启用扩展」区域上）——这是 fixed 元素在 fullPage 截图的固有伪影，真实滚动时始终贴底。 | 已配置/有数据状态。注意版本标签仍为 `v1.0.0 · Jev latest`；「判定分布」值在 4 列网格内折成两行；计费估算与 README 数字不一致（见 UX 文档）。 |
| `options_panel-connection_dark_960.png` | 连接面板（深色）：h2「模型连接」+ 说明「Key 只保存在本机 chrome.storage.local，不会上传到任何第三方，也已被 .gitignore 排除。」（**与实际把 Key 随请求发给 api.typesafe.ai 矛盾的文案**）；TypeSafe API Key 标签 + 密码输入框 +「显示」；获取方式 hint（含 console.typesafe.ai 链接、`apikey_…` 代码样式）；模型 ID 输入 +「测试连接」；常用值 hint。 | 面板级元素截图；输入框/按钮均为标准表单控件，Tab 可聚焦。 |
| `options_panel-topics_dark_960.png` | h2「当前关注主题」+ 说明「「相关度」就是相对这些主题计算的…」；标签盒 `.tagbox`（3 个标签：`AI / 大模型 ×`、`浏览器扩展开发 ×`、`前端工程 ×`）+ 末尾输入框（占位「输入主题后按回车，例如：AI Agent 编排（最多 12 个）」）；下方 hint 举 3 个更具体例子。 | 标签 × 为 13px 字符按钮（点击区约 13×13，无 aria-label，仅 title="移除"）；回车/逗号新增、失焦自动新增、空输入 Backspace 删末项；重复主题静默清空输入；超过 12 个时在底部固定 saveHint 报错（远离输入区）。 |
| `options_panel-hud_dark_960.png` | h2「页面浮层」；开关行「启用浮层 / 在网页右下角显示判定卡片」；开关行「启用扩展 / 总开关，关闭后不发任何请求」；行内字段「自动收起延迟」数字框 9000 + 单位「毫秒（0 = 不自动收起）」；字段「发送给模型的内容」下拉（正文摘录（推荐，判定最准）/ 仅标题与摘要（最保守，判定会变粗））；行内字段「正文摘录上限」数字框 6000 + 单位「字符（Jev 单次上限 64K tokens）」。 | 开关即时改 dirty；数字为原生 number 输入（无滑块/预设）；下拉为原生 select。总开关「启用扩展」被放在「页面浮层」分组内，分组语义混杂；隐私相关字段未说明发送目的地。 |
| `options_panel-serp_dark_960.png` | h2「搜索结果标注」+ 说明（列出 6 引擎、缓存与预判）；开关行「启用结果页标注 / 每条结果一次判定，按并发 5 请求发出」；行内字段「每条结果页最多评估」数字 8 + 单位「条」。 | 开关 + 数字输入；说明中「并发 5 请求」偏技术化；未提示一次搜索最多产生 8 次计费调用。 |
| `options_panel-blocklist_dark_960.png` | h2「跳过评估的站点 / 路径」+ 说明「子串匹配，一行一条。邮箱、网盘、登录页建议保留在列表里…」；7 行等宽字体 `<textarea>`（5 行示例内容：localhost / 127.0.0.1 / mail.google.com / login. / /login）。 | 纯文本多行编辑；无逐条删除/添加当前站点按钮、无语法高亮或校验；说明写「子串匹配」但实际域名条目走精确/子域匹配（`heuristics.js:221-228`）。 |
| `options_panel-advanced_dark_960.png` | h2「高级」；2×2 网格 4 个行内字段：请求超时 8000 ms；缓存有效期 7 天；最短正文长度 400 字符；缓存条目上限 300 条（LRU 淘汰）。 | 4 个原生 number 输入，标签左对齐、输入框右对齐；无默认值说明/推荐值/重置单项。 |
| `options_panel-data_dark_960.png` | h2「用量与数据」；4 列 2 行统计卡片（k 小字 + v 大号粗体）：累计评估页数 28、模型调用次数 42、建议跳过 8、累计消耗 token 85,721、估算花费 ¥0.0252、缓存条目 3 / 300、缓存体积 1.1 KB、判定分布「读 9 · 扫 11 · 跳 8」（折行）；下方两个红描边按钮「清空缓存」「恢复默认设置」；底部计费说明（约 $0.042/百万 token、单页 300–2000 token、¥0.0001 量级）。 | 「清空缓存」点击立即清空（无确认、无撤销）；「恢复默认设置」点击立即写入默认设置（含清空 API Key，见 `options.js:82-87`）并显示「已恢复默认设置，记得保存。」——与已落盘的事实矛盾，且无二次确认。 |
| `options_full_light_960.png` | 与 `options_full_dark_960.png` 同结构的浅色版。 | 浅色主题；底部 fixed 保存条伪影同上。 |
| `options_panel-connection_light_960.png` | 连接面板浅色：白底、深字、浅灰边框、蓝链接。 | 浅色主题；颜色对比复核见 `ux-issues.md`。 |
| `options_panel-topics_light_960.png` | 主题面板浅色。 | 同上。 |
| `options_panel-hud_light_960.png` | 浮层面板浅色。 | 同上。 |
| `options_panel-serp_light_960.png` | 结果标注面板浅色。 | 同上。 |
| `options_panel-blocklist_light_960.png` | 黑名单面板浅色（textarea 白底）。 | 同上。 |
| `options_panel-advanced_light_960.png` | 高级面板浅色。 | 同上。 |
| `options_panel-data_light_960.png` | 数据面板浅色：统计卡 `--rs-surface-2 #EEF1F5`；危险按钮红描边。 | 同上；danger 红 `#DC2F4C` 对白 4.61 达标；`--rs-read` 绿文本在浅色下仅 3.39:1（见 UX 对比度表）。 |
| `options_full_dark_560.png` | 560px 窄屏全页：hero 换行，副标题与版本标签仍在；面板单列；`.grid2` 变单列（`options.css:93`）；`.statgrid` 变 2 列（`:157`）；textarea 等宽内容横向仍可读；主按钮保持右对齐保存条。 | 响应式断点 640px 生效；560 下无横向滚动（实测 bodyScrollWidth=560），但页面拉长约 2628px。 |
| `options_full_light_560.png` | 560px 窄屏全页浅色版。 | 同上。 |
| `options_panel-connection_focus-input_dark_960.png` | 连接面板；API Key 输入框获焦：边框变蓝 + 外围 3px 半透明蓝晕。 | 程序聚焦（`locator.focus()`），文本输入框匹配 `:focus-visible`；`outline:none` 被 box-shadow 替代。 |
| `options_panel-connection_focus-button_dark_960.png` | 连接面板；「显示」按钮获焦：2px 亮蓝 `:focus-visible` 描边 + 2px offset。 | 键盘 Tab 从输入框移到按钮，焦点元素 id=`toggleKey`。 |
| `options_panel-data_hover-danger_dark_960.png` | 数据面板；鼠标悬停在「清空缓存」上，按钮亮度略升（`filter: brightness(1.2)`），仍是红描边。 | hover 视觉变化微弱；点击无确认（见 UX）。 |
| `options_savebar-dirty_dark_960.png` | 视口底部截图：可见高级/数据面板下半部分 + 固定保存条；左侧提示「有未保存的修改 · Ctrl/Cmd + S 快速保存」，右侧蓝色「保存并应用」按钮。 | 编辑「自动收起延迟」为 5000 后 `input` 事件触发 `markDirty()`；页面滚动到底部时保存条不遮挡内容（`body padding-bottom:88px`）。 |
| `options_savebar-saved_dark_960.png` | 同视口；保存条提示变为绿色「已保存并应用。」；按钮恢复可点。 | 点击「保存并应用」后 `save()` 完成；提示文字颜色 `--rs-read` 深色下达标。 |
| `options_panel-connection_testing_dark_960.png` | 连接面板：模型 ID 输入框旁按钮禁用并显示「测试中…」；下方结果框浅灰文字「正在向 api.typesafe.ai 发送一次最小请求…」。 | 点击「测试连接」后的加载态（真实请求由黑洞代理挂起，不访问外网）；按钮 disabled，提示语明确写出目标域名——这是设置页唯一明示会联网的位置。 |

---

## 3. 内容脚本 HUD（`src/content/hud.js`，视口 1200×800 文章页）

**通用层级**（Shadow DOM，右下角 `position:fixed; z-index:2147483646`）：
- **角标 `.pill`**：40px 高胶囊；圆点（verdict 色）+ 判定词 + 综合分 + 上箭头 SVG；`role="button" tabindex="0" aria-label="Read or Skip 判定"`；可点击/Enter/Space 切换展开。
- **展开卡片 `.card`**（宽 348px，深色半透明磨砂）：
  1. `.head`（可拖动区域，cursor:grab）：左侧 `.verdict`（20px，verdict 色）+ 来源小标签 `.src`；下方 `.reason`（12.5px 次要色，最多 2 行）；右侧 `.score`（等宽 %）+ `.iconbtn` 收起按钮（28×28，`::after` 扩大命中）。
  2. `.scale`：2px 综合分刻度线（verdict 色）。
  3. 可选 `.warn` 警告条（琥珀或红色描边，含 SVG 图标 + 文案 + 可选 `.fix` 链接）。
  4. `.metrics`：4 行（相关度/新信息/可信度/时效性），每行 72px 标签 + 6px 轨道/蓝填充 + 44px 右对齐百分比；无数据时骨架条 + `…`。
  5. `.chips`：阅读价值、内容类型、阅读分钟等中性描边 chip。
  6. `.pausemenu`（默认 hidden）：暂停 1 小时 / 暂停到今天结束 / 暂停 7 天 / 分隔线 / 红色「永久屏蔽此站」。
  7. `.foot`：左侧 `.footmeta`（耗时/字数/域名，`nowrap` 溢出隐藏）+ 右侧按钮组「重新评估」（蓝色主按钮）、「暂停 ▾」、「×」。
- 交互：点击角标展开/收起；`Esc` 仅在焦点/指针位于浮层内且展开时收起（`hud.js:887-895`）；`Alt+Shift+R` 由 SW 转发 `RS_TOGGLE_PANEL`；自动收起默认 9000ms（悬停/焦点在内时不收）；仅卡片 `.head` 支持指针拖动并保存 `rs.hud.pos`；**角标不能拖动**。

| 文件 | 画面内容 / 层级 | 当前交互形式与状态说明 |
| --- | --- | --- |
| `hud_card_result_dark_1200.png` | 白底文章页（标题 + 5 段正文）右下角浮层卡片：标题行「值得认真读」绿色 + 来源标签「缓存」+ 右上「83%」+ 收起按钮（−）；理由「内容新且来源可信。」；2px 绿色刻度线；4 条指标（86/74/90/68%）；chips「阅读价值 高」「教程」「约 6 分钟」；底栏左侧「来自缓存 · 1,108 字 · 1」被截断，右侧蓝色「重新评估」、描边「暂停 ▾」、「×」。 | 缓存完整评估结果自动展开态。底栏文字被按钮挤压裁切且无省略号（域名不可见）；主按钮白字/蓝底对比度 3.68:1。 |
| `hud_pill_result_dark_1200.png` | 同页面；卡片收起为右下角胶囊：绿点 + 「值得读」+「83%」+ 上箭头。 | 点击卡片「收起」后的角标态；点击胶囊可再展开；无法拖动（与 README/hud.js 注释声称不符）。 |
| `hud_card_pause-menu_dark_1200.png` | 卡片中部展开暂停菜单（位于 chips 与底栏之间）：四行文字按钮，前三行次要色，末行红色「永久屏蔽此站」，中间 1px 分隔线。 | 点击底栏「暂停 ▾」切换菜单显隐；点击任一项写入 `pausedSites` 或 `siteBlocklist` 后整卡立即隐藏（无二次确认/撤销条；永久屏蔽可在 popup 解除）。 |
| `hud_card_refresh-disabled_dark_1200.png` | 同结果卡；底栏「重新评估」变为禁用态（低透明度，文案「评估中…」）。 | 点击「重新评估」后 `btn.disabled=true` 并触发 force 评估（本夹具请求被挂起）；完成后恢复文案。 |
| `hud_pill_pending_dark_1200.png` | 页面右下角仅胶囊：蓝色脉冲圆点 + 「初判」+ 「29%」+ 上箭头。 | 页面加载后、模型请求进行中的初判角标；圆点 `rs-pulse` 动画（reduce-motion 下停止）。 |
| `hud_card_pending_dark_1200.png` | 初判展开卡片：标题蓝色「初判」+ 来源标签「初判」（**重复标签**）+ 29%；理由「本地快速估算（模型结果加载中）：相关度约 0%，可信度约 55%。」；指标 0/50/55/50；chips「阅读价值 低」「教程」「约 2 分钟」；底栏「本地 1ms · 1,108 字 · 1」截断 + 三按钮。 | 初判态点击胶囊展开。无加载进度条/转圈；在事实相关文章上初判给出「29% 可跳过」，与模型结果（83% 值得认真读）完全相反。 |
| `hud_card_error-nokey_dark_1200.png` | 卡片：标题蓝色「初判」+ 来源标签变为「失败」+ 右上 29%；理由同上；下方红色描边错误条：警告 SVG 图标 + 文案「尚未配置 TypeSafe API Key。」+ 红字下划线链接「前往设置填写 API Key →」；其下指标 0/50/55/50、chips、底栏（「本地 1ms · 1,108 字 · 1」截断）。 | `apiKey` 为空触发 `NO_KEY`（无网络请求）：卡片保留初判结论与分数，只在来源标签标「失败」并插入错误条；点击「前往设置」发 `RS_OPEN_OPTIONS` 打开设置页（未 `.catch`）。 |
| `hud_card_error-timeout_dark_1200.png` | 同错误布局；错误条文案「请求超时（1200ms）。」；来源标签「失败」；标题仍为蓝色「初判」。 | `timeoutMs=1200` + 黑洞代理挂起触发 `TIMEOUT`；与 NO_KEY 共用同一错误条样式，无「重试」按钮（需点底栏「重新评估」）。 |
| `hud_card_warning-redundant_dark_1200.png` | 卡片标题「快速扫」黄色 + 来源「缓存」+ 55%；理由行「⚠️ 可能没有太多新信息：与你已掌握的内容高度重复。」；刻度线黄；**下方又出现一条琥珀描边警告条，同样写「⚠️ 可能没有太多新信息：与你已掌握的内容高度重复。」**（同一句话重复两次，且 warning 条里 SVG 图标 + ⚠️ emoji 双重图标）；指标 62/28/74/50；chips「阅读价值 中」「教程」「约 6 分钟」。 | 警告态（`warning:"redundant"`）：信息重复冗余；琥珀色对比度达标。 |
| `hud_card_focus-visible_dark_1200.png` | 结果卡同 `hud_card_result_dark_1200.png`；卡片右上收起按钮「−」出现 2px 亮蓝焦点环（offset 2px）。 | 真实按 Tab：焦点从页面进入 Shadow DOM 内第一个可聚焦按钮（`data-act="collapse"`）；`:focus-visible` 生效。 |

---

## 4. 搜索结果页注入 UI（`src/content/serp.js`，视口 1200×800）

**通用层级**：
- **汇总条 `#rs-serp-summary`**（light DOM，插入结果容器首部）：左侧品牌「Read or Skip」+ 竖线分隔 + 三色圆点与计数「值得读 N」「可扫 N」「可跳过 N」（pending 时追加灰字「评估中 N」）+ 右侧「共 N 条结果被标注」。
- **每条结果标题前徽章**（Shadow DOM，宿主 `<span class="rs-serp-host">` 插在结果 `<h3>` 内首位，`:host{display:contents}`）：圆角 4px 小标签，内容「判定词 · 可信度%」+ 非颜色标记（实心圆点=read、空心圆=skim、短横=skip）；悬停显示原生 title 提示（判定 / 与查询意图相关度 % / 信息可信度 % / ⚠️ 可能名不副实）；无 hover 样式、不可聚焦。
- 明暗主题按结果容器背景亮度自动选套（`SERP_THEME` light/dark）。

| 文件 | 画面内容 / 层级 | 当前交互形式与状态说明 |
| --- | --- | --- |
| `serp_results_light_1200.png` | 浅色搜索结果夹具页（4 条结果）：顶部浅蓝底汇总条「Read or Skip | ● 值得读 1 ● 可扫 1 ● 可跳过 2 …… 共 4 条结果被标注」；每条结果标题左侧嵌入徽章：绿色「● 值得认真读 · 88%」、黄色「○ 快速扫 · 62%」、灰色「— 可以跳过 · 30%」、灰色「— 可以跳过 · 35%」；结果含蓝色标题链接、域名、摘要两行。 | 全部评估完成态（缓存种子）。徽章 88% 实为「可信度」，与弹窗右上 83%「综合分」同形不同义；汇总条用「可扫/可跳过」，徽章用「快速扫/可以跳过」，术语不统一；徽章无可交互焦点。 |
| `serp_results_dark_1200.png` | 同结构深色宿主页（背景 `#202124`、浅字）：汇总条深蓝底、徽章换深色套（深绿底浅绿字等），所有文字对比度 ≥8.4:1。 | 深色宿主自动换肤；非颜色标记保持。 |
| `serp_pending_light_1200.png` | 同浅色结果页；汇总条「值得读 0 可扫 0 可跳过 0 评估中 4」；每条标题前灰色描边小徽章「…」。 | 评估进行中（无缓存 + 请求挂起）；徽章仅「…」，无骨架/文案说明；汇总条「评估中 4」正确。 |
| `serp_error_no-key_light_1200.png` | 同上浅色页；每条徽章变为灰底「未评估」；顶部汇总条仍显示「值得读 0 可扫 0 可跳过 0 评估中 4」。 | 失败态（`apiKey` 为空 → 全部 `NO_KEY`）：徽章文案「未评估」与 skip 的灰色样式接近；汇总条**不区分失败与进行中**，仍显示「评估中 4」，无错误提示/重试入口；错误原因只在悬停 title 中。 |

---

## 5. 逐文件覆盖核对

本文件所列 68 个文件名与 `screenshots/manifest.json` 的 `entries[].file` 一一对应（27 popup + 27 options + 10 content-hud + 4 content-serp = 68）。未截到清单见 `manifest.json → notCaptured` 与 `compliance.md §11`。
