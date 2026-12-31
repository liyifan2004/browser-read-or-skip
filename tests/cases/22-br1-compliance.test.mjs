/**
 * BR-1 合规基线（suite 22）：隐私政策 / Limited Use / Dashboard 数据申报清单 / 权限迁移记录。
 * 这些文档是商店审核的直接证据，文案与代码行为必须一致。
 */
import { describe, it } from "../harness/registry.mjs";
import * as a from "../harness/assert.mjs";
import { readFile, readManifest } from "../harness/env.mjs";

describe("BR-1 / 隐私政策与 Limited Use", () => {
  it("PRIVACY.md 存在且包含官方 Limited Use 句式", () => {
    const text = readFile("PRIVACY.md");
    a.includes(
      text,
      "The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements."
    );
    a.includes(text, "Limited Use");
    a.includes(text, "api.typesafe.ai");
    a.includes(text, "TypeSafe AI");
  });

  it("隐私政策覆盖数据类别、保留、用户控制与联系信息", () => {
    const text = readFile("PRIVACY.md");
    a.includes(text, "Website content");
    a.includes(text, "Web browsing activity");
    a.includes(text, "仅标题与摘要");
    a.includes(text, "不发送（仅本地初判）");
    a.includes(text, "chrome.storage.local");
    a.includes(text, "7 天");
    a.includes(text, "清空缓存");
    a.includes(text, "卸载扩展");
    a.includes(text, "issues");
    a.notIncludes(text, "不会上传到任何第三方");
  });

  it("Dashboard 数据申报项清单覆盖 Data usage、权限理由与认证项", () => {
    const text = readFile("docs/br1-compliance/dashboard-checklist.md");
    a.includes(text, "Privacy policy");
    a.includes(text, "Single purpose");
    a.includes(text, "Website content");
    a.includes(text, "Web browsing activity");
    a.includes(text, "activeTab");
    a.includes(text, "scripting");
    a.includes(text, "optional_host_permissions");
    a.includes(text, "TypeSafe AI");
    a.includes(text, "Limited Use");
    a.includes(text, "Remote code");
    a.notIncludes(text, "不会上传到任何第三方");
  });

  it("权限迁移与兼容影响记录覆盖新旧 manifest、升级行为与用户触发变化", () => {
    const text = readFile("docs/br1-compliance/permissions-migration.md");
    a.includes(text, "content_scripts");
    a.includes(text, "optional_host_permissions");
    a.includes(text, "activeTab");
    a.includes(text, "scripting");
    a.includes(text, "Alt+Shift+R");
    a.includes(text, "consentVersion");
    a.includes(text, "annotateSerp");
    a.includes(text, "兼容");
  });

  it("扩展内隐私链接指向公开 HTTPS 地址，且与 manifest 无全站 host", () => {
    const env = readFile("src/lib/constants.js");
    const m = readManifest();
    a.match(env, /RS\.PRIVACY_URL\s*=\s*"https:\/\/[^"]+"/, "RS.PRIVACY_URL 必须是 HTTPS");
    a.notOk(m.content_scripts && m.content_scripts.length, "不应有静态 content_scripts");
    a.deepEqual(m.permissions, ["storage", "activeTab", "scripting"]);
  });
});
