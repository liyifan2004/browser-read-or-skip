/**
 * 商店发布包的结构约束（IMP-10）。
 *
 * 这组用例守的是「不能出错」的那部分：
 *   - 本地真实 API Key 绝不能进包；
 *   - manifest 引用的文件必须都在包里（少一个，扩展装上就是坏的）；
 *   - 开发目录与源图大文件不能进包（商店审核会挑刺，包也更大）。
 *
 * 只断言包的内容，不关心压缩算法——那是 pack.mjs 自己的实现细节。
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "../harness/registry.mjs";
import * as a from "../harness/assert.mjs";
import { ROOT, readManifest } from "../harness/env.mjs";

const ZIP = path.join(ROOT, "read-or-skip.zip");

/** 读 zip 里的中央目录（只取文件名，不解压内容） */
function listZipEntries() {
  const buf = fs.readFileSync(ZIP);
  // End of Central Directory 记录在文件尾部，签名 0x06054b50
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip 里找不到 EOCD 记录，不是合法 zip");
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error("中央目录项签名不对");
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    names.push(buf.toString("utf8", off + 46, off + 46 + nameLen));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

describe("商店发布包（tools/pack.mjs）", () => {
  function makeTempRoot() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rs-pack-test-"));
    for (const f of ["manifest.json", "README.md", "LICENSE"]) {
      const src = path.join(ROOT, f);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, f));
    }
    fs.cpSync(path.join(ROOT, "src"), path.join(dir, "src"), {
      recursive: true,
      filter: (src) => !src.endsWith(path.sep + "config.js")
    });
    fs.cpSync(path.join(ROOT, "icons"), path.join(dir, "icons"), { recursive: true });
    return dir;
  }

  it("打包自检通过", () => {
    // pack.mjs --check 自检不通过时会以非 0 退出码结束
    const out = execFileSync(process.execPath, [path.join(ROOT, "tools", "pack.mjs"), "--check"], {
      cwd: ROOT,
      encoding: "utf8"
    });
    a.ok(out.includes("自检通过"), "自检应报告通过，实际输出：\n" + out);
    a.includes(out, "内容扫描通过", "自检应包含内容密钥扫描");
  });

  it("内容扫描：假 Key / 私钥会被拦住，且不写出 zip、不回显完整密钥", () => {
    const dir = makeTempRoot();
    try {
      const fakeKey = "apikey_FAKEKEY1234567890ABCD";
      fs.appendFileSync(
        path.join(dir, "src/lib/constants.js"),
        `\n// test fixture secret\nconst __fake = "${fakeKey}";\n`
      );
      fs.appendFileSync(
        path.join(dir, "src/lib/jev.js"),
        "\n// test fixture key\nconst __pem = `-----BEGIN PRIVATE KEY-----`;\n"
      );
      const res = spawnSync(process.execPath, [path.join(ROOT, "tools", "pack.mjs"), "--root", dir], {
        cwd: ROOT,
        encoding: "utf8"
      });
      const output = (res.stdout || "") + (res.stderr || "");
      a.notEqual(res.status, 0, "命中密钥模式时打包必须失败");
      a.includes(output, "内容扫描命中 TypeSafe API Key", output);
      a.includes(output, "src/lib/constants.js");
      a.includes(output, "内容扫描命中 PEM private key", output);
      a.includes(output, "src/lib/jev.js");
      a.notIncludes(output, fakeKey, "日志不得回显完整假 Key");
      a.equal(fs.existsSync(path.join(dir, "read-or-skip.zip")), false, "失败时不得写出 zip");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("内容扫描：仓库等价副本（含 apikey_xxxxxxxx_xxxxxxxx 占位符）应通过", () => {
    const dir = makeTempRoot();
    try {
      const res = spawnSync(process.execPath, [path.join(ROOT, "tools", "pack.mjs"), "--root", dir, "--check"], {
        cwd: ROOT,
        encoding: "utf8"
      });
      const output = (res.stdout || "") + (res.stderr || "");
      a.equal(res.status, 0, output);
      a.includes(output, "内容扫描通过");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("zip 是合法归档且不含本地密钥文件", () => {
    execFileSync(process.execPath, [path.join(ROOT, "tools", "pack.mjs")], { cwd: ROOT });
    a.ok(fs.existsSync(ZIP), "应生成 read-or-skip.zip");

    const names = listZipEntries();
    a.notOk(
      names.includes("src/lib/config.js"),
      "src/lib/config.js 含真实 API Key，绝不能进包"
    );
    // config.example.js 必须进包：SW 在 config.js 缺失时回退到它
    a.ok(
      names.includes("src/lib/config.example.js"),
      "config.example.js 必须进包，缺了 SW 的 importScripts 会抛错"
    );
  });

  it("manifest 引用的文件都在包里", () => {
    const manifest = readManifest();
    const names = listZipEntries();
    const referenced = new Set();
    const collect = (v) => {
      if (typeof v === "string") {
        if (/\.(js|html|css|png)$/.test(v) && !v.startsWith("http")) referenced.add(v);
      } else if (Array.isArray(v)) {
        v.forEach(collect);
      } else if (v && typeof v === "object") {
        Object.values(v).forEach(collect);
      }
    };
    collect(manifest);
    a.gt(referenced.size, 0, "manifest 应至少引用一些文件");
    for (const ref of referenced) {
      a.ok(names.includes(ref), `manifest 引用的 ${ref} 应在包里`);
    }
  });

  it("包里没有开发目录与源图大文件", () => {
    const names = listZipEntries();
    for (const n of names) {
      a.notOk(/^(tests|tools|docs|assets)\//.test(n), `开发目录不该进包：${n}`);
      a.notOk(
        /^(design-review|gh-push|github-push-from-agent)/.test(n),
        `开发文件不该进包：${n}`
      );
      a.notOk(/\.(jpeg|jpg)$/i.test(n), `商店包不需要 jpg 源图：${n}`);
      a.notOk(/icon@2x\.png$/.test(n), `商店包不需要 @2x 源图标：${n}`);
    }
  });

  it("包里不含大体积源图（扩展本体应足够小）", () => {
    const buf = fs.readFileSync(ZIP);
    // 24 个运行文件、含 4 个小图标，体积应远小于 1MB
    a.ok(buf.length < 1024 * 1024, `商店包应小于 1MB，实际 ${buf.length} 字节`);
  });
});
