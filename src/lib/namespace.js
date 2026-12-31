/**
 * Read or Skip —— 共享命名空间。
 * 必须最先加载：所有其他脚本都挂在 globalThis.RS 上。
 * 兼容三种上下文：MV3 service worker（importScripts）、内容脚本、扩展页面。
 */
(function () {
  const RS = (globalThis.RS = globalThis.RS || {});
  if (RS.__ready) return;
  RS.__ready = true;
  // 版本号唯一来源是 manifest.json；手工写死的版本号一定会与发布版本漂移。
  let version = "";
  try {
    if (typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.getManifest === "function") {
      const manifest = chrome.runtime.getManifest();
      if (manifest && manifest.version) version = String(manifest.version);
    }
  } catch (e) {
    /* chrome.runtime 不可用时退回占位值，不影响其它模块加载 */
  }
  RS.version = version || "0.0.0";
})();
