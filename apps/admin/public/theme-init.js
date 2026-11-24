// 首帧前确定主题：外部脚本而非内联，以符合 script-src 'self' 的 CSP。
(function () {
  var mode = "light";
  try {
    var saved = localStorage.getItem("codequest-theme");
    mode = saved === "light" || saved === "dark"
      ? saved
      : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch (_) {}
  var root = document.documentElement;
  root.dataset.theme = mode;
  root.style.colorScheme = mode;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", mode === "dark" ? "#0f1220" : "#f6f7fb");
})();
