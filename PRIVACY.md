# Read or Skip 隐私政策 / Privacy Policy

- **生效日期 / Effective date**: 2027-01-01
- **适用扩展 / Extension**: Read or Skip — 值得读吗（Chrome / Edge，Manifest V3）
- **联系 / Contact**: [GitHub Issues](https://github.com/liyifan2004/browser-read-or-skip/issues)

> **Limited Use 声明（官方句式）**
>
> The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.
>
> 中文说明：本扩展对从 Google API 获得的信息的使用，将遵守 Chrome Web Store 用户数据政策（包括 Limited Use 要求）。

---

## 1. 概要（中文）

Read or Skip 的核心功能是判断当前网页或搜索结果是否值得阅读。这项判断由扩展在本机计算的「本地初判」和 TypeSafe AI 的远程模型（Jev）共同完成。

**默认情况下，只有在你首次打开设置页明确同意之后，扩展才会把页面信息发送给远程模型；默认隐私模式为「仅标题与摘要」，不会发送正文摘录。**

### 1.1 我们处理哪些数据

| 数据类别 | 具体内容 | 何时处理 | 是否离开本机 |
| --- | --- | --- | --- |
| 网页内容（Website content） | 当前页 URL、域名、标题、meta 摘要；仅在用户显式选择「发送正文摘录」时，另加正文前 N 个字符（默认 6000，范围 500–30000）与结构统计（字数、段落数、标题数、代码块数、图片数、链接密度） | 用户点击扩展图标或按 `Alt+Shift+R` 触发页面评估时 | **仅「仅标题与摘要」或「发送正文摘录」模式且已同意时发送给 `api.typesafe.ai`**；「仅本地初判」模式不发送 |
| 网页内容（Website content，搜索结果） | 搜索词、每条结果的 URL、标题、摘要（最多 400 字），最多 `serpMaxResults` 条（默认 8） | 用户授权搜索引擎站点权限并开启「结果页标注」后，打开搜索结果页时 | 发送给 `api.typesafe.ai` |
| 浏览活动（Web browsing activity） | 上面列出的 URL、域名、搜索词；跳过评估的站点/路径列表（`siteBlocklist`）；分站点暂停记录（`pausedSites`） | 触发评估、生成页面浮层、保存设置时 | `siteBlocklist` / `pausedSites` 只存本机 `chrome.storage.local`；URL / 搜索词仅在评估时随上述内容发送 |
| 关注主题（User-provided preferences） | 你在设置里填写的关注主题列表 | 评估时作为 `focusTopics` 字段发送 | 发送给 `api.typesafe.ai` |
| API Key（Authentication） | 你填写的 TypeSafe API Key | 每次向 `api.typesafe.ai` 发起请求时放在 `Authorization: Bearer` 头中 | 只存本机 `chrome.storage.local`，仅随请求发送给 `api.typesafe.ai`，不发送给其它服务 |
| 本地缓存与统计 | 最近 7 天（可配置）最多 300 条（可配置）判定结果，包含 URL 键、页面标题、判定字段；累计页数、调用次数、token、判定分布；浮层位置 | 评估完成后写入本机 | **不离开本机** |

扩展不收集：姓名、邮箱、账号密码、支付信息、健康信息、精确位置、个人通讯内容、键盘输入记录；不投放广告；不向任何广告、分析或数据经纪方出售或共享数据；没有遥测或统计上报。

### 1.2 数据发送目的地与用途

- **唯一接收方**：TypeSafe AI（`https://api.typesafe.ai/v1/systemone`），用于远程模型判定（判断当前页/搜索结果是否值得阅读、相关度、新信息、可信度、时效性等）。
- **传输方式**：HTTPS `POST` 请求，JSON 请求体；响应仅包含结构化判定答案，扩展不会在页面里执行远程代码。
- **不发送给其它第三方**：除 `api.typesafe.ai` 外，扩展不向任何域发起网络请求。
- **远程数据保留**：TypeSafe AI 对请求数据的处理与保留适用其自身政策；本扩展不保存远程服务端日志。请在申请 API Key 时同时查阅 TypeSafe AI 的隐私说明。

### 1.3 首次同意与用户控制

- 首次安装后扩展打开设置页，展示本政策摘要并请你选择：
  1. **仅标题与摘要（默认）**：发送 URL、域名、标题、meta 摘要、关注主题；
  2. **发送正文摘录**：额外发送正文前 N 字与结构统计；
  3. **不发送（仅本地初判）**：不调用远程模型，只在本机计算并显示本地初判。
- 在你明确点击「同意并开始使用」之前，扩展不会发送任何页面数据、不会调用远程模型；页面浮层与弹窗只显示设置引导。
- 你可以随时在设置页更改隐私模式、关闭总开关（不显示浮层、不标注搜索、不发请求）、清空本地缓存（「用量与数据」→「清空缓存」）、恢复默认设置（会清空 API Key 并撤回同意），或卸载扩展（Chrome 会删除全部本地存储数据）。
- 搜索结果标注默认关闭；开启时浏览器会请求访问 6 个搜索引擎站点的可选权限，你可以拒绝或随时在浏览器扩展设置里撤回。
- 扩展还会在本机处理页面正文抽取、站点黑名单匹配与页面结构统计（用于本地初判）。这些处理不离开本机，但属于对网页内容的处理，因此在此一并披露。

### 1.4 数据安全与存储

- 本机存储：设置、API Key、缓存、统计与暂停记录保存在 `chrome.storage.local`（Chrome 扩展本地存储，通常为明文）。请勿在共享电脑上保留长期有效的 API Key；可在 TypeSafe 控制台轮换 Key。
- 传输安全：到 `api.typesafe.ai` 的请求强制使用 HTTPS。
- 缓存与统计不包含完整正文；缓存按 URL 键保存标题与判定结果，7 天后过期（可在设置中调整），超过条目上限自动淘汰最旧条目。

### 1.5 Limited Use 承诺

- 从 Google API 获得的信息仅用于提供或改进扩展的单一用途（判断网页/搜索结果是否值得阅读），不会用于广告、个性化广告、信用评估或与单一用途无关的目的。
- 不会将用户数据出售给第三方；不会用于确定信用度或用于放贷目的；不会允许人工读取用户数据，除非：获得用户明确同意、出于安全目的（如调查滥用）、遵守法律，或用于扩展内部运营且数据已聚合/匿名化。
- 上述承诺与 Chrome Web Store User Data Policy（包括 Limited Use requirements）一致。

### 1.6 政策变更

政策更新会同步修改本文件并更新「生效日期」；涉及数据用途或接收方的重大变更会在扩展设置页提示并重新征得同意。

---

## 2. English Summary

This Privacy Policy explains how **Read or Skip** handles user data. If there is any conflict between the Chinese and English versions, the Chinese version controls.

**Core purpose.** Read or Skip decides whether the current web page or search results are worth reading. It combines a local heuristic with remote model judgments from TypeSafe AI (Jev).

**Data we process.**

- **Website content**: URL, domain, title, meta description, focus topics. Only if you explicitly select “Send body excerpt”, the extension also sends the first N characters of the page body (default 6,000; range 500–30,000) and structural statistics (character/paragraph/heading/code-block/image counts, link density). For search results, it sends the search query and each result's URL, title and snippet (up to 400 characters), up to the configured limit.
- **Web browsing activity**: the URLs, domains and search queries listed above; the local site blocklist and per-site pause timestamps (stored locally only).
- **Authentication information**: your TypeSafe API Key, stored locally in `chrome.storage.local` and sent only to `api.typesafe.ai` in the `Authorization: Bearer` header for each model request.
- **Local cache and usage statistics**: recent judgments (default 7 days / 300 entries; URL key, page title, verdict fields) and counters (pages, calls, tokens, verdict distribution). These stay on your device.

**Recipient and purpose.** The only network destination is **TypeSafe AI** at `https://api.typesafe.ai/v1/systemone`, used to produce the reading judgment. Requests use HTTPS JSON and the response is parsed as structured answers; no remote code is downloaded or executed. No other third parties receive data. There is no telemetry, advertising, analytics, sale or sharing of data.

**Consent and controls.** On first install, the extension opens its options page and asks you to choose a privacy mode: **Titles and descriptions only (default)**, **Send body excerpt**, or **Send nothing (local-only)**. Before you explicitly consent, no page data is sent and no remote request is made. You can change the mode, disable the extension, clear the local cache, reset settings (which clears the API Key and withdraws consent), or uninstall the extension at any time. Search-result annotation is off by default and requires an optional host permission for the supported search engines.

**Retention and security.** Local cache entries expire by TTL and LRU limits; uninstalling removes extension storage. Data in transit uses HTTPS. `chrome.storage.local` is not encrypted at rest by the extension. TypeSafe AI's handling of requests is governed by its own policies.

**Limited Use.** The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements. We do not use Google user data for advertising, creditworthiness, sale, or any unrelated purpose; no humans read it except with your affirmative consent, for security purposes, to comply with law, or for internal operations with aggregated/anonymized data.

**Contact.** https://github.com/liyifan2004/browser-read-or-skip/issues
