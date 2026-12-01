import type { ClassicCaseVerdict, ClassicTestCaseView } from "../api";
import { useI18n } from "../i18n/I18nProvider";
import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";

interface Props {
  testCases: ClassicTestCaseView[];
  results?: ClassicCaseVerdict[];
}

function Status({ result }: { result?: ClassicCaseVerdict }) {
  const { t } = useI18n();
  if (!result) return <span className="classic-case-status is-pending"><CircleDashed size={14} aria-hidden="true" />{t("classic.casePending")}</span>;
  return result.passed
    ? <span className="classic-case-status is-passed"><CheckCircle2 size={14} aria-hidden="true" />{t("classic.casePassed")}</span>
    : <span className="classic-case-status is-failed"><XCircle size={14} aria-hidden="true" />{t("classic.caseFailed")}</span>;
}

export function ClassicTestCaseCards({ testCases, results }: Props) {
  const { t } = useI18n();
  const byId = new Map((results ?? []).map((result) => [result.caseId, result]));
  const hidden = testCases.filter((test) => test.visibility === "hidden");
  const hiddenResults = hidden.map((test) => byId.get(test.id)).filter((result) => result !== undefined);
  const hiddenPassed = hiddenResults.filter((result) => result.passed).length;
  const hiddenRate = hiddenResults.length ? Math.round((hiddenPassed / hiddenResults.length) * 100) : null;
  return (
    <section className="classic-testcases" data-testid="classic-testcases">
      <div className="classic-testcases-heading">
        <h4>{t("classic.testCases")}</h4>
        <span className="count-badge">{testCases.length}</span>
      </div>
      <div className="classic-testcase-list">
        {testCases.filter((test) => test.visibility !== "hidden").map((test) => {
          const result = byId.get(test.id);
          return (
            <article key={test.id} className={`classic-testcase-card is-${test.visibility}`} data-testid={`classic-testcase-${test.id}`}>
              <div className="classic-testcase-card-head">
                <strong>{test.name ?? test.id}</strong>
                <Status result={result} />
              </div>
              {test.visibility === "public" ? (
                <>
                  <div className="classic-testcase-io">
                    <label><span>stdin</span><code>{test.stdin || "∅"}</code></label>
                    <label><span>{t("classic.expected")}</span><code>{test.expected ?? ""}</code></label>
                  </div>
                  {test.mode && <span className="classic-testcase-mode">{test.mode}</span>}
                  {result?.diff && result.diff.length > 0 && (
                    <ul className="classic-testcase-diff">
                      {result.diff.slice(0, 4).map((line) => <li key={line.line}>{t("classic.caseDiffLine", { line: line.line, expected: line.expected, actual: line.actual })}</li>)}
                    </ul>
                  )}
                </>
              ) : (
                <p className="classic-testcase-hidden-hint">{t("classic.caseContentHidden")}</p>
              )}
            </article>
          );
        })}
        {hidden.length > 0 && (
          <article className="classic-testcase-card is-hidden" data-testid="classic-hidden-rate">
            <div className="classic-testcase-card-head">
              <strong>{t("classic.privateCases")}</strong>
            </div>
            <p className="classic-hidden-rate">
              {hiddenRate === null ? t("classic.casePending") : t("classic.privatePassRate", { rate: hiddenRate })}
            </p>
          </article>
        )}
      </div>
    </section>
  );
}
