# BR-1 界面前后截图证据

- **截图时间**：2027-01-01
- **基线（before）**：commit `eac94da`（`main`，版本 1.2.1）的 `git archive` 临时副本
- **改动后（after）**：分支 `feat/br1-compliance-p0`
- **采集脚本**：`docs/br1-compliance/capture.mjs`（真实 Google Chrome headless + Playwright）
- **采集方式**：直接加载扩展页面的 HTML/CSS/JS；`chrome.storage / runtime / tabs / permissions / scripting` 由本地模拟层注入，状态通过 `store` / `hudState` 显式给出；**未访问网络、未调用真实 API、未使用真实 Key**。HUD 场景在本地 HTTP 夹具文章页上按真实注入清单加载内容脚本并等待真实渲染。弹窗/设置页截图中的 `demo_key_placeholder` 是占位值，不是任何真实密钥。
- **复现**：`NODE_PATH=/opt/homebrew/lib/node_modules node docs/br1-compliance/capture.mjs --root <扩展根目录> --out <输出目录> --variant before|after`；每个目录同时生成 `manifest.json`（逐张说明与状态）。

绝对路径根：`/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/`

## 对照表

| 主题 / 对应编号 | before（`before/`） | after（`after/`） |
| --- | --- | --- |
| 设置页首次打开（compliance §4 首次告知；UX P0 首次引导、P1 版本号） | `options_firstrun_top_dark_960.png` — 无同意面板，直接显示连接面板；默认正文摘录；页头 `v1.0.0 · Jev latest` | `options_firstrun_top_dark_960.png` — 首次同意面板（默认仅标题与摘要/可选正文/不发送）+ 隐私政策链接；保存按钮禁用；页头 `v1.2.1 · jev-latest` |
| 设置页连接面板文案（compliance §3.3/§4；UX P0 矛盾文案） | `options_connection_panel_dark_960.png` — “不会上传到任何第三方”（本图为面板裁切，版本号见上方页头截图） | `options_connection_panel_dark_960.png` — “随请求发送给 api.typesafe.ai”；正文默认不发送；Key 状态徽标（本图为面板裁切，版本号见上方页头截图） |
| 隐私与发送（compliance §4 默认模式/披露；UX P0 默认值） | `options_privacy_panel_dark_960.png` — 旧「页面浮层」组内默认「正文摘录（推荐）」 | `options_privacy_panel_dark_960.png` — 独立「隐私与发送」；默认「仅标题与摘要」；新增「不发送（仅本地初判）」；披露发送字段 |
| 用量与数据 / 危险操作（UX P0 恢复默认无确认） | `options_data_panel_dark_960.png`、`options_reset_after_click_dark_960.png` — 点击恢复默认立即执行，提示「记得保存」 | `options_data_panel_dark_960.png`、`options_reset_confirm_dark_960.png` — 清空缓存显示条数；恢复默认展开内联确认条，确认前不改数据 |
| 设置页保存模型（UX P0 自动保存文案矛盾） | `options_savebar_clean_dark_960.png` — 文案「修改后会自动保存」，按钮始终可点 | `options_savebar_clean_dark_960.png` — 文案「修改后点右下角「保存并应用」」，无修改时按钮禁用 |
| 弹窗首次打开（compliance §4；UX P0 首次引导/未填 Key） | `popup_firstrun_dark_372.png`、`popup_no_key_dark_372.png` — 直接显示「可以跳过（初判）」并写「模型结果加载中」 | `popup_consent_guide_dark_372.png`、`popup_no_key_guide_dark_372.png` — 同意引导卡 / 填写 API Key 引导卡，不显示初判结论 |
| 弹窗初判与最终结论分层（UX P0；中文主题匹配） | `popup_heuristic_pending_dark_372.png` — 20px 蓝色「可以跳过（初判）」 | `popup_heuristic_pending_dark_372.png` — 中性 16px「本地初判」+「不作最终结论」标签 + 「模型评估中…」状态条 |
| 弹窗最终结论对照（保留第一视觉） | `popup_final_result_dark_372.png` | `popup_final_result_dark_372.png` |
| HUD 初判分层 + 中文主题匹配（UX P0） | `hud_heuristic_pending_dark_1200.png` — 蓝色标题「初判」+来源「初判」重复；夹具文章相关度 **0%**、可跳过 | `hud_heuristic_pending_dark_1200.png` — 中性「本地初判」+「不作最终结论」+「模型评估中…」；中文主题命中，相关度 **81%**（65%） |
| HUD 未配置 Key（UX P1 错误态保留错误结论） | `hud_no_key_dark_1200.png` — 保留「可以跳过（初判）」并在其上叠红条 | `hud_no_key_guide_dark_1200.png` — 引导卡「尚未配置 TypeSafe API Key」+「打开设置」主按钮 + 隐私政策，不把初判画成结论 |
| HUD 首次同意门禁（compliance §4 首次同意） | （基线无此状态） | `hud_consent_guide_dark_1200.png` — 未同意时显示「先确认数据怎么用」+ 打开设置，不抽取/不发请求 |
| HUD 仅本地模式（compliance §4 可选「不发送」） | （基线无此模式） | `hud_local_only_dark_1200.png` — 「本地初判」+「仅本地模式」标签 + 说明，不发模型请求 |

## 逐文件清单（绝对路径）

Before（12 张）：

- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/hud_heuristic_pending_dark_1200.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/hud_no_key_dark_1200.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/options_connection_panel_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/options_data_panel_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/options_firstrun_top_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/options_privacy_panel_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/options_reset_after_click_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/options_savebar_clean_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/popup_final_result_dark_372.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/popup_firstrun_dark_372.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/popup_heuristic_pending_dark_372.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/before/popup_no_key_dark_372.png`

After（14 张）：

- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/hud_consent_guide_dark_1200.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/hud_heuristic_pending_dark_1200.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/hud_local_only_dark_1200.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/hud_no_key_guide_dark_1200.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/options_connection_panel_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/options_data_panel_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/options_firstrun_top_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/options_privacy_panel_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/options_reset_confirm_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/options_savebar_clean_dark_960.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/popup_consent_guide_dark_372.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/popup_final_result_dark_372.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/popup_heuristic_pending_dark_372.png`
- `/Users/liyifan/Projects/browser-read-or-skip-br1/docs/br1-compliance/screenshots/after/popup_no_key_guide_dark_372.png`

## 真实 Chrome 加载验证（补充）

除截图脚本外，已用真实 Google Chrome headless + CDP `Extensions.loadUnpacked` 加载本分支未打包目录（无 `config.js`）：

- 扩展加载成功，Service Worker 启动：`src/background/service-worker.js`
- `chrome.runtime.getManifest()`：`version=1.2.1`、`permissions=[storage, activeTab, scripting]`、`host_permissions=[https://api.typesafe.ai/*]`、`optional_host_permissions=9 条`、无 `content_scripts`
- 打开 `src/options/options.html`：无控制台错误、无失败请求（原 `config.js` 404 已消失）；页面头部显示 `v1.2.1 · jev-latest` 与首次同意面板
- `chrome.permissions.contains({origins: optional_host_permissions})` 初始为 `false`，动态脚本注册表为空（未授权前不注入结果页脚本）
