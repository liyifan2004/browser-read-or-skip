# BR-1 权限收窄迁移与兼容影响记录

对应审计：`docs/audit-2026-12-31/compliance.md` §1.14、§1.19、§1.20、§2、§7；`docs/audit-2026-12-31/ux-issues.md` §1「当前站点控制」与 §3「页面浮层面板」。

## 1. 变更前后对照

| 项目 | 变更前（1.2.1） | 变更后（BR-1） |
| --- | --- | --- |
| `manifest.permissions` | `storage`, `activeTab`（`activeTab` 冗余） | `storage`, `activeTab`, `scripting` |
| `manifest.host_permissions` | `https://api.typesafe.ai/*` | 不变 |
| `manifest.optional_host_permissions` | 无 | 9 条搜索引擎结果页匹配规则（由 `src/lib/engines.js` 单一事实源经 `tools/sync-engines.mjs` 同步） |
| `manifest.content_scripts` | 两条静态注入：全站 `http://*/*` + `https://*/*` 注入 HUD；9 条结果页注入 SERP | **删除**（无静态内容脚本） |
| HUD 注入方式 | 页面加载时 `document_start` 自动注入 | 用户点击工具栏图标打开弹窗，或按 `Alt+Shift+R` 时，通过 `activeTab` + `chrome.scripting.executeScript({ files: RS.HUD_SCRIPTS })` 按需注入 |
| SERP 注入方式 | 静态声明（安装即获得搜索引擎站点访问） | 默认关闭；用户在设置/弹窗开启「结果页标注」时，通过 `chrome.permissions.request({ origins })` 请求可选权限；Service Worker 用 `chrome.scripting.registerContentScripts` 按 `RS.SERP_SCRIPTS` 动态注册，关闭或撤权时注销 |
| 安装警告 | 「读取和更改你在所有网站上的所有数据」+ api.typesafe.ai | 仅 `api.typesafe.ai`；可选搜索引擎权限仅在用户开启结果页标注时当面询问 |

注入清单单一事实源：`src/lib/constants.js` 的 `RS.HUD_SCRIPTS` 与 `RS.SERP_SCRIPTS`（测试 01 校验依赖顺序与文件存在，测试 15 校验可选权限与 `engines.js` 一致）。

## 2. 用户可见行为变化（兼容影响）

1. **不再自动在任意页面弹出浮层**：打开网页后不会自动读取正文；用户点击扩展图标或按 `Alt+Shift+R` 才会注入并评估当前页。这是审计 §2.3 路径 1 的推荐取舍：用「主动触发」换取安装 0 全站警告。
2. **弹窗打开会按需注入 HUD**：在 http/https 页面点击扩展图标时，弹窗先尝试与已注入的 HUD 通信；没有接收方时调用 `scripting.executeScript` 注入 `RS.HUD_SCRIPTS`，轮询等待挂载后再展示结果/引导。
3. **首次启动（安装）打开设置页**：`onInstalled(reason === "install")` 调用 `chrome.runtime.openOptionsPage()`，用户必须看到数据说明并点击「同意并开始使用」后才允许远程评估。
4. **旧用户升级**：`coerceSettings` 合并新字段，旧设置（主题、黑名单、缓存、Key）保留；缺失的 `consentVersion` 默认为 0，因此升级后同样要先在设置页确认同意。同意面板默认选中「仅标题与摘要」；旧值 `privacyMode: "full"` 不会直接生效，除非用户在同意面板/设置中明确选择「发送正文摘录」。
5. **搜索结果标注默认关闭**：旧版本默认 `annotateSerp: true`；升级后若旧存储里仍是 `true` 但用户未授予可选权限，Service Worker 启动/同步时会把 `annotateSerp` 如实关掉落盘，避免界面显示开启却永不生效。用户需要到设置页或弹窗重新开启并同意权限请求。
6. **已打开的页面**：更新/安装前已打开的标签页没有 HUD 脚本；点击扩展图标或按 `Alt+Shift+R` 会按需注入，无需刷新。已打开的搜索结果页需要刷新或重新打开才会出现徽章。
7. **弹窗关闭/重开**：每次打开弹窗会触发一次 HUD 注入检查（若已挂载则直接通信），不重复注入脚本（`window.__RS_HUD_LOADED__` 与 `RS_GET_HUD_STATE` 双重保护）。
8. **快捷键**：`Alt+Shift+R` 仍是 `chrome.commands` 统一路由；HUD 未注入时由 Service Worker 注入脚本，等 HUD 挂载后按需展开，不重复调用 `boot()`。
9. **缓存与统计**：读写路径不变；`chrome.storage.local` 中数据无需迁移。
10. **隐私模式枚举**：新增 `none`（仅本地初判），`privacyMode` 默认值从 `full` 改为 `titles`；非法值在 `coerceSettings` 中回退到 `titles`。

## 3. 浏览器与运行环境兼容

| 能力 | 最低版本 | 说明 |
| --- | --- | --- |
| `chrome.scripting.executeScript` | Chrome 88+ | 当前 `minimum_chrome_version` 为 116，满足 |
| `chrome.scripting.registerContentScripts` / `updateContentScripts` | Chrome 96+ | 同上；不支持时 `syncSerpScript` 安全跳过 |
| `optional_host_permissions` | Chrome 88+ | 仅 Chrome / Edge Chromium 内核支持；本扩展原本只面向 Chrome/Edge |
| `activeTab` 授权时机 | 点击 action（打开弹窗）、`commands` 快捷键 | 授权仅对当前标签页、在用户触发上下文中有效；刷新/跳转后需再次触发 |
| 权限撤销 | `chrome.permissions.onRemoved` | 用户在浏览器扩展设置里撤回搜索引擎权限后，Service Worker 重新同步并注销动态脚本，标注不再生效 |

已知边界：
- 受限页面（`chrome://`、`view-source:`、`file://` 等）无法注入，弹窗给出「浏览器内部页面」说明；原来的全站静态注入同样不能注入这些页面。
- `activeTab` 不会授予跨域请求能力；模型请求仍由 Service Worker 凭 `host_permissions: https://api.typesafe.ai/*` 发起。
- 若用户拒绝搜索引擎可选权限，设置页与弹窗会明确提示「未授予访问搜索引擎页面的权限」，不会静默假装开启。

## 4. 回滚与排查

- 若需回滚到全站静态注入：恢复 `manifest.json` 的 `content_scripts` 与 `permissions`，并恢复测试 01/15/07/08/09 对应契约；注意会重新引入「所有网站」安装警告，不建议。
- 排查结果页不出现徽章的顺序：
  1. 设置页隐私模式是否为「不发送（仅本地初判）」或未同意；
  2. 「启用结果页标注」是否开启；
  3. `chrome.permissions.contains` 是否已获得搜索引擎 origins；
  4. Service Worker 的 `getRegisteredContentScripts()` 是否有 `id: "rs-serp"`；
  5. 页面是否在授权前已打开（需刷新）。
- 排查页面不出现浮层：确认页面协议是 http/https、已同意、Key 已配置（或隐私模式为 `none`）、当前站不在黑名单/暂停列表；点击扩展图标或按 `Alt+Shift+R` 触发。

## 5. 验证记录

- 自动测试：`npm test` 覆盖 01-manifest（无静态 content_scripts、权限面、可选权限同步）、08-hud（同意门禁、仅本地模式、默认仅标题）、09-service-worker（未同意/仅本地拒绝、动态注册/注销、快捷键按需注入）、10-pages（弹窗同意/未填 Key 引导、按需注入）、13-pack（假 Key 拦截）。
- 真实 Chrome 加载与截图见 `docs/br1-compliance/screenshots/README.md`。
