# BR-2 体验波次 2 验收材料

- 扩展版本：1.2.2（界面显示从 manifest 动态读取）
- 截图：70 张，全部位于本目录；逐张状态/主题/视口/说明见 `manifest.json`
- 交互回放脚本：`replay.mjs`（真实 Chrome / Playwright），实测数值见 `replay.json`
- 截图脚本：`capture.mjs`（真实 Chrome / Playwright；chrome.* 本地模拟，不访问外网、不调用真实 API）

## 覆盖范围

| 页面 | 状态 × 主题 × 视口 |
| --- | --- |
| popup | 结果 / 本地初判 / 未填 Key / 首次同意 / 暂停 / 屏蔽 / 页面未就绪 / 启动失败 / 重新评估中 × 深色、浅色（372px 宽） |
| HUD | 值得认真读 / 快速扫 / 可以跳过 / 本地初判 / 仅本地 / 未配置 Key / 重复警告 / 超时错误 × 深色、浅色 × 1200、640 宽；另有暂停菜单与撤销提示（深/浅 × 1200） |
| options | 首次同意顶部 / 已配置全页 960 与 560 / 危险操作确认 / 保存条脏态 / 主题删除与焦点 × 深色、浅色 |
| SERP | 结果标注（四档徽章 + 汇总）与失败态（未评估 + 评估失败 N + 重试）× 浅色、深色（1200 宽） |

## 截不到的项

见 `manifest.json → notCaptured`：原生工具栏 action popup 窗口、真实 api.typesafe.ai 响应与慢网、屏幕阅读器真机播报、触屏 / forced-colors、真实线上搜索引擎页面。

## 交互回放断言摘要（详见 replay.json）

- 展开 / 收起 / Esc：页面内容 bbox 最大变化 **0 px**；展开后焦点进入卡片首项；Esc 收起后焦点还原到角标；`elementFromPoint` 命中 HUD 宿主。
- 暂停菜单开合：已有元素与卡片内部相对 bbox 最大变化 **0 px**；菜单 `position: absolute`；新增 DOM 元素 **0**；Esc 关闭菜单并把焦点还原到暂停按钮；点外部关闭。
- 拖拽卡片头部 / 角标：拖拽中与拖拽后卡片内部相对 bbox 最大变化 **0 px**；页面 bbox 变化 **0 px**；新增元素 **0**；路径 `elementFromPoint` 均为 HUD 宿主；角标拖拽不误触展开。
- 暂停后撤销提示：`position: fixed`；页面 bbox 变化 **0 px**；撤销按钮命中 HUD 宿主；撤销后恢复浮层。
