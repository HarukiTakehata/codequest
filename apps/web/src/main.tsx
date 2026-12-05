import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "animate.css";
import App from "./App";
import { I18nProvider } from "./i18n/I18nProvider";
import { ThemeProvider } from "./theme/ThemeProvider";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nProvider>
      <ThemeProvider><App /></ThemeProvider>
    </I18nProvider>
  </StrictMode>,
);

// 运行时资产（clang/java）Service Worker 预缓存；课程包不经 SW，仍由鉴权 API 下发。
// 预取延后到首屏渲染完成之后，避免与 JS/CSS/字体抢弱网带宽。
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
  void navigator.serviceWorker.ready.then((registration) => {
    const ask = () => registration.active?.postMessage({ type: "prefetch-core" });
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(ask, { timeout: 5000 });
    } else {
      window.setTimeout(ask, 3000);
    }
  }).catch(() => undefined);
}
