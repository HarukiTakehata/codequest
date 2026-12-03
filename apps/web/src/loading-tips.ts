/**
 * 进入自由模式 / 课程时的加载 Tip 词条。
 *
 * 所有词条存放在单一列表中，不按内容主题分类，也不参与任何筛选：
 * 展示时从全量随机抽取，只避免连续两次相同。
 * 配色跟随浏览器明暗主题（CSS token），词条本身与主题无关。
 * 展示时机、最小显示时间、轮换与动画见 docs/加载过渡与Tip系统设计.md。
 *
 * 该文件是纯数据 + 纯函数：不依赖 React、浏览器 API 或任何运行时，
 * 便于单元测试和后续复用。
 */

export type TipLocale = "zh" | "en";

/** 单条词条正文的长度上限；超过通常应拆成两条。 */
export const TIP_MAX_LENGTH = { zh: 80, en: 200 } as const;

export interface LoadingTip {
  /** 小写 slug，全局唯一，稳定不复用。 */
  readonly id: string;
  /** 中文正文，单句，不含换行与 HTML。 */
  readonly zh: string;
  /** 英文正文，单句，不含换行与 HTML。 */
  readonly en: string;
}

export const LOADING_TIPS: readonly LoadingTip[] = [
  {
    id: "pb-correct-then-fast",
    zh: "先让程序正确，再让它变快。过早优化往往只是把错误藏得更深。",
    en: "Make it correct first, then make it fast. Premature optimization mostly hides bugs deeper.",
  },
  {
    id: "pb-name-things",
    zh: "变量名值得多花几秒想清楚，读代码的人多半是未来的你。",
    en: "Spend a few extra seconds on names; the next reader is usually future you.",
  },
  {
    id: "pb-side-effects",
    zh: "读一行代码时先问它会改变什么状态，副作用是大多数 bug 的来源。",
    en: "When reading a line, ask what state it changes. Side effects cause most bugs.",
  },
  {
    id: "pb-edge-cases",
    zh: "测试先从边界开始：空输入、单个元素、最大值、重复值。",
    en: "Start tests at the edges: empty input, one element, the maximum, duplicates.",
  },
  {
    id: "pb-loop-parts",
    zh: "循环要有起点、继续条件和每轮的变化，缺一件就会失控。",
    en: "A loop needs a starting point, a condition, and a change per round. Miss one and it runs away.",
  },
  {
    id: "pb-recursion-base",
    zh: "递归必须写明出口，并保证每次调用都在解决更小的子问题。",
    en: "Recursion needs a base case and a strictly smaller subproblem on every call.",
  },
  {
    id: "pb-decompose",
    zh: "把大问题拆成能单独验证的小函数，调试成本会明显下降。",
    en: "Split big problems into separately testable functions; debugging gets much cheaper.",
  },
  {
    id: "pb-string-compare",
    zh: "字符串按字典序比较，不按长度；数字和文本互转前先确定格式。",
    en: "Strings compare lexicographically, not by length. Fix the format before converting numbers to text.",
  },
  {
    id: "pb-integer-division",
    zh: "整数除法会截断，负数取模的结果因语言而异，移植时要先查清。",
    en: "Integer division truncates and negative modulo varies by language, so check before porting.",
  },
  {
    id: "pb-complexity",
    zh: "复杂度看增长趋势：输入翻倍时，O(n) 也翻倍，O(n²) 却变成四倍。",
    en: "Complexity is about growth: double the input and O(n) doubles, while O(n²) quadruples.",
  },
  {
    id: "pb-read-errors",
    zh: "先看第一条报错和它指向的行，后面的错误常常只是连锁反应。",
    en: "Read the first error and its line first; later errors are often just fallout.",
  },
  {
    id: "pb-comments",
    zh: "注释解释「为什么」，代码本身负责说明「做什么」。",
    en: "Comments explain why; the code already says what.",
  },
  {
    id: "pb-small-commits",
    zh: "小步提交比一次大改安全，出问题时更容易回到已知可用的状态。",
    en: "Small commits are safer than one big change and make it easy to return to a known-good state.",
  },
  {
    id: "pb-print-debug",
    zh: "打印调试很快，但先说清期望、实际和差距，通常更快。",
    en: "Print debugging is fast, but naming expected, actual, and the gap is often faster.",
  },
  {
    id: "cf-binary",
    zh: "计算机只认识二进制，文字、图片和程序最终都会变成 0 与 1。",
    en: "Computers know only binary; text, images, and programs all become 0s and 1s.",
  },
  {
    id: "cf-memory-boxes",
    zh: "内存像一排带编号的格子，地址就是格子的编号。",
    en: "Memory is a row of numbered boxes; an address is a box number.",
  },
  {
    id: "cf-stack-heap",
    zh: "栈跟着函数调用走，堆存放生命周期更长的数据，二者都在内存里。",
    en: "The stack follows function calls; the heap holds longer-lived data. Both live in memory.",
  },
  {
    id: "cf-pointer",
    zh: "指针或引用保存的是地址，解引用才是去那个地址取出值。",
    en: "A pointer or reference stores an address; dereferencing fetches the value there.",
  },
  {
    id: "cf-cpu-cycle",
    zh: "CPU 不断重复取指、译码、执行，一次推进一条指令。",
    en: "A CPU repeats fetch, decode, execute, advancing one instruction at a time.",
  },
  {
    id: "cf-cache-locality",
    zh: "缓存比内存快得多，所以连续访问相邻数据通常更快，这叫局部性。",
    en: "Caches are much faster than memory, so accessing nearby data is faster. That is locality.",
  },
  {
    id: "cf-process-thread",
    zh: "进程有独立地址空间，线程共享内存，因此多线程要处理数据竞争。",
    en: "Processes have separate address spaces; threads share memory, so races must be handled.",
  },
  {
    id: "cf-file-delete",
    zh: "删除文件通常只是移除索引，数据块未必立刻消失。",
    en: "Deleting a file usually removes its index; the data blocks may not vanish at once.",
  },
  {
    id: "cf-packets",
    zh: "数据被切成包在网络中传输，顺序和到达时间都不保证。",
    en: "Data travels as packets with no guaranteed order or arrival time.",
  },
  {
    id: "cf-byte",
    zh: "一个字节是 8 位，无符号能表示 0 到 255，有符号能表示 -128 到 127。",
    en: "A byte is 8 bits: unsigned 0 to 255, signed -128 to 127.",
  },
  {
    id: "cf-float",
    zh: "浮点数用近似值表示小数，所以 0.1 + 0.2 不一定等于 0.3。",
    en: "Floating point approximates decimals, so 0.1 + 0.2 is not always 0.3.",
  },
  {
    id: "cf-encoding",
    zh: "编码是字符到数字的映射，UTF-8 用变长字节覆盖几乎所有文字。",
    en: "Encoding maps characters to numbers; UTF-8 uses variable-length bytes for almost every script.",
  },
  {
    id: "cf-os",
    zh: "操作系统调度 CPU、分配内存、管理文件与设备，程序通过系统调用请求它。",
    en: "The OS schedules the CPU, allocates memory, and manages files and devices. Programs ask via system calls.",
  },
  {
    id: "cf-loader",
    zh: "程序启动时先由加载器映射进内存，再跳到入口开始执行。",
    en: "At startup a loader maps the program into memory, then jumps to its entry point.",
  },
  {
    id: "cq-free-entry",
    zh: "课程列表页可以直接进入自由模式，不用先选一门课程。",
    en: "Free Mode opens straight from the course list; no course selection needed.",
  },
  {
    id: "cq-free-tabs",
    zh: "自由模式每个语言页签各自保存草稿，切语言不会覆盖上一份代码。",
    en: "Each language tab keeps its own draft, so switching never overwrites your code.",
  },
  {
    id: "cq-modes",
    zh: "自由模式的测试点支持精确、忽略行尾、忽略空白、逐行正则和数值容差五种比对。",
    en: "Free Mode supports five comparisons: exact, end-of-line, whitespace, per-line regex, and numeric tolerance.",
  },
  {
    id: "cq-judge",
    zh: "判题只比对实际输出和期望输出，不会读你的代码去猜意图。",
    en: "Judging compares actual and expected output; it never reads your code to guess intent.",
  },
  {
    id: "cq-runtime-cache",
    zh: "运行时下载一次后会缓存在浏览器里，下次进入通常快很多。",
    en: "Runtimes are cached after the first download, so the next visit is usually much faster.",
  },
  {
    id: "cq-shell",
    zh: "Shell 模式跑的是真实 Linux 容器，ls、cd 和 vi 都是真程序。",
    en: "Shell Mode runs a real Linux container; ls, cd, and vi are real programs.",
  },
  {
    id: "cq-progress",
    zh: "课程进度保存在服务端，换设备登录同一账号可以接着上次的关卡。",
    en: "Progress lives on the server, so the same account continues on another device.",
  },
  {
    id: "cq-classic-unlock",
    zh: "经典课程按关卡推进，完成上一关并通过判题后才会解锁下一关。",
    en: "Classic courses advance level by level; pass a level to unlock the next.",
  },
  {
    id: "cq-run-submit",
    zh: "先运行调试，再提交判定；只有提交结果会记入进度。",
    en: "Run to debug, submit for the verdict; only submissions count toward progress.",
  },
  {
    id: "cq-test-visibility",
    zh: "测试用例分为公开、半公开和非公开，隐藏用例的输入不会下发到浏览器。",
    en: "Cases can be public, semi-public, or private; hidden inputs never reach the browser.",
  },
  {
    id: "cq-editor-keys",
    zh: "编辑器里按 Tab 缩进，格式化按钮能整理排版；移动端默认只读。",
    en: "Tab indents and the format button tidies code; mobile is read-only by default.",
  },
  {
    id: "cq-language-theme",
    zh: "右上角可以切换中英文和明暗主题，选择保存在本机。",
    en: "The top-right corner switches language and theme; the choice is saved on this device.",
  },
  {
    id: "cq-outro",
    zh: "通过关卡后可以重看结语对话，目录里会标出已完成、进行中和已锁定。",
    en: "After passing, replay the outro; the contents list marks completed, in-progress, and locked levels.",
  },
  {
    id: "cq-revision",
    zh: "看到「课程进度已变化」时刷新并重新提交即可，进度以服务端为准。",
    en: "If progress changed, refresh and submit again; the server is authoritative.",
  },
];

function tipText(tip: LoadingTip, locale: TipLocale): string {
  return locale === "zh" ? tip.zh : tip.en;
}

export interface LoadingTipPick {
  readonly id: string;
  readonly text: string;
}

export interface PickLoadingTipOptions {
  readonly locale: TipLocale;
  /** 上一次展示的词条 id，避免连续两次相同。 */
  readonly avoidTipId?: string | null;
  /** 注入随机源，便于测试；默认 Math.random。 */
  readonly random?: () => number;
}

/** 从全量词条中随机选一条；纯函数，结果只由参数决定。 */
export function pickLoadingTip(options: PickLoadingTipOptions): LoadingTipPick {
  let candidates = LOADING_TIPS;
  if (candidates.length > 1 && options.avoidTipId) {
    const withoutLast = candidates.filter((tip) => tip.id !== options.avoidTipId);
    if (withoutLast.length) candidates = withoutLast;
  }
  const roll = (options.random ?? Math.random)();
  const safeRoll = Number.isFinite(roll) ? Math.min(Math.max(roll, 0), 0.999999) : 0;
  const tip = candidates[Math.floor(safeRoll * candidates.length)];
  return { id: tip.id, text: tipText(tip, options.locale) };
}

/** 按 id 取当前语言正文；供语言在加载过程中切换时复用同一条词条。 */
export function loadingTipText(tipId: string, locale: TipLocale): string {
  const tip = LOADING_TIPS.find((item) => item.id === tipId);
  return tip ? tipText(tip, locale) : "";
}

const TIP_ID_PATTERN = /^[a-z][a-z0-9-]{2,63}$/;
const ZH_END = /[。！？]$/;
const EN_END = /[.!?]$/;

/**
 * 数据完整性检查，返回问题列表；空数组表示通过。
 * 供 tests/frontend/loading-tips.test.ts 与词条评审脚本调用。
 */
export function validateLoadingTips(tips: readonly LoadingTip[] = LOADING_TIPS): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  const zhTexts = new Set<string>();
  const enTexts = new Set<string>();

  if (tips.length < 3) issues.push("词条总数少于 3 条");

  tips.forEach((tip, index) => {
    const at = `#${index + 1} (${tip.id || "no-id"})`;
    if (!TIP_ID_PATTERN.test(tip.id)) issues.push(`${at}: id 必须是 3-64 位小写 slug`);
    else if (ids.has(tip.id)) issues.push(`${at}: id 重复`);
    ids.add(tip.id);

    const zh = tip.zh.trim();
    if (!zh) issues.push(`${at}: 中文为空`);
    else if (zh.length > TIP_MAX_LENGTH.zh) issues.push(`${at}: 中文超过 ${TIP_MAX_LENGTH.zh} 字`);
    else if (/[\r\n]/.test(zh)) issues.push(`${at}: 中文含换行`);
    else if (!ZH_END.test(zh)) issues.push(`${at}: 中文缺少句末标点`);
    else if (zhTexts.has(zh)) issues.push(`${at}: 中文重复`);
    if (zh) zhTexts.add(zh);

    const en = tip.en.trim();
    if (!en) issues.push(`${at}: 英文为空`);
    else if (en.length > TIP_MAX_LENGTH.en) issues.push(`${at}: 英文超过 ${TIP_MAX_LENGTH.en} 字符`);
    else if (/[\r\n]/.test(en)) issues.push(`${at}: 英文含换行`);
    else if (!EN_END.test(en)) issues.push(`${at}: 英文缺少句末标点`);
    else if (enTexts.has(en)) issues.push(`${at}: 英文重复`);
    if (en) enTexts.add(en);
  });

  return issues;
}
