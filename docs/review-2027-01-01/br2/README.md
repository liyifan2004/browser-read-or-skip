# BR-2 体验波次 2 验收材料

- 扩展版本：1.2.2（界面显示从 manifest 动态读取）
- 取证基线 commit：`manifest.json` / `replay.json` / `pixel-checks.json` 均记录 `sourceCommit`（本次为 `f2ac677`，视觉返修提交）
- 截图：70 张，全部位于本目录；逐张状态/主题/视口/说明/实测尺寸见 `manifest.json`
- 交互回放脚本：`replay.mjs`（真实 Chrome / Playwright），实测数值见 `replay.json`
- 像素实测脚本：`verify-pixels.mjs`，实测数值见 `pixel-checks.json`
- 截图脚本：`capture.mjs`（真实 Chrome / Playwright；chrome.* 本地模拟，不访问外网、不调用真实 API）

## 覆盖范围

| 页面 | 状态 × 主题 × 视口 |
| --- | --- |
| popup | 结果 / 本地初判 / 未填 Key / 首次同意 / 暂停 / 屏蔽 / 页面未就绪 / 启动失败 / 重新评估中 × 深色、浅色（372px 宽） |
| HUD | 值得认真读 / 快速扫 / 可以跳过 / 本地初判 / 仅本地 / 未配置 Key / 重复警告 / 超时错误 × 深色、浅色 × 1200、640 宽；另有暂停菜单与撤销提示（深/浅 × 1200） |
| options | 首次同意顶部 / 已配置全页 960 与 560 / 危险操作确认 / 保存条脏态 / 主题删除与焦点 × 深色、浅色 |
| SERP | 结果标注（四档徽章 + 汇总）与失败态（未评估 + 评估失败 N + 重试）× 浅色、深色（1200 宽） |

## 视觉返修实测摘要（详见 pixel-checks.json）

- 指标条填充：popup 深色四行填充宽度 **171.08 / 141.95 / 160.16 / 112.83 px**（高 6px，`display:block`），指标区截图像素计数强调色 **3468 px**；HUD 深/浅 × 1200/640 同值、各 **3468 px**。
- 错误态 / 仅本地模式：`.scalefill` 渲染宽度 **0 px**，`.scale` 区域填充色像素 **0**（深/浅 × error/local）。
- 浅色 HUD 错误条文字：`#C0263F` on `#FFF3F5`，对比度 **5.40:1**（12px 正文，≥4.5:1）。
- options 危险确认条取消按钮：`outline: 2px solid rgb(29, 78, 216)`，offset 2px。
- HUD 模型标签：`jev-latest`（原始值）；NO_KEY 标题仅出现 1 次；错误态标签「失败」与虚线框「模型评估未完成…」不重复。

## 截不到的项

见 `manifest.json → notCaptured`：原生工具栏 action popup 窗口、真实 api.typesafe.ai 响应与慢网、屏幕阅读器真机播报、触屏 / forced-colors、真实线上搜索引擎页面。

## 交互回放断言摘要（详见 replay.json）

- 展开 / 收起 / Esc：页面内容 bbox 最大变化 **0 px**；展开后焦点进入卡片首项；Esc 收起后焦点还原到角标；`elementFromPoint` 命中 HUD 宿主；MutationObserver 真实计数新增元素 **0**、占位元素 **0**。
- 暂停菜单开合：已有元素与卡片内部相对 bbox 最大变化 **0 px**；菜单 `position: absolute`；Esc 关闭菜单并把焦点还原到暂停按钮；点外部关闭。
- 拖拽卡片头部 / 角标：拖拽中与拖拽后卡片内部相对 bbox 最大变化 **0 px**；页面 bbox 变化 **0 px**；新增元素 **0**；路径 `elementFromPoint` 均为 HUD 宿主；角标拖拽不误触展开。
- 暂停后撤销提示：`position: fixed`；页面 bbox 变化 **0 px**；MutationObserver 真实计数新增 **2** 个元素（均位于 fixed toast 内，占位元素 **0**）；撤销按钮命中 HUD 宿主；撤销后恢复浮层。
