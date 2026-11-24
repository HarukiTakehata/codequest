import { useEffect, useState } from "react";
import { useEditorI18n } from "../../i18n/editorStrings";
import { setLevelChallenge, updateLevel, type ClassicDocument } from "../../classic/model";
import { readClassicChallenge, updateClassicChallenge } from "../../classic/challenge";
import { initialCodeForLanguage, templatePatchForLanguage } from "../../classic/language-templates";
import type { ClassicLang, ClassicLevelJson } from "../../../../../src/lib/classic/format";
import { classicChallengeLanguages, classicLangLabel } from "../../../../../src/lib/classic/languages";
import { ConditionList, WritesEditor } from "./ConditionEditor";
import { CheckboxField, Field, PanelSection } from "./Fields";
import { SectionHelp } from "../SectionHelp";
import { TestCaseEditor } from "./TestCaseEditor";
import { GoalEditor } from "./GoalEditor";
import { C2wChallengeEditor } from "./C2wChallengeEditor";
import { ClassicTeacherContent } from "./ClassicTeacherContent";

interface LevelPanelProps {
  doc: ClassicDocument;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChange: (next: ClassicDocument) => void;
}

const NONE = "";

export function LevelPanel({ doc, selectedId, onSelect, onChange }: LevelPanelProps) {
  const { tx } = useEditorI18n();
  const ids = doc.course.levelOrder;
  const level = selectedId ? doc.levels[selectedId] : undefined;
  const hasChallenge = Boolean(level?.challenge);
  const challenge = level?.challenge ? readClassicChallenge(doc, level.challenge.challengeId) : null;
  const languages = classicChallengeLanguages(doc.course.langs, challenge);
  const [templateLang, setTemplateLang] = useState<ClassicLang>(challenge?.lang ?? languages[0] ?? "javascript");
  const dialogueOptions = [
    { value: NONE, label: tx("cx.classic.none") },
    ...Object.keys(doc.dialogues).map((id) => ({ value: id, label: doc.dialogues[id]?.title ?? id })),
  ];
  const patch = (value: Partial<ClassicLevelJson>) => {
    if (level) onChange(updateLevel(doc, level.id, value));
  };

  useEffect(() => {
    if (!languages.includes(templateLang)) setTemplateLang(languages[0] ?? "javascript");
  }, [languages, templateLang]);

  if (!level) return <p className="classic-empty">{tx("cx.classic.levelEmpty")}</p>;

  return (
    <PanelSection title={`${tx("cx.classic.levelId")}: ${level.id}`} help={<SectionHelp anchor="classic" section={tx("cx.classic.tab.levels")} />} testId="classic-level-form">
      <Field label={tx("cx.classic.levelId")} value={level.id} testId="classic-level-id" onChange={(id) => {
        if (!id || id === level.id) return;
        const next = { ...doc.levels };
        delete next[level.id];
        next[id] = { ...level, id };
        onSelect(id);
        onChange({ ...doc, levels: next, course: { ...doc.course, levelOrder: ids.map((item) => item === level.id ? id : item) } });
      }} />
      <Field label={tx("cx.classic.levelTitle")} value={level.title} testId="classic-level-title" onChange={(title) => patch({ title })} />
      <Field label={tx("cx.classic.objective")} value={level.objective} multiline testId="classic-level-objective" onChange={(objective) => patch({ objective })} />
      <Field label={tx("cx.classic.chapter")} value={level.chapterId} testId="classic-level-chapter"
        options={doc.course.chapters.map((chapter) => ({ value: chapter.id, label: chapter.title }))}
        onChange={(chapterId) => patch({ chapterId })} />
      <Field label={tx("cx.classic.estimatedMinutes")} type="number" value={level.estimatedMinutes ?? ""}
        onChange={(text) => patch({ estimatedMinutes: text ? Number(text) : undefined })} />
      <CheckboxField label={tx("cx.classic.hasChallenge")} checked={hasChallenge} testId="classic-level-has-challenge"
        hint={tx("cx.classic.hasChallengeHint")}
        onChange={(enabled) => onChange(setLevelChallenge(doc, level.id, enabled))} />
      {hasChallenge && !challenge && <p className="notice notice-error" data-testid="classic-missing-challenges">{tx("cx.classic.missingRef", { kind: tx("cx.classic.challengeId") })}</p>}
      {challenge && <>
        <Field label={tx("cx.classic.challengeTitle")} value={challenge.title} testId="classic-challenge-title"
          onChange={(title) => onChange(updateClassicChallenge(doc, challenge.id, { title }))} />
        <Field label={tx("cx.classic.challengeDescription")} value={challenge.description} multiline testId="classic-challenge-description"
          onChange={(description) => onChange(updateClassicChallenge(doc, challenge.id, { description }))} />
        <Field label={tx("cx.classic.challengeHint")} value={challenge.hint ?? NONE} multiline testId="classic-challenge-hint"
          onChange={(hint) => onChange(updateClassicChallenge(doc, challenge.id, { hint: hint || undefined }))} />
        <Field label={tx("cx.classic.templateLanguage")} value={templateLang} testId="classic-template-language"
          options={languages.map((lang) => ({ value: lang, label: classicLangLabel(lang) }))}
          onChange={(lang) => setTemplateLang(lang as ClassicLang)} />
        <Field label={tx("cx.classic.initialCode")} value={initialCodeForLanguage(challenge, templateLang)} multiline testId="classic-challenge-template"
          onChange={(template) => onChange(updateClassicChallenge(doc, challenge.id, templatePatchForLanguage(challenge, templateLang, template)))} />
        <TestCaseEditor challenge={challenge}
          onChange={(testCases) => onChange(updateClassicChallenge(doc, challenge.id, { testCases }))} />
        <GoalEditor challenge={challenge}
          onChange={(patch) => onChange(updateClassicChallenge(doc, challenge.id, patch))} />
        {doc.course.c2wMode && <C2wChallengeEditor challenge={challenge}
          onChange={(patch) => onChange(updateClassicChallenge(doc, challenge.id, patch))} />}
      </>}
      <Field label={tx("cx.classic.introDialogueId")} value={level.dialogue.introDialogueId ?? NONE} testId="classic-level-intro"
        options={dialogueOptions}
        onChange={(introDialogueId) => patch({ dialogue: { ...level.dialogue, introDialogueId: introDialogueId || undefined } })} />
      <Field label={tx("cx.classic.outroDialogueId")} value={level.dialogue.outroDialogueId ?? NONE}
        options={dialogueOptions}
        onChange={(outroDialogueId) => patch({ dialogue: { ...level.dialogue, outroDialogueId: outroDialogueId || undefined } })} />
      <Field label={tx("cx.classic.unlockKind")} value={level.unlock.kind} testId="classic-level-unlock"
        options={[{ value: "sequential", label: tx("cx.classic.unlock.sequential") }, { value: "condition", label: tx("cx.classic.unlock.condition") }]}
        onChange={(kind) => patch({ unlock: kind === "condition" ? { kind, conditions: [{ kind: "levelPassed", levelId: ids[0] ?? "" }] } : { kind: "sequential" } })} />
      {level.unlock.kind === "condition" && <ConditionList doc={doc} value={level.unlock.conditions} testId="classic-unlock-conditions"
        onChange={(conditions) => patch({ unlock: { kind: "condition", conditions } })} />}
      <Field label={tx("cx.classic.rewardPoints")} type="number" value={level.rewards.points ?? 0}
        onChange={(text) => patch({ rewards: { ...level.rewards, points: Number(text) } })} />
      <WritesEditor doc={doc} value={level.rewards.variables ?? []}
        onChange={(variables) => patch({ rewards: { ...level.rewards, variables: variables.length ? variables : undefined } })} />
      <ClassicTeacherContent
        value={level.teacherContent ?? ""}
        onChange={(teacherContent) => patch({ teacherContent: teacherContent || undefined })}
      />
    </PanelSection>
  );
}
