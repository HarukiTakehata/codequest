import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "animate.css";
import { I18nProvider } from "@codequest/i18n";
import App from "./App";
import { ThemeProvider } from "./theme/ThemeProvider";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <I18nProvider defaultLocale="zh"><App /></I18nProvider>
    </ThemeProvider>
  </StrictMode>,
);
