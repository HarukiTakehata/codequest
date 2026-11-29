import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ToastProvider } from "./components/Toast";
import { I18nProvider } from "@codequest/i18n";
import { ThemeProvider } from "./theme/ThemeProvider";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nProvider defaultLocale="zh"><ThemeProvider><ToastProvider><App /></ToastProvider></ThemeProvider></I18nProvider>
  </StrictMode>,
);
