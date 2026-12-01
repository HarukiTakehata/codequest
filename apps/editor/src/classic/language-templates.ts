import type { ClassicChallengeJson, ClassicLang } from "../../../../src/lib/classic/format";

const DEFAULT_TEMPLATES: Record<ClassicLang, string> = {
  javascript: "// TODO: 编写代码\n",
  python: "# TODO: 编写代码\n",
  cpp: "#include <iostream>\n\nint main() {\n    // TODO: 编写代码\n    return 0;\n}\n",
  shell: "#!/bin/sh\n# TODO: 编写脚本\n",
  java: "public class Main {\n    public static void main(String[] args) {\n        // TODO: 编写代码\n    }\n}\n",
};

export function defaultTemplateForLanguage(lang: ClassicLang): string {
  return DEFAULT_TEMPLATES[lang];
}

export function initialCodeForLanguage(challenge: ClassicChallengeJson, lang: ClassicLang): string {
  return challenge.templates?.[lang]
    ?? (challenge.lang === lang ? challenge.template : DEFAULT_TEMPLATES[lang]);
}

export function templatePatchForLanguage(
  challenge: ClassicChallengeJson,
  lang: ClassicLang,
  code: string,
): Partial<ClassicChallengeJson> {
  const templates = { ...challenge.templates, [lang]: code };
  return lang === challenge.lang ? { template: code, templates } : { templates };
}
