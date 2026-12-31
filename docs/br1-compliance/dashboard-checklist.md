# Chrome Web Store Dashboard 数据申报项清单（BR-1）

审计依据：`docs/audit-2026-12-31/compliance.md` §1、§2、§4、§8、§10；UX 依据：`docs/audit-2026-12-31/ux-issues.md` §1、§3。

> 说明：Dashboard 后台字段不能由仓库代码自动填写，本清单列出**每个字段应填什么**及与本仓库的对应证据。提交前请逐项核对并在 Dashboard 保存。

## 1. 隐私政策 URL（Privacy policy）

- **状态**：仓库内已有 `PRIVACY.md`（中文 + English，含 Limited Use 官方句式、数据类别、接收方 TypeSafe AI、保留与用户控制）。
- **扩展内链接**：`src/lib/constants.js` 的 `RS.PRIVACY_URL` 指向 `https://github.com/liyifan2004/browser-read-or-skip/blob/main/PRIVACY.md`（公开仓库 HTTPS 页面）。
- **Dashboard 填写值（二选一）**：
  1. 直接填上面的 GitHub blob URL（公开可访问 HTTPS）；
  2. 更推荐：把 `PRIVACY.md` 发布到自有 HTTPS 站点（或启用 GitHub Pages 后提供独立隐私页），把站点 URL 填入 Dashboard，并同步修改 `RS.PRIVACY_URL`。
- **核对**：匿名窗口打开 URL，页面可读且包含 “Limited Use” 与 `api.typesafe.ai`。

## 2. Single purpose description

填写：

> 判断当前网页与搜索结果是否值得阅读，提供页面判定浮层与搜索结果等级标注两种呈现。

不要添加翻译、稍后读、AI 摘要等额外功能描述（审计 §9）。

## 3. 权限理由（Permissions justification）

| manifest 项 | 当前值 | Dashboard 应填理由 |
| --- | --- | --- |
| `permissions` | `storage` | 保存用户设置、关注主题、API Key、本地判定缓存与用量统计；不用于跟踪。 |
| `permissions` | `activeTab` | 仅在用户点击扩展图标或按 `Alt+Shift+R` 时读取当前标签页 URL 并注入页面浮层脚本。 |
| `permissions` | `scripting` | 用户主动触发时用 `chrome.scripting.executeScript` 注入浮层脚本；用户授权搜索结果站点后注册结果页标注脚本。 |
| `host_permissions` | `https://api.typesafe.ai/*` | 调用 TypeSafe AI 的 Jev 判定接口（唯一跨域请求）。 |
| `optional_host_permissions` | 9 条搜索引擎结果页 match pattern（Google / Google HK / Google TW / Bing / Baidu / DuckDuckGo / Brave / Sogou） | 仅在用户开启「搜索结果标注」时请求；用于在该结果页注入等级徽章。默认关闭，未授权不注入。 |
| 静态 `content_scripts` | **无** | 已移除全站 `http://*/*` + `https://*/*` 静态注入（不再产生「读取和更改所有网站数据」警告）。 |

不要申请 `tabs`、`<all_urls>`、`webRequest`、`cookies` 等权限。

## 4. Privacy 标签页：Data usage 勾选

| 数据类别 | 是否勾选 | 说明（Dashboard 说明框可填） |
| --- | --- | --- |
| Website content | **勾选** | 用户同意后将页面标题、URL、meta 摘要、关注主题发给 `api.typesafe.ai` 做判定；仅在用户显式选择「发送正文摘录」时发送正文前 N 字与结构统计（默认模式仅标题与摘要）。搜索词与结果标题/URL/摘要（≤400 字）在用户开启结果页标注后发送。 |
| Web browsing activity | **勾选** | 当前页 URL/域名/搜索词用于触发页面判定与搜索结果标注；站点黑名单与暂停记录仅存本机。 |
| Personally identifiable information | 不勾选 | 不收集姓名、邮箱、账号等。 |
| Health information | 不勾选 | 不收集。 |
| Financial and payment information | 不勾选 | 不收集支付信息。 |
| Authentication information | 不勾选 | 扩展只存储用户自行填写的 TypeSafe API Key 并随请求发给 api.typesafe.ai；不处理 Google 账号或其它认证凭据。若审核要求把 API Key 归入认证信息，请在说明中注明仅用于向 TypeSafe AI 鉴权、只存本机 `chrome.storage.local`。 |
| Personal communications | 不勾选 | 不读取邮件/聊天内容；邮箱、网盘等站点默认在跳过名单中。 |
| Location | 不勾选 | 不收集地理位置。 |

## 5. Privacy 标签页：认证与声明（Certifications）

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.
- [x] 遵守 Chrome Web Store User Data Policy，包括 Limited Use requirements（与 `PRIVACY.md` 顶部声明一致）。
- **数据传输方（All parties the user data will be shared with）**：TypeSafe AI（`api.typesafe.ai`），用途：远程模型判定当前页/搜索结果是否值得阅读。
- **Remote code**：选择 **No, I am not using remote code**。扩展所有脚本随包发布；唯一 `fetch` 只解析 `api.typesafe.ai` 返回的 JSON 判定结果，不下载或执行远程脚本。

## 6. 商店描述（Listing）需显著披露的文案

建议在商店描述「隐私与数据」段落写明（与实际行为逐条一致）：

> 扩展默认只把当前页的 URL、域名、标题与摘要发送给 TypeSafe AI（api.typesafe.ai）做模型判定；首次使用前需要在设置页明确同意。可在设置里选择「仅标题与摘要」（默认）、「发送正文摘录」（最多前 6000 字）或「不发送（仅本地初判）」。搜索结果标注默认关闭，开启时需要授权访问搜索引擎站点，并会把搜索词与结果摘要（≤400 字）发送给同一个服务。API Key 只保存在本机并随请求发送给 api.typesafe.ai。判定缓存只保存在本机，可一键清空。详见隐私政策：`PRIVACY.md`。

同时说明：页面浮层由用户点击扩展图标或按 `Alt+Shift+R` 主动触发，不再在每次打开网页时自动读取页面。

## 7. 提交前人工核对清单

- [ ] Dashboard 隐私政策 URL 能在匿名窗口打开，内容与 `PRIVACY.md` 一致（不含与 Bearer 请求行为矛盾的隐私承诺）。
- [ ] Data usage 勾选只包含 Website content 与 Web browsing activity，且说明中提到 TypeSafe AI 与默认仅标题模式。
- [ ] Limited Use 认证四项全部勾选。
- [ ] 权限理由逐项填写（`storage` / `activeTab` / `scripting` / `api.typesafe.ai` / 可选搜索引擎）。
- [ ] 上传的 zip 由 `node tools/pack.mjs --versioned` 生成，自检包含 “内容扫描通过”；包内无 `src/lib/config.js`。
- [ ] 已在 TypeSafe 控制台轮换本地开发时用过的 API Key（若工作目录或仓库曾被共享）。
- [ ] 截图与宣传图（≥1 张 1280×800）另行准备（见审计 §8，未包含在 BR-1 代码范围内）。
