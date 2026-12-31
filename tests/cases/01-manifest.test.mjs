/**
 * manifest.json 与代码的一致性。
 * 这类测试的价值：manifest 是最容易手滑写错、且出错后报错信息最难懂的地方。
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, it } from "../harness/registry.mjs";
import * as a from "../harness/assert.mjs";
import { ROOT, readManifest, exists, createEnv, loadLibs } from "../harness/env.mjs";

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      if (name === "node_modules" || name === ".git" || name === ".workbuddy") continue;
      walk(p, out);
    } else {
      out.push(path.relative(ROOT, p).replace(/\\/g, "/"));
    }
  }
  return out;
}

/**
 * 抹掉注释与字符串字面量，只留"会在浏览器里真正执行"的代码。
 * 否则 siteBlocklist 里的 "chrome.google.com/webstore" 会被误判成调用了 chrome.google。
 */
function stripLiterals(src) {
  return String(src)
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\w])\/\/[^\n]*/g, "$1 ")
    .replace(/`(?:\\.|[^`\\])*`/g, '""')
    .replace(/'(?:\\.|[^'\\\n])*'/g, '""')
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""');
}

function loadRS() {
  const env = createEnv({});
  loadLibs(env, [], { includeBase: true });
  return env.win.RS;
}

/** 解 PNG 的 alpha 包围盒（用于校验 128 图标 16px 透明边距） */
function pngAlphaBBox(rel) {
  const buf = fs.readFileSync(path.join(ROOT, rel));
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
  }
  a.equal(bitDepth, 8, rel + " 应为 8-bit PNG");
  a.equal(colorType, 6, rel + " 应为 RGBA PNG");
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * 4;
  let off = 0;
  let prev = Buffer.alloc(stride);
  const rows = [];
  for (let y = 0; y < height; y++) {
    const filter = raw[off++];
    const line = Buffer.from(raw.subarray(off, off + stride));
    off += stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? line[x - bpp] : 0;
      const up = prev[x];
      const upLeft = x >= bpp ? prev[x - bpp] : 0;
      if (filter === 1) line[x] = (line[x] + left) & 255;
      else if (filter === 2) line[x] = (line[x] + up) & 255;
      else if (filter === 3) line[x] = (line[x] + ((left + up) >> 1)) & 255;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        line[x] = (line[x] + pr) & 255;
      }
    }
    rows.push(line);
    prev = line;
  }
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rows[y][x * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { width, height, minX, minY, maxX, maxY };
}

describe("manifest 一致性", () => {
  const m = readManifest();
  const allFiles = walk(ROOT);
  const RS = loadRS();

  it("是合法 JSON 且 manifest_version 为 3", () => {
    a.equal(m.manifest_version, 3);
    a.match(m.version, /^\d+\.\d+\.\d+$/, "version 必须是 x.y.z");
    a.isString(m.name);
    a.gt(m.name.length, 0);
    a.gt((m.description || "").length, 0, "description 不能为空");
  });

  it("不再有静态全站 content_scripts；注入清单集中在 constants.js", () => {
    a.notOk(m.content_scripts && m.content_scripts.length, "不应再声明 content_scripts（全站静态注入已移除）");
    a.deepEqual(RS.HUD_SCRIPTS[0], "src/lib/namespace.js", "HUD 注入清单 namespace 必须最先");
    a.equal(RS.HUD_SCRIPTS[RS.HUD_SCRIPTS.length - 1], "src/content/hud.js", "hud 应最后注入");
    a.equal(RS.HUD_SCRIPTS.includes("src/content/serp.js"), false, "HUD 清单不应含 serp.js");
    a.equal(RS.SERP_SCRIPTS[0], "src/lib/namespace.js", "SERP 注入清单 namespace 必须最先");
    a.equal(RS.SERP_SCRIPTS[RS.SERP_SCRIPTS.length - 1], "src/content/serp.js", "serp 应最后注入");
    a.equal(RS.SERP_SCRIPTS.includes("src/content/hud.js"), false, "SERP 清单不应含 hud.js");
  });

  it("所有被引用的脚本 / 样式 / 图标文件都真实存在", () => {
    const refs = [];
    refs.push(m.background.service_worker);
    for (const cs of m.content_scripts || []) refs.push(...cs.js);
    refs.push(...RS.HUD_SCRIPTS, ...RS.SERP_SCRIPTS);
    for (const size of Object.keys(m.icons)) refs.push(m.icons[size]);
    for (const size of Object.keys(m.action.default_icon)) refs.push(m.action.default_icon[size]);
    refs.push(m.action.default_popup);
    refs.push(m.options_ui.page);

    const missing = refs.filter((r) => !exists(r));
    a.deepEqual(missing, [], "以下文件被 manifest/注入清单引用但不存在：" + missing.join(", "));
  });

  it("图标是真实 PNG 且四种尺寸齐全", () => {
    for (const size of [16, 32, 48, 128]) {
      const rel = m.icons[String(size)];
      const buf = fs.readFileSync(path.join(ROOT, rel));
      a.gt(buf.length, 50, rel + " 体积过小，不像有效 PNG");
      const sig = buf.subarray(0, 8).toString("hex");
      a.equal(sig, "89504e470d0a1a0a", rel + " 不是 PNG");
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      a.equal(w, size, rel + " 宽度不符");
      a.equal(h, size, rel + " 高度不符");
    }
  });

  it("128 图标符合商店规格：96×96 画面 + 四周 16px 透明边距", () => {
    const box = pngAlphaBBox(m.icons["128"]);
    a.equal(box.width, 128);
    a.equal(box.height, 128);
    a.equal(box.minX, 16, "左透明边距应为 16px");
    a.equal(box.minY, 16, "上透明边距应为 16px");
    a.equal(box.maxX, 111, "右边界应为 111（画面宽 96）");
    a.equal(box.maxY, 111, "下边界应为 111（画面高 96）");
  });

  it("内容脚本的注入顺序满足依赖：namespace 最先、入口最后", () => {
    const js = RS.HUD_SCRIPTS;
    const idx = (f) => js.indexOf(f);
    a.gt(idx("src/lib/constants.js"), idx("src/lib/namespace.js"), "constants 必须在 namespace 之后");
    a.gt(idx("src/lib/storage.js"), idx("src/lib/constants.js"), "storage 必须在 constants 之后");
    a.gt(idx("src/lib/heuristics.js"), idx("src/lib/constants.js"), "heuristics 依赖 constants");
    a.gt(idx("src/lib/extract.js"), idx("src/lib/heuristics.js"), "extract 依赖 heuristics");
    a.gt(idx("src/content/hud.js"), idx("src/lib/extract.js"), "hud 依赖 extract");
  });

  it("类库文件都有加载去处（HUD/SERP 注入清单或后台专用）", () => {
    const declared = new Set([...RS.HUD_SCRIPTS, ...RS.SERP_SCRIPTS]);
    const allLibs = allFiles.filter((f) => /^src\/lib\/[a-z-]+\.js$/.test(f));
    const templateOnly = "src/lib/config.example.js";
    const mainOnly = "src/lib/config.js"; // 本地密钥，按设计不进 content script
    const jevOnly = "src/lib/jev.js"; // 只在 service worker / 设置页跑，内容脚本不能直连 API
    const questionsOnly = "src/lib/questions.js"; // 同上，只在后台用
    const missing = allLibs.filter(
      (f) => !declared.has(f) && f !== templateOnly && f !== mainOnly && f !== jevOnly && f !== questionsOnly
    );
    a.deepEqual(missing, [], "这些 lib 没被任何注入清单声明：" + missing.join(", "));
  });

  it("搜索结果脚本只在搜索引擎结果页（optional_host_permissions 与单一事实源一致）", () => {
    a.includes(RS.SERP_SCRIPTS.join(","), "src/content/serp.js");
    a.notIncludes(RS.SERP_SCRIPTS.join(","), "hud.js", "结果页脚本不应重复注入 hud");
    a.deepEqual(
      m.optional_host_permissions,
      RS.engines.allMatchPatterns(),
      "optional_host_permissions 必须与 engines.js 一致 —— 跑 node tools/sync-engines.mjs"
    );
    const matches = m.optional_host_permissions.join(" ");
    for (const host of ["google.com", "bing.com", "baidu.com", "duckduckgo.com", "brave.com", "sogou.com"]) {
      a.includes(matches, host, "结果页匹配规则缺少 " + host);
    }
    a.includes(matches, "/search", "结果页匹配规则应限定到搜索结果路径");
  });

  it("HUD 只经 activeTab + scripting 按需注入，不再声明全站 host", () => {
    const sw = fs.readFileSync(path.join(ROOT, m.background.service_worker), "utf8");
    const popup = fs.readFileSync(path.join(ROOT, "src/popup/popup.js"), "utf8");
    a.includes(sw, "RS.HUD_SCRIPTS", "后台快捷键入口应按需注入 HUD");
    a.includes(popup, "RS.HUD_SCRIPTS", "弹窗打开时应按需注入 HUD");
    const flat = JSON.stringify(m);
    a.notIncludes(flat, "<all_urls>");
    a.notIncludes(flat, "http://*/*");
    a.notIncludes(flat, "https://*/*");
  });

  it("权限与代码里实际调用的 chrome API 匹配", () => {
    const jsText = allFiles
      .filter((f) => f.startsWith("src/") && f.endsWith(".js"))
      .map((f) => stripLiterals(fs.readFileSync(path.join(ROOT, f), "utf8")))
      .join("\n");

    const used = new Set();
    const re = /chrome\.([a-zA-Z]+)\./g;
    let match;
    while ((match = re.exec(jsText))) used.add(match[1]);

    const permissions = new Set(m.permissions || []);
    // 这些命名空间无需在 permissions 里声明
    const freeNamespaces = new Set(["runtime", "action", "commands", "i18n", "extension", "permissions"]);

    for (const ns of used) {
      if (freeNamespaces.has(ns)) continue;
      if (ns === "storage") {
        a.ok(permissions.has("storage"), "代码用了 chrome.storage，manifest 必须申请 storage 权限");
      } else if (ns === "tabs") {
        a.ok(
          permissions.has("tabs") || permissions.has("activeTab"),
          "代码用了 chrome.tabs，需要 tabs 或 activeTab 权限"
        );
      } else {
        a.ok(permissions.has(ns), "代码用了 chrome." + ns + "，manifest 权限里没有 " + ns);
      }
    }

    for (const p of permissions) {
      a.ok(
        new RegExp("chrome\\." + p + "\\.").test(jsText) || p === "activeTab",
        "manifest 申请了 " + p + " 权限，但代码里没有用到 —— 应该去掉，少一个权限少一次审核问询"
      );
    }
    a.ok(permissions.has("scripting"), "按需注入需要 scripting 权限");
    a.ok(permissions.has("activeTab"), "按需注入需要 activeTab 权限");
    a.notOk(permissions.has("tabs"), "不应申请 tabs 权限（activeTab 已够用）");
  });

  it("host_permissions 只覆盖真实请求接口，宽 host 全部移到 optional_host_permissions", () => {
    const jev = fs.readFileSync(path.join(ROOT, "src/lib/jev.js"), "utf8");
    const apiUrl = /RS\.API_URL\s*=\s*"([^"]+)"/.exec(
      fs.readFileSync(path.join(ROOT, "src/lib/constants.js"), "utf8")
    );
    a.ok(apiUrl, "constants.js 里应定义 RS.API_URL");
    const host = new URL(apiUrl[1]).host;
    a.deepEqual(m.host_permissions, ["https://api.typesafe.ai/*"], "host_permissions 应只含 API 域名");
    a.includes(m.host_permissions.join(" "), host, "host_permissions 必须包含 " + host);
    a.includes(jev, "RS.API_URL", "jev.js 应该用常量而不是硬编码 URL");
    const optional = m.optional_host_permissions || [];
    a.gt(optional.length, 0, "结果页站点必须走 optional_host_permissions");
    for (const p of optional) {
      a.notIncludes(p, "api.typesafe.ai", "API 域名不应出现在 optional_host_permissions");
    }
  });

  it("快捷键与后台监听的名字一致", () => {
    const sw = fs.readFileSync(path.join(ROOT, m.background.service_worker), "utf8");
    for (const name of Object.keys(m.commands || {})) {
      a.includes(sw, '"' + name + '"', "后台没有处理 manifest 里声明的快捷键 " + name);
    }
    a.equal(m.commands["toggle-panel"].suggested_key.default, "Alt+Shift+R");
  });

  it("后台脚本不把 API Key 写死在源码里", () => {
    const sw = fs.readFileSync(path.join(ROOT, m.background.service_worker), "utf8");
    a.notIncludes(sw, "apikey_", "后台源码里不应出现真实 Key");
    const jev = fs.readFileSync(path.join(ROOT, "src/lib/jev.js"), "utf8");
    a.notIncludes(jev, "apikey_", "jev.js 里不应出现真实 Key");
  });

  it("密钥文件已被 .gitignore 排除", () => {
    const gi = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
    a.includes(gi, "src/lib/config.js", ".gitignore 必须排除本地密钥文件");
  });

  it("popup / options 页面的脚本顺序满足依赖，且 options 不再引用包外 config.js", () => {
    const popup = fs.readFileSync(path.join(ROOT, m.action.default_popup), "utf8");
    a.includes(popup, "../lib/namespace.js");
    a.includes(popup, "../lib/constants.js");
    a.includes(popup, "../lib/storage.js");
    a.match(popup, /namespace\.js[\s\S]*constants\.js[\s\S]*engines\.js[\s\S]*storage\.js[\s\S]*popup\.js/, "popup 脚本顺序不对");

    const opts = fs.readFileSync(path.join(ROOT, m.options_ui.page), "utf8");
    a.match(
      opts,
      /namespace\.js[\s\S]*config\.example\.js[\s\S]*constants\.js[\s\S]*engines\.js[\s\S]*storage\.js[\s\S]*heuristics\.js[\s\S]*jev\.js[\s\S]*options\.js/,
      "options 脚本顺序不对：options.js 必须最后"
    );
    a.notIncludes(opts, 'src="../lib/config.js"', "options.html 不得引用包外 config.js（打包版会 404）");
    a.notIncludes(opts, "../lib/config.js", "options.html 不得引用本地密钥文件");
  });

  it("版本号从 manifest 动态读取，不再写死 1.0.0", () => {
    a.equal(RS.version, m.version, "RS.version 应等于 manifest.version");
    const ns = fs.readFileSync(path.join(ROOT, "src/lib/namespace.js"), "utf8");
    a.notIncludes(ns, '"1.0.0"', "namespace.js 不得写死版本号");
    a.includes(ns, "getManifest", "RS.version 应从 chrome.runtime.getManifest() 读取");
  });

  it("options.html:31 隐私文案不再声称 Key 不上传，明确发送给 api.typesafe.ai", () => {
    const opts = fs.readFileSync(path.join(ROOT, m.options_ui.page), "utf8");
    a.notIncludes(opts, "不会上传到任何第三方", "矛盾文案必须删除");
    a.includes(opts, "随请求发送给 api.typesafe.ai", "必须写明 Key 随请求发送给 api.typesafe.ai");
    a.includes(opts, "默认不发送", "必须写明正文摘录默认不发送");
  });
});
