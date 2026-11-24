import { useState } from "react";
import { useEditorI18n } from "../../i18n/editorStrings";
import {
  addChapter, addSpeaker, parsePrimitive, removeChapter, removeSpeaker, setC2wMode, setCourseLanguages, setVariables,
  updateChapter, updateCourse, updateSpeaker, CLASSIC_LANGS, type ClassicDocument,
} from "../../classic/model";
import { SectionHelp } from "../SectionHelp";
import { CheckboxField, Field, PanelSection } from "./Fields";

interface CoursePanelProps {
  doc: ClassicDocument;
  onChange: (next: ClassicDocument) => void;
}

export function CoursePanel({ doc, onChange }: CoursePanelProps) {
  const { tx } = useEditorI18n();
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("false");
  const course = doc.course;
  const set = (patch: Parameters<typeof updateCourse>[1]) => onChange(updateCourse(doc, patch));
  const entries = Object.entries(course.variables);

  return (
    <>
      <PanelSection title={tx("cx.classic.tab.course")} help={<SectionHelp anchor="classic" section={tx("cx.classic.tab.course")} />} testId="classic-course-info">
        <Field label={tx("cx.classic.field.id")} value={course.id} testId="classic-course-id" onChange={(id) => set({ id })} />
        <Field label={tx("cx.classic.field.slug")} value={course.slug} testId="classic-course-slug" onChange={(slug) => set({ slug })} />
        <Field label={tx("cx.classic.field.title")} value={course.title} testId="classic-course-title" onChange={(title) => set({ title })} />
        <Field label={tx("cx.classic.field.summary")} value={course.summary} multiline testId="classic-course-summary" onChange={(summary) => set({ summary })} />
        <Field label={tx("cx.classic.field.version")} value={course.version} testId="classic-course-version" onChange={(version) => set({ version })} />
        <Field label={tx("cx.classic.field.difficulty")} value={course.difficulty} testId="classic-course-difficulty"
          options={["beginner", "intermediate", "advanced"].map((value) => ({ value, label: value }))}
          onChange={(difficulty) => set({ difficulty: difficulty as "beginner" })} />
        <CheckboxField label={tx("cx.classic.c2wMode")} checked={course.c2wMode}
          hint={tx("cx.classic.c2wModeHint")} testId="classic-c2w-mode"
          onChange={(c2wMode) => onChange(setC2wMode(doc, c2wMode))} />
        <fieldset className="classic-lang-set">
          <legend>{tx("cx.classic.field.langs")}</legend>
          {CLASSIC_LANGS.map((lang) => <label key={lang}>
            <input type="checkbox" data-testid={`classic-lang-${lang}`} checked={course.langs.includes(lang)} onChange={(event) => onChange(setCourseLanguages(doc,
              event.target.checked ? [...course.langs, lang] : course.langs.filter((item) => item !== lang),
            ))} /> {lang}
          </label>)}
        </fieldset>
      </PanelSection>

      <PanelSection title={tx("cx.classic.speakers")} help={<SectionHelp anchor="classic" section={tx("cx.classic.speakers")} />} testId="classic-speakers">
        {course.speakers.map((speaker) => <div key={speaker.id} className="classic-list-row">
          <Field label={tx("cx.classic.speakerId")} value={speaker.id} testId={`classic-speaker-id-${speaker.id}`} onChange={(id) => onChange(updateSpeaker(doc, speaker.id, { id }))} />
          <Field label={tx("cx.classic.speakerName")} value={speaker.name} onChange={(name) => onChange(updateSpeaker(doc, speaker.id, { name }))} />
          <Field label={tx("cx.classic.speakerSubtitle")} value={speaker.subtitle ?? ""} testId={`classic-speaker-subtitle-${speaker.id}`} onChange={(subtitle) => onChange(updateSpeaker(doc, speaker.id, { subtitle }))} />
          <Field label={tx("cx.classic.speakerPortrait")} value={speaker.portraitMediaId ?? ""} testId={`classic-speaker-portrait-${speaker.id}`} onChange={(portraitMediaId) => onChange(updateSpeaker(doc, speaker.id, { portraitMediaId }))} />
          <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeSpeaker")}
            onClick={() => onChange(removeSpeaker(doc, speaker.id))}>×</button>
        </div>)}
        <button type="button" className="button button-outline button-small" data-testid="classic-add-speaker" onClick={() => onChange(addSpeaker(doc))}>{tx("cx.classic.addSpeaker")}</button>
      </PanelSection>

      <PanelSection title={tx("cx.classic.chapters")} help={<SectionHelp anchor="classic" section={tx("cx.classic.chapters")} />}>
        {course.chapters.map((chapter) => <div key={chapter.id} className="classic-list-row">
          <Field label="id" value={chapter.id} onChange={(id) => onChange(updateChapter(doc, chapter.id, { id }))} />
          <Field label={tx("cx.classic.chapterTitle")} value={chapter.title} onChange={(title) => onChange(updateChapter(doc, chapter.id, { title }))} />
          <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeChapter")}
            onClick={() => onChange(removeChapter(doc, chapter.id))}>×</button>
        </div>)}
        <button type="button" className="button button-outline button-small" data-testid="classic-add-chapter" onClick={() => onChange(addChapter(doc))}>{tx("cx.classic.addChapter")}</button>
      </PanelSection>

      <PanelSection title={tx("cx.classic.variables")} help={<SectionHelp anchor="classic" section={tx("cx.classic.variables")} />}>
        {entries.map(([key, value]) => <div key={key} className="classic-list-row">
          <code>{key}</code>
          <Field label={tx("cx.classic.variableValue")} value={JSON.stringify(value)} testId={`classic-var-${key}`}
            onChange={(text) => onChange(setVariables(doc, { ...course.variables, [key]: parsePrimitive(text) }))} />
          <button type="button" className="button button-ghost button-small" aria-label={tx("cx.classic.removeVariable")} onClick={() => {
            const next = { ...course.variables };
            delete next[key];
            onChange(setVariables(doc, next));
          }}>×</button>
        </div>)}
        <div className="classic-list-row">
          <input className="field" aria-label={tx("cx.classic.variableKey")} placeholder={tx("cx.classic.variableKey")} value={newKey} onChange={(event) => setNewKey(event.target.value)} data-testid="classic-new-var-key" />
          <input className="field" aria-label={tx("cx.classic.variableValue")} value={newValue} onChange={(event) => setNewValue(event.target.value)} data-testid="classic-new-var-value" />
          <button type="button" className="button button-outline button-small" data-testid="classic-add-variable" onClick={() => {
            if (!newKey) return;
            onChange(setVariables(doc, { ...course.variables, [newKey]: parsePrimitive(newValue) }));
            setNewKey("");
          }}>{tx("cx.classic.addVariable")}</button>
        </div>
      </PanelSection>
    </>
  );
}
