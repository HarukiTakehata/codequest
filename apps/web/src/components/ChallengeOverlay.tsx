import type { ScriptJudgeCase, ScriptRunSpec } from "@codequest/rpgjs-script";
import { useI18n } from "../i18n/I18nProvider";
import type { Challenge, JudgeConfig, ScriptJudgeConfig } from "../types";
import { ScriptWorkbench } from "./ScriptWorkbench";
import { TerminalWorkbench } from "./TerminalWorkbench";
import { Workbench } from "./Workbench";

interface Props {
  challenge: Challenge;
  judge?: JudgeConfig | ScriptJudgeConfig;
  onFinish: (passed: boolean) => void;
}

/**
 * Mounts the existing learner workbench for an RPGJS challenge block. The map
 * player stays behind the overlay; student code still runs only in Worker/WASM.
 */
export function ChallengeOverlay({ challenge, judge, onFinish }: Props) {
  const { t } = useI18n();
  if (challenge.mode === "term" && challenge.termMode === "explore") {
    return <TerminalWorkbench challenge={challenge} onClose={() => onFinish(false)} />;
  }
  if (judge?.kind === "script") {
    const test = judge.cases[0] as ScriptJudgeCase;
    const run: ScriptRunSpec = {
      ...(test.call ? { call: test.call } : {}),
      ...(test.fire ? { fire: test.fire } : {}),
      ...(test.emit ? { emit: test.emit } : {}),
    };
    return (
      <ScriptWorkbench
        challenge={challenge}
        run={run}
        tests={judge.cases as ScriptJudgeCase[]}
        judgeOptions={{
          init: judge.init,
          catalog: judge.catalog,
          requiredExports: judge.requiredExports,
          limits: judge.limits,
          signals: judge.signals,
        }}
        onPass={() => onFinish(true)}
        onClose={() => onFinish(false)}
      />
    );
  }
  if (judge) {
    return (
      <Workbench
        challenge={challenge}
        judgeConfig={judge}
        onPass={() => onFinish(true)}
        onClose={() => onFinish(false)}
      />
    );
  }
  return (
    <div className="rpgjs-challenge-missing" role="alert">
      <h2>{challenge.title}</h2>
      <p>{t("rpgjsPlayer.challengeMissingJudge")}</p>
      <button type="button" className="button button-primary" onClick={() => onFinish(false)}>{t("rpgjsPlayer.continue")}</button>
    </div>
  );
}
