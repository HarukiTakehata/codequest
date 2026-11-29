import type {
  ChoiceAnswer, Direction, EventHost, MoveRouteStep, Point, Primitive, Spawn, WeatherEffect,
} from "../../event-runtime/src/index.js";
import { capabilityMissing } from "./errors.js";
import { toChoiceAnswer, toMoveRoutes } from "./mapping.js";
import type {
  RpgEventHostDeps, RpgHostEntity, RpgHostMap, RpgHostPlayer,
} from "./types.js";

/** Maps the pure EventHost contract onto RPGJS v5 public player/map methods. */
export class RpgjsEventHost implements EventHost {
  readonly warnings: string[] = [];
  private currentBgmId?: string;
  private activeChallengeId?: string;

  constructor(
    readonly player: RpgHostPlayer,
    readonly map: RpgHostMap,
    readonly deps: RpgEventHostDeps = {},
  ) {}

  warn(message: string): void {
    this.warnings.push(message);
    this.deps.onWarning?.(message);
  }

  async showText(text: string, options?: { speaker?: string; position?: string; typewriter?: boolean }): Promise<unknown> {
    return this.player.showText(text, {
      ...(options?.position !== undefined ? { position: options.position } : {}),
      ...(options?.typewriter !== undefined ? { typewriterEffect: options.typewriter } : {}),
      ...(options?.speaker !== undefined ? { speaker: options.speaker } : {}),
    });
  }

  async showChoices(
    prompt: string, choices: Array<{ id: string; text: string }>, options?: { cancellable?: boolean },
  ): Promise<ChoiceAnswer> {
    // DialogBaseOptions (v5) has no `cancellable`; a closed dialog still resolves null.
    if (options?.cancellable) this.warn("RPGJS v5 showChoices 无 cancellable 选项；取消依赖对话框返回 null");
    const answer = await this.player.showChoices(
      prompt, choices.map((choice) => ({ text: choice.text, value: choice.id })),
    );
    return toChoiceAnswer(answer);
  }

  async showInput(prompt: string): Promise<string | number | null | undefined> {
    return this.player.showInput(prompt);
  }

  async getVariable(key: string): Promise<unknown> {
    return this.player.getVariable(key);
  }

  async setVariable(key: string, value: Primitive): Promise<unknown> {
    this.player.setVariable(key, value);
    return value;
  }

  async giveItem(itemId: string, quantity: number): Promise<unknown> {
    return this.player.addItem(itemId, quantity);
  }

  async takeItem(itemId: string, quantity: number): Promise<unknown> {
    return this.player.removeItem(itemId, quantity);
  }

  async equipItem(itemId: string): Promise<unknown> {
    this.player.equip(itemId, true);
    return itemId;
  }

  async learnSkill(skillId: string): Promise<unknown> {
    return this.player.learnSkill(skillId);
  }

  async forgetSkill(skillId: string): Promise<unknown> {
    return this.player.forgetSkill(skillId);
  }

  async getItemQuantity(itemId: string): Promise<unknown> {
    const item = this.player.getItem?.(itemId);
    if (item && typeof item.quantity === "function") return item.quantity();
    return this.player.getVariable(`item:${itemId}`);
  }

  async getQuestStep(questId: string): Promise<unknown> {
    return this.player.getVariable(`quest:${questId}`);
  }

  async movePlayer(route: MoveRouteStep[], speed?: number): Promise<unknown> {
    return this.moveEntity(this.player, route, speed);
  }

  async moveEvent(target: string, route: MoveRouteStep[], speed?: number): Promise<unknown> {
    const entity = this.deps.resolveMoveTarget?.(target) ?? this.map.getEvent?.(target);
    if (!entity) this.warn(`moveEvent 目标 ${target} 无法解析，退化为 player.moveRoutes`);
    return this.moveEntity(entity ?? this.player, route, speed);
  }

  private async moveEntity(entity: RpgHostEntity, route: MoveRouteStep[], speed?: number): Promise<unknown> {
    const routes = toMoveRoutes(route);
    if (speed === undefined || typeof entity.speed !== "number") {
      if (speed !== undefined) this.warn("moveRoutes 无 speed 参数；已忽略速度覆盖");
      return entity.moveRoutes(routes);
    }
    const previous = entity.speed;
    try {
      entity.speed = speed;
      return await entity.moveRoutes(routes);
    } finally {
      entity.speed = previous;
    }
  }

  async teleport(position: { x: number; y: number; direction?: Direction }): Promise<unknown> {
    const result = await this.player.teleport({ x: position.x, y: position.y });
    if (position.direction !== undefined) {
      if (this.player.changeDirection) this.player.changeDirection(position.direction);
      else this.warn("player.changeDirection 缺失，传送朝向未应用");
    }
    return result;
  }

  async changeMap(mapId: string, spawn: Spawn): Promise<unknown> {
    const position = "entrance" in spawn ? spawn.entrance : { x: spawn.x, y: spawn.y };
    return this.player.changeMap(mapId, position);
  }

  async startBattle(enemyId: string): Promise<unknown> {
    if (!this.deps.battleBridge) capabilityMissing("battleBridge.start");
    return this.deps.battleBridge.start(enemyId);
  }

  async playBgm(mediaId: string, options?: { volume?: number; loop?: boolean }): Promise<unknown> {
    this.currentBgmId = mediaId;
    this.player.playSound(mediaId, {
      ...(options?.volume !== undefined ? { volume: options.volume } : {}),
      loop: options?.loop ?? true,
    });
    return mediaId;
  }

  async stopBgm(): Promise<unknown> {
    if (!this.currentBgmId) { this.warn("stopBgm 没有已记录的 BGM id"); return null; }
    const id = this.currentBgmId;
    this.currentBgmId = undefined;
    this.player.stopSound(id);
    return id;
  }

  async playSfx(mediaId: string, options?: { volume?: number }): Promise<unknown> {
    this.player.playSound(mediaId,
      options?.volume !== undefined ? { volume: options.volume } : undefined);
    return mediaId;
  }

  async setWeather(state: { effect: WeatherEffect; durationMs?: number; transitionMs?: number }): Promise<unknown> {
    if (state.effect === "clear") { this.map.clearWeather(); return "clear"; }
    this.map.setWeather({
      effect: state.effect,
      ...(state.durationMs !== undefined ? { durationMs: state.durationMs } : {}),
      ...(state.transitionMs !== undefined ? { transitionMs: state.transitionMs } : {}),
    });
    return state.effect;
  }

  async lockInput(): Promise<unknown> {
    this.player.canMove = false;
    return false;
  }

  async unlockInput(): Promise<unknown> {
    this.player.canMove = true;
    return true;
  }

  async panCamera(to: Point, ms: number): Promise<unknown> {
    // v5 cameraFollow targets an entity only; arbitrary coordinates need a client component.
    this.warn(`panCamera(${to.x},${to.y}) 无自由坐标 API，退化为 cameraFollow 目标 (${ms}ms)`);
    this.player.cameraFollow(this.deps.cameraTarget ?? this.player, { smoothMove: { time: ms } });
    return { degraded: true, to, ms };
  }

  async openChallenge(challengeId: string): Promise<unknown> {
    if (!this.deps.challengeBridge) capabilityMissing("challengeBridge.open");
    this.activeChallengeId = challengeId;
    return this.deps.challengeBridge.open(challengeId);
  }

  async verifyToken(challengeId: string, input: string | number): Promise<unknown> {
    if (this.deps.tokenBridge) return this.deps.tokenBridge.verifyToken(challengeId, input);
    if (!this.deps.challengeBridge) capabilityMissing("tokenBridge / challengeBridge.verifyToken");
    if (this.activeChallengeId !== challengeId) {
      this.warn(`令牌校验的 challengeId ${challengeId} 与最近打开的 ${this.activeChallengeId ?? "无"} 不一致`);
    }
    return this.deps.challengeBridge.verifyToken(input);
  }

  async complete(signal: { goal?: string; message?: string }): Promise<unknown> {
    if (!this.deps.completionBridge) capabilityMissing("completionBridge.complete");
    return this.deps.completionBridge.complete(signal.goal);
  }
}
