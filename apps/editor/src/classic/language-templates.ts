import type { ClassicChallengeJson, ClassicLang } from "../../../../src/lib/classic/format";
import { defaultClassicTemplate, initialClassicCode } from "../../../../src/lib/classic/languages";

export function defaultTemplateForLanguage(lang: ClassicLang): string {
  return defaultClassicTemplate(lang);
}

export function initialCodeForLanguage(challenge: ClassicChallengeJson, lang: ClassicLang): string {
  return initialClassicCode(challenge, lang);
}

export function templatePatchForLanguage(
  challenge: ClassicChallengeJson,
  lang: ClassicLang,
  code: string,
): Partial<ClassicChallengeJson> {
  const templates = { ...challenge.templates, [lang]: code };
  return lang === challenge.lang ? { template: code, templates } : { templates };
}
