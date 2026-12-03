/** Shell-ish argv helpers for the classic c2w command field. */
export function formatArgv(argv: string[]): string {
  return argv.map((arg) => /^[A-Za-z0-9_./:=+-]+$/.test(arg)
    ? arg
    : `'${arg.replace(/'/g, `'"'"'`)}'`).join(" ");
}

export function parseArgv(text: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (const character of text) {
    if (escaped) {
      current += character;
      escaped = false;
      continue;
    }
    if (character === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (character === quote) quote = null;
      else current += character;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (/\s/.test(character)) {
      if (current) { args.push(current); current = ""; }
      continue;
    }
    current += character;
  }
  if (escaped) current += "\\";
  if (current) args.push(current);
  return args;
}
