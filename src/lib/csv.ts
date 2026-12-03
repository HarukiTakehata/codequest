import { HttpError } from "./http-error";
import { normalizeEmail, normalizeUsername } from "./identity";
import { classNameError, normalizeClassName, normalizeDisplayName } from "./user";

export interface RosterRow {
  username: string;
  email: string | null;
  display_name: string;
  class_name: string | null;
  password?: string;
  /** 原始 CSV 中的起始物理行号，用于把校验错误定位回上传文件。 */
  line: number;
}

interface CsvRecord {
  cells: string[];
  line: number;
}

const MAX_ROWS = 500;

function invalid(line: number, message: string): never {
  throw new HttpError(400, "INVALID_CSV", `CSV 第 ${line} 行: ${message}`);
}

/** RFC 4180 风格解析：支持 BOM、转义引号、引号内逗号与多行字段。 */
function parseRecords(text: string): CsvRecord[] {
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let field = "";
  let state: "start" | "unquoted" | "quoted" | "after-quote" | "after-quote-space" = "start";
  let line = 1;
  let recordLine = 1;
  let touched = false;

  const finishField = () => {
    cells.push(field);
    field = "";
    state = "start";
  };
  const finishRecord = () => {
    finishField();
    // 忽略空物理行；带引号的空字段仍是记录，必须参与列数/账号校验。
    if (touched || cells.some((cell) => cell.trim() !== "")) records.push({ cells, line: recordLine });
    cells = [];
    touched = false;
  };

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (state === "quoted") {
      if (ch === '"') state = "after-quote";
      else if (ch === "\r" || ch === "\n") {
        field += "\n";
        if (ch === "\r" && source[i + 1] === "\n") i++;
        line++;
      } else field += ch;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      finishRecord();
      line++;
      recordLine = line;
      continue;
    }

    if (state === "after-quote" || state === "after-quote-space") {
      if (ch === '"') {
        if (state === "after-quote-space") invalid(line, "闭引号后的空白不能分隔转义引号");
        field += '"';
        state = "quoted";
      } else if (ch === ",") finishField();
      else if (ch === " " || ch === "\t") {
        // 允许闭引号后的空白，输出时仍按 trim 处理。
        state = "after-quote-space";
      } else invalid(line, "闭引号后只能出现逗号或换行");
      continue;
    }

    if (ch === ",") {
      finishField();
      touched = true;
    } else if (ch === '"') {
      if (state !== "start") invalid(line, "未加引号的字段中不能出现双引号");
      state = "quoted";
      touched = true;
    } else {
      field += ch;
      state = "unquoted";
      if (ch !== " " && ch !== "\t") touched = true;
    }
  }

  if (state === "quoted") invalid(line, "引号字段未闭合");
  if (state !== "start" || field !== "" || cells.length > 0 || touched) finishRecord();
  return records;
}

function isHeader(cells: string[]): boolean {
  return cells[0]?.trim().toLowerCase() === "username";
}

interface RosterLayout {
  password: number | null;
  className: number | null;
}

/**
 * CSV 名单：username,email,display_name[,password][,class_name]；首行可为表头，最多 500 行。
 * 第四列缺省视为密码，第五列视为班级；表头也接受无密码列的 username,email,display_name,class_name。
 */
export function parseRoster(text: string): RosterRow[] {
  const records = parseRecords(text);
  let emptyLine = 1;
  let layout: RosterLayout = { password: 3, className: 4 };
  // 表头为三列时仍兼容历史四列（第四列密码）；但五列必须显式声明表头。
  let maxCells = 5;
  if (records.length && isHeader(records[0]!.cells)) {
    const headerRecord = records[0]!;
    emptyLine = headerRecord.line;
    const header = headerRecord.cells.map((cell) => cell.trim().toLowerCase());
    if (header.length < 3 || header.length > 5 || header[0] !== "username" ||
      header[1] !== "email" || header[2] !== "display_name") {
      invalid(headerRecord.line, "表头必须为 username,email,display_name[,password][,class_name]");
    }
    maxCells = Math.max(4, header.length);
    if (header.length === 3) layout = { password: null, className: null };
    else if (header[3] === "class_name" || header[3] === "class") {
      if (header.length !== 4) invalid(headerRecord.line, "class_name 只能作为表头的第四列");
      layout = { password: null, className: 3 };
    } else {
      if (header[3] !== "password") invalid(headerRecord.line, "表头第四列必须为 password 或 class_name");
      if (header.length === 4) layout = { password: 3, className: null };
      else if (header[4] === "class_name" || header[4] === "class") layout = { password: 3, className: 4 };
      else invalid(headerRecord.line, "表头第五列必须为 class_name");
    }
    records.shift();
  }

  const rows: RosterRow[] = [];
  for (const record of records) {
    if (rows.length >= MAX_ROWS) invalid(record.line, "单次最多 500 个账号");
    if (record.cells.length < 3 || record.cells.length > maxCells) {
      invalid(record.line, "每行必须包含 username,email,display_name[,password][,class_name] 三至五列");
    }
    let username: string;
    let email: string | null;
    try {
      username = normalizeUsername(record.cells[0] ?? "");
      email = normalizeEmail(record.cells[1] ?? "");
    } catch (error) {
      invalid(record.line, error instanceof Error ? error.message : "账号标识不合法");
    }
    // 无法编码的名单可能把姓名写成 `?????`，此时回退到用户名而不是保留乱码。
    const displayName = normalizeDisplayName(record.cells[2]) ?? username;
    const className = layout.className === null ? null : normalizeClassName(record.cells[layout.className]);
    if (className !== null) {
      const error = classNameError(className);
      if (error) invalid(record.line, error);
    }
    const password = layout.password === null ? undefined : (record.cells[layout.password] ?? "").trim() || undefined;
    rows.push({
      username, email, display_name: displayName, class_name: className,
      ...(password ? { password } : {}), line: record.line,
    });
  }
  if (!rows.length) invalid(records.at(-1)?.line ?? emptyLine, "CSV 中没有账号");
  return rows;
}

export function rosterToCsv(rows: {
  username: string; email: string | null; display_name: string; class_name?: string | null; password: string;
}[]): string {
  const escape = (value: string, textCell = false) => {
    // 显示名/班级可能来自外部名单；公式前缀加文本标记，避免 Excel/LibreOffice 执行。
    const safe = textCell && /^[=+\-@]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  // BOM 让中文显示名在常见电子表格软件中按 UTF-8 解码。
  return "\uFEFF" + ["username,email,display_name,password,class_name", ...rows.map((r) =>
    [r.username, r.email ?? "", r.display_name, r.password, r.class_name ?? ""]
      .map((value, index) => escape(value, index === 2 || index === 4)).join(","))].join("\n") + "\n";
}
