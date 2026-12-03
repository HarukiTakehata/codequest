/** In-memory EventHost for the shared local player. It never writes course data. */
import type {
  ChoiceAnswer, Direction, EventHost, MoveRouteStep, Point, Primitive, RunContext, Spawn, WeatherEffect,
} from "@codequest/event-runtime";

export interface HostState {
  variables: Record<string, Primitive>;
  items: Record<string, number>;
  skills: string[];
  bgm?: string;
  weather?: string;
  camera?: string;
  inputLocked: boolean;
  notices: string[];
}

export interface HostUi {
  text(text: string, speaker?: string): Promise<unknown>;
  choice(prompt: string, options: Array<{ id: string; text: string }>, cancellable: boolean): Promise<ChoiceAnswer>;
  input(prompt: string): Promise<string | null>;
  teleport(position: { x: number; y: number; direction?: Direction }): void;
  changeMap(mapId: string, spawn: Spawn): void;
  move(route: MoveRouteStep[], target: string): void;
  log(op: string, args: Record<string, unknown>): void;
  challenge(challengeId: string): Promise<boolean>;
}

export interface HostLabels {
  equip: string;
  bgm: string;
  bgmStop: string;
  sfx: string;
  weather: string;
  camera: string;
  challengeLocal: string;
  challengePass: string;
  challengeFail: string;
  tokenLocal: string;
  goalLocal: string;
}

const DEFAULT_LABELS: HostLabels = {
  equip: "装备",
  bgm: "BGM",
  bgmStop: "BGM: stop",
  sfx: "SFX",
  weather: "天气",
  camera: "镜头",
  challengeLocal: "挑战",
  challengePass: "通过（本地预览）",
  challengeFail: "失败（本地预览）",
  tokenLocal: "令牌",
  goalLocal: "目标完成",
};

export class MemoryEventHost implements EventHost {
  readonly state: HostState;
  constructor(
    private readonly ui: HostUi,
    private readonly ctx: RunContext,
    variables: Record<string, Primitive>,
    private readonly labels: HostLabels = DEFAULT_LABELS,
  ) {
    this.state = { variables: { ...variables }, items: {}, skills: [], inputLocked: false, notices: [] };
  }

  private async work<T>(action: () => T | Promise<T>): Promise<T | undefined> {
    if (this.ctx.signal.aborted) return undefined;
    const value = await action();
    return this.ctx.signal.aborted ? undefined : value;
  }

  private note(message: string): void { this.state.notices = [...this.state.notices, message].slice(-20); }

  showText(text: string, options?: { speaker?: string }): Promise<unknown> {
    return this.work(() => this.ui.text(text, options?.speaker));
  }
  showChoices(prompt: string, choices: Array<{ id: string; text: string }>, options?: { cancellable?: boolean }): Promise<ChoiceAnswer> {
    return this.work(() => this.ui.choice(prompt, choices, Boolean(options?.cancellable)));
  }
  showInput(prompt: string): Promise<string | number | null | undefined> {
    return this.work(() => this.ui.input(prompt));
  }
  getVariable(key: string): Promise<unknown> { return this.work(() => this.state.variables[key] ?? null); }
  setVariable(key: string, value: Primitive): Promise<unknown> {
    return this.work(() => { this.state.variables = { ...this.state.variables, [key]: value }; });
  }
  giveItem(itemId: string, quantity: number): Promise<unknown> {
    return this.work(() => {
      this.state.items = { ...this.state.items, [itemId]: (this.state.items[itemId] ?? 0) + quantity };
    });
  }
  takeItem(itemId: string, quantity: number): Promise<unknown> {
    return this.work(() => {
      const left = Math.max(0, (this.state.items[itemId] ?? 0) - quantity);
      this.state.items = { ...this.state.items, [itemId]: left };
    });
  }
  getItemQuantity(itemId: string): Promise<unknown> { return this.work(() => this.state.items[itemId] ?? 0); }
  equipItem(itemId: string): Promise<unknown> { return this.work(() => this.note(`${this.labels.equip} ${itemId}`)); }
  learnSkill(skillId: string): Promise<unknown> {
    return this.work(() => { if (!this.state.skills.includes(skillId)) this.state.skills = [...this.state.skills, skillId]; });
  }
  forgetSkill(skillId: string): Promise<unknown> {
    return this.work(() => { this.state.skills = this.state.skills.filter((id) => id !== skillId); });
  }
  getQuestStep(questId: string): Promise<unknown> { return this.work(() => this.state.variables[`quest:${questId}`] ?? 0); }
  movePlayer(route: MoveRouteStep[], _speed?: number): Promise<unknown> {
    return this.work(() => { this.ui.move(route, "player"); });
  }
  moveEvent(target: string, route: MoveRouteStep[], _speed?: number): Promise<unknown> {
    return this.work(() => { this.ui.move(route, target); });
  }
  teleport(position: { x: number; y: number; direction?: Direction }): Promise<unknown> {
    return this.work(() => { this.ui.teleport(position); });
  }
  changeMap(mapId: string, spawn: Spawn): Promise<unknown> {
    return this.work(() => { this.ui.changeMap(mapId, spawn); });
  }
  startBattle(enemyId: string): Promise<unknown> {
    return this.work(() => this.ui.choice(`${this.labels.challengeLocal} ${enemyId}`, [
      { id: "win", text: this.labels.challengePass }, { id: "lose", text: this.labels.challengeFail },
    ], false));
  }
  playBgm(mediaId: string, options?: { volume?: number }): Promise<unknown> {
    return this.work(() => {
      this.state.bgm = `${mediaId}${options?.volume === undefined ? "" : ` @${options.volume}`}`;
      this.note(`${this.labels.bgm}: ${this.state.bgm}`);
    });
  }
  stopBgm(): Promise<unknown> { return this.work(() => { this.state.bgm = undefined; this.note(this.labels.bgmStop); }); }
  playSfx(mediaId: string): Promise<unknown> { return this.work(() => this.note(`${this.labels.sfx}: ${mediaId}`)); }
  setWeather(state: { effect: WeatherEffect }): Promise<unknown> {
    return this.work(() => { this.state.weather = state.effect; this.note(`${this.labels.weather}: ${state.effect}`); });
  }
  lockInput(): Promise<unknown> { return this.work(() => { this.state.inputLocked = true; }); }
  unlockInput(): Promise<unknown> { return this.work(() => { this.state.inputLocked = false; }); }
  panCamera(to: Point, ms: number): Promise<unknown> {
    return this.work(() => {
      this.state.camera = `(${to.x},${to.y}) ${ms}ms`;
      this.note(`${this.labels.camera}: ${this.state.camera}`);
    });
  }
  openChallenge(challengeId: string): Promise<unknown> {
    return this.work(async () => {
      this.note(`${this.labels.challengeLocal} ${challengeId}`);
      return this.ui.challenge(challengeId);
    });
  }
  verifyToken(challengeId: string, input: string | number): Promise<unknown> {
    return this.work(() => {
      this.note(`${this.labels.tokenLocal} ${challengeId}`);
      return String(input).length > 0;
    });
  }
  complete(signal: { goal?: string }): Promise<unknown> {
    return this.work(() => this.note(`${this.labels.goalLocal} ${signal.goal ?? "—"}`));
  }
}
