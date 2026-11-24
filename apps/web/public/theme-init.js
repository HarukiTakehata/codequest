// 首帧前确定主题：外部经典脚本而非内联，符合学习端 script-src 'self' 的 CSP。
(function () {
  var mode = "light";
  try {
    var saved = localStorage.getItem("ui-theme");
    mode = saved === "light" || saved === "dark"
      ? saved
      : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch (_) {}
  var root = document.documentElement;
  root.classList.toggle("dark", mode === "dark");
  root.dataset.theme = mode;
  root.style.colorScheme = mode;
})();
