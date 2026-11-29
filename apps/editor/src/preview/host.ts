/** In-memory EventHost: local-only state, UI promises and abort guards. Never touches the draft. */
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
}

export class MemoryEventHost implements EventHost {
  readonly state: HostState;
  constructor(private readonly ui: HostUi, private readonly ctx: RunContext, variables: Record<string, Primitive>) {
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
  equipItem(itemId: string): Promise<unknown> { return this.work(() => this.note(`装备 ${itemId}（本地预览）`)); }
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
    return this.work(() => this.ui.choice(`战斗 ${enemyId}：本地预览，请选择模拟结果`, [
      { id: "win", text: "通过（模拟）" }, { id: "lose", text: "失败（模拟）" },
    ], false));
  }
  playBgm(mediaId: string, options?: { volume?: number }): Promise<unknown> {
    return this.work(() => { this.state.bgm = `${mediaId}${options?.volume === undefined ? "" : ` @${options.volume}`}`; this.note(`BGM: ${this.state.bgm}（不加载音频）`); });
  }
  stopBgm(): Promise<unknown> { return this.work(() => { this.state.bgm = undefined; this.note("BGM: stop"); }); }
  playSfx(mediaId: string): Promise<unknown> { return this.work(() => this.note(`SFX: ${mediaId}（不加载音频）`)); }
  setWeather(state: { effect: WeatherEffect }): Promise<unknown> {
    return this.work(() => { this.state.weather = state.effect; this.note(`天气: ${state.effect}`); });
  }
  lockInput(): Promise<unknown> { return this.work(() => { this.state.inputLocked = true; }); }
  unlockInput(): Promise<unknown> { return this.work(() => { this.state.inputLocked = false; }); }
  panCamera(to: Point, ms: number): Promise<unknown> {
    return this.work(() => { this.state.camera = `(${to.x},${to.y}) ${ms}ms`; this.note(`镜头: ${this.state.camera}`); });
  }
  openChallenge(challengeId: string): Promise<unknown> {
    return this.work(() => {
      this.note(`挑战 ${challengeId}：本地预览，不连接服务器`);
      return this.ui.choice(`挑战 ${challengeId}：预览模式请选择模拟结果`, [
        { id: "pass", text: "通过（占位）" }, { id: "fail", text: "失败（占位）" },
      ], false);
    });
  }
  verifyToken(challengeId: string, input: string | number): Promise<unknown> {
    return this.work(() => { this.note(`令牌 ${challengeId}：本地占位校验（不连接服务器）`); return String(input).length > 0; });
  }
  complete(signal: { goal?: string }): Promise<unknown> {
    return this.work(() => this.note(`目标完成 ${signal.goal ?? "—"}：预览占位，不写入进度`));
  }
}
