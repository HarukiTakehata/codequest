import type { ClassicLang } from "./format.ts";

/** Stable display order shared by the editor and the learner workbench. */
export const CLASSIC_LANG_ORDER: readonly ClassicLang[] = [
  "javascript", "python", "cpp", "shell", "java",
];

export const CLASSIC_LANG_LABELS: Record<ClassicLang, string> = {
  javascript: "JavaScript", python: "Python", cpp: "C/C++", java: "Java", shell: "Shell",
};

const DEFAULT_TEMPLATES: Record<ClassicLang, string> = {
  javascript: "// TODO: 编写代码\n",
  python: "# TODO: 编写代码\n",
  cpp: "#include <iostream>\n\nint main() {\n    // TODO: 编写代码\n    return 0;\n}\n",
  java: "public class Main {\n    public static void main(String[] args) {\n        // TODO: 编写代码\n    }\n}\n",
  shell: "#!/bin/sh\n# TODO: 编写脚本\n",
};

export interface ClassicChallengeLanguageSource {
  lang: string;
  template: string;
  templates?: Partial<Record<ClassicLang, string>> | Partial<Record<string, string>>;
}

export function classicLangLabel(lang: string): string {
  return CLASSIC_LANG_LABELS[lang as ClassicLang] ?? lang;
}

export function defaultClassicTemplate(lang: ClassicLang): string {
  return DEFAULT_TEMPLATES[lang];
}

/** Initial code for one language: authored template first, never another language's code. */
export function initialClassicCode(challenge: ClassicChallengeLanguageSource, lang: ClassicLang): string {
  const authored = challenge.templates?.[lang];
  if (authored !== undefined) return authored;
  if (challenge.lang === lang) return challenge.template;
  return defaultClassicTemplate(lang);
}

/**
 * Languages offered by the learner switch: every course language, plus any
 * explicit challenge language/template that is still present in older packs.
 */
export function classicChallengeLanguages(
  courseLangs: readonly string[],
  challenge: ClassicChallengeLanguageSource | null | undefined,
): ClassicLang[] {
  const seen = new Set<ClassicLang>();
  const result: ClassicLang[] = [];
  const add = (value: string | undefined) => {
    if (!value || !isClassicLang(value) || seen.has(value)) return;
    seen.add(value);
    result.push(value);
  };
  for (const lang of courseLangs) add(lang);
  add(challenge?.lang);
  for (const lang of Object.keys(challenge?.templates ?? {})) add(lang);
  return result;
}

function isClassicLang(value: string): value is ClassicLang {
  return (CLASSIC_LANG_ORDER as readonly string[]).includes(value);
}
