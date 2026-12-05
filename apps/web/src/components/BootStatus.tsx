import { useEffect, useMemo, useState } from "react";
import { pickLoadingTip, type TipLocale } from "../loading-tips";
import { useI18n } from "../i18n/I18nProvider";

/** 秒级阈值：低于这一时长直接结束，不显示 tip，避免一闪而过。 */
const TIP_AFTER_MS = 1000;
const SLOW_HINT_AFTER_MS = 6000;

/**
 * 统一的首屏/等待态：转圈 + 当前动作 + 延迟出现的 tip + 弱网提示。
 *
 * 设计目标是「不让等待看起来卡住」：1 秒内结束则只有转圈；
 * 超过 1 秒给出一条随机 tip 让人有内容可看；超过 6 秒补一句弱网说明，
 * 让用户知道是网络慢而不是应用死了。
 */
export function BootStatus({ label, showTips = true, inline = false }: { label: string; showTips?: boolean; inline?: boolean }) {
  const { locale, t } = useI18n();
  const tipLocale: TipLocale = locale === "en" ? "en" : "zh";
  const tip = useMemo(
    () => (showTips ? pickLoadingTip({ locale: tipLocale }) : null),
    [showTips, tipLocale],
  );
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const id = setInterval(() => setElapsed(Date.now() - started), 500);
    return () => clearInterval(id);
  }, []);

  return (
    <div className={`loading-screen${inline ? " is-inline" : ""}`} role="status" aria-live="polite">
      <span className="loading-orbit" aria-hidden="true" />
      <p>{label}</p>
      {tip && elapsed >= TIP_AFTER_MS && <p className="loading-tip">{tip.text}</p>}
      {elapsed >= SLOW_HINT_AFTER_MS && <p className="loading-note">{t("boot.slowHint")}</p>}
    </div>
  );
}
