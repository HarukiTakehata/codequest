import { useState } from "react";
import { useEditorI18n } from "../i18n/editorStrings";
import { slugify } from "../model/project";
import { isId, type MediaPack } from "../model/types";
import type { CourseInfo, CourseTemplate } from "../model/project";
import { SectionHelp } from "./SectionHelp";

interface WizardProps {
  packs: MediaPack[];
  onCreate: (info: CourseInfo, template: CourseTemplate, packs: MediaPack[]) => void;
  onCancel: () => void;
}

const TEMPLATES: CourseTemplate[] = ["blank", "town", "challenge"];

export function Wizard({ packs, onCreate, onCancel }: WizardProps) {
  const { tx } = useEditorI18n();
  const [step, setStep] = useState(1);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [summary, setSummary] = useState("");
  const [difficulty, setDifficulty] = useState<CourseInfo["difficulty"]>("beginner");
  const [template, setTemplate] = useState<CourseTemplate>("town");
  const [selected, setSelected] = useState<string[]>([]);
  const effectiveSlug = slugTouched ? slug : slugify(title);
  const slugValid = isId(effectiveSlug);

  function next() {
    if (step === 1) {
      if (!title.trim() || !slugValid) return;
      setStep(2);
    } else if (step === 2) setStep(3);
  }

  return (
    <div className="wizard-backdrop">
      <section className="wizard" role="dialog" aria-modal="true" aria-label={tx("cx.wizard.title")} data-testid="course-wizard">
        <div className="section-heading"><h2>{tx("cx.wizard.title")}</h2><SectionHelp anchor="editor-new" section={tx("cx.wizard.title")} /><button type="button" className="icon-button" onClick={onCancel} aria-label={tx("cx.wizard.cancel")}>×</button></div>
        <ol className="wizard-steps">
          {[tx("cx.wizard.step1"), tx("cx.wizard.step2"), tx("cx.wizard.step3")].map((label, index) => <li key={label} className={step === index + 1 ? "is-active" : ""}>{label}</li>)}
        </ol>
        {step === 1 && <div className="wizard-body">
          <label htmlFor="wizard-title">{tx("cx.wizard.titleField")}</label>
          <input id="wizard-title" className="field" value={title} onChange={(input) => setTitle(input.target.value)} autoFocus maxLength={80} />
          <label htmlFor="wizard-summary">{tx("cx.wizard.summary")}</label>
          <textarea id="wizard-summary" className="field" value={summary} onChange={(input) => setSummary(input.target.value)} rows={3} maxLength={400} />
          <label htmlFor="wizard-slug">{tx("cx.wizard.slug")}</label>
          <input id="wizard-slug" className={`field ${!slugValid ? "is-invalid" : ""}`} value={effectiveSlug} onChange={(input) => { setSlugTouched(true); setSlug(input.target.value); }} maxLength={64} />
          <p className={slugValid ? "hint" : "field-error"}>{slugValid ? tx("cx.wizard.slugHint") : tx("cx.wizard.slugInvalid")}</p>
          <label htmlFor="wizard-difficulty">{tx("cx.wizard.difficulty")}</label>
          <select id="wizard-difficulty" className="field" value={difficulty} onChange={(input) => setDifficulty(input.target.value as CourseInfo["difficulty"])}>
            <option value="beginner">beginner</option><option value="intermediate">intermediate</option><option value="advanced">advanced</option>
          </select>
        </div>}
        {step === 2 && <div className="wizard-body template-grid">
          {TEMPLATES.map((item) => (
            <button type="button" key={item} className={`template-card ${template === item ? "is-active" : ""}`} onClick={() => setTemplate(item)} aria-pressed={template === item} data-testid={`template-${item}`}>
              <strong>{tx(`cx.wizard.template.${item}` as "cx.wizard.template.blank")}</strong>
              <span>{tx(`cx.wizard.template.${item}Detail` as "cx.wizard.template.blankDetail")}</span>
            </button>
          ))}
        </div>}
        {step === 3 && <div className="wizard-body">
          <p className="hint">{tx("cx.wizard.packsHint")}</p>
          <div className="wizard-packs">
            {packs.map((pack) => (
              <label key={pack.id} className="pack-choice">
                <input type="checkbox" checked={selected.includes(pack.id)} onChange={(input) => setSelected(input.target.checked ? [...selected, pack.id] : selected.filter((id) => id !== pack.id))} />
                <span>{pack.name}</span><small>{pack.license}</small>
              </label>
            ))}
            {packs.length === 0 && <p className="empty-state">{tx("cx.asset.indexMissing")}</p>}
          </div>
        </div>}
        <div className="wizard-actions">
          {step > 1 && <button type="button" className="button button-outline" onClick={() => setStep(step - 1)}>{tx("cx.wizard.back")}</button>}
          {step < 3 ? <button type="button" className="button button-primary" onClick={next} disabled={step === 1 && (!title.trim() || !slugValid)}>{tx("cx.wizard.next")}</button>
            : <button type="button" className="button button-primary" data-testid="wizard-create" onClick={() => onCreate({ title, summary, slug: effectiveSlug, langs: ["zh-CN", "en"], difficulty }, template, packs.filter((pack) => selected.includes(pack.id)))}>{tx("cx.wizard.create")}</button>}
        </div>
      </section>
    </div>
  );
}
