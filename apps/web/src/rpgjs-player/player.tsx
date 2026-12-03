import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import {
  clearRunOnceState, type ChoiceAnswer, type EventJson, type MoveRouteStep, type RunContext,
} from "@codequest/event-runtime";
import { ChallengeOverlay } from "../components/ChallengeOverlay";
import { useI18n } from "../i18n/I18nProvider";
import type { Challenge, JudgeConfig, ScriptJudgeConfig } from "../types";
import {
  DIRECTION_DELTAS, candidatesFor, canEnter, onceKey, resolveMapId, runPlayerEvent, shouldRun, spawnFor,
  type PlayerPosition, type TriggerContext,
} from "./engine";
import { MemoryEventHost, type HostUi } from "./host";
import type { Direction, PlayerMap, RpgjsPlayerCourse } from "./types";

interface DialogPrompt { text: string; speaker?: string; resolve: () => void }
interface ChoicePrompt {
  prompt: string;
  options: Array<{ id: string; text: string }>;
  cancellable: boolean;
  resolve: (answer: ChoiceAnswer) => void;
}
interface InputPrompt { prompt: string; resolve: (value: string | null) => void }

interface ActiveChallenge {
  challenge: Challenge;
  judge?: JudgeConfig | ScriptJudgeConfig;
  resolve: (passed: boolean) => void;
}

interface Session {
  controller: AbortController;
  ctx: RunContext;
  host: MemoryEventHost;
  seen: Set<string>;
}

export interface RpgjsPlayerProps {
  course: RpgjsPlayerCourse;
  onReady?: () => void;
}

function drawTile(
  context: CanvasRenderingContext2D,
  course: RpgjsPlayerCourse,
  cell: unknown,
  left: number,
  top: number,
  tileWidth: number,
  tileHeight: number,
  images: Map<string, HTMLImageElement>,
): void {
  if (!cell || typeof cell !== "object") return;
  const ref = cell as { tilesetId?: unknown; tileKey?: unknown };
  if (typeof ref.tilesetId !== "string" || typeof ref.tileKey !== "string") return;
  const tileset = course.tilesets[ref.tilesetId];
  const tile = tileset?.tiles.find((item) => item.key === ref.tileKey);
  if (!tileset || !tile) {
    context.fillStyle = "#64748b";
    context.fillRect(left, top, tileWidth, tileHeight);
    return;
  }
  if (tile.color) {
    context.fillStyle = tile.color;
    context.fillRect(left, top, tileWidth, tileHeight);
    if (tile.accent) {
      context.fillStyle = tile.accent;
      context.fillRect(left + 4, top + 6, tileWidth - 8, 3);
      context.fillRect(left + 6, top + tileHeight - 8, tileWidth - 12, 2);
    }
    return;
  }
  const image = tileset.image ? images.get(tileset.image) : undefined;
  if (image?.complete && image.naturalWidth > 0) {
    context.drawImage(image, tile.x, tile.y, tile.width, tile.height, left, top, tileWidth, tileHeight);
  } else {
    context.fillStyle = "#64748b";
    context.fillRect(left, top, tileWidth, tileHeight);
  }
}

function paint(
  canvas: HTMLCanvasElement,
  course: RpgjsPlayerCourse,
  map: PlayerMap,
  images: Map<string, HTMLImageElement>,
  player: PlayerPosition,
): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { tileWidth, tileHeight, width, height } = map;
  context.clearRect(0, 0, width * tileWidth, height * tileHeight);
  context.imageSmoothingEnabled = false;
  context.fillStyle = "#dbeafe";
  context.fillRect(0, 0, width * tileWidth, height * tileHeight);
  for (const layer of map.layers) {
    if (layer.kind !== "tiles" || !layer.visible) continue;
    context.save();
    context.globalAlpha = layer.opacity;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        drawTile(context, course, layer.data[y * width + x], x * tileWidth, y * tileHeight, tileWidth, tileHeight, images);
      }
    }
    context.restore();
  }
  for (const object of map.objects) {
    if (object.kind !== "point") continue;
    context.beginPath();
    context.arc((object.x + 0.5) * tileWidth, (object.y + 0.5) * tileHeight, Math.max(7, tileWidth * 0.28), 0, Math.PI * 2);
    context.fillStyle = "#7c5ce0";
    context.fill();
    context.strokeStyle = "#fff";
    context.lineWidth = 2;
    context.stroke();
  }
  const cx = (player.x + 0.5) * tileWidth;
  const cy = (player.y + 0.5) * tileHeight;
  const radius = Math.max(8, Math.min(tileWidth * 0.36, 14));
  context.beginPath();
  context.arc(cx, cy, radius, 0, Math.PI * 2);
  context.fillStyle = "#f0b429";
  context.fill();
  context.strokeStyle = "#0d5c3f";
  context.lineWidth = 3;
  context.stroke();
  const [dx, dy] = {
    up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
  }[player.direction];
  context.beginPath();
  context.arc(cx + dx * radius * 0.55, cy + dy * radius * 0.55, 3, 0, Math.PI * 2);
  context.fillStyle = "#0d5c3f";
  context.fill();
}

function PromptBar({
  dialog, choice, input, labels,
}: {
  dialog: DialogPrompt | null;
  choice: ChoicePrompt | null;
  input: InputPrompt | null;
  labels: { continue: string; cancel: string; input: string };
}) {
  const [value, setValue] = useState("");
  useEffect(() => { setValue(""); }, [input]);
  if (dialog) return (
    <div className="rpgjs-player-prompt" data-testid="rpgjs-dialog" role="status">
      {dialog.speaker && <strong>{dialog.speaker}</strong>}
      <span data-testid="rpgjs-dialog-text">{dialog.text}</span>
      <button type="button" data-testid="rpgjs-dialog-continue" onClick={dialog.resolve}>{labels.continue}</button>
    </div>
  );
  if (choice) return (
    <div className="rpgjs-player-prompt" data-testid="rpgjs-choice" role="group" aria-label={choice.prompt}>
      <span>{choice.prompt}</span>
      {choice.options.map((option) => (
        <button key={option.id} type="button" data-testid={`rpgjs-choice-${option.id}`} onClick={() => choice.resolve(option.id)}>{option.text}</button>
      ))}
      {choice.cancellable && <button type="button" data-testid="rpgjs-choice-cancel" onClick={() => choice.resolve(null)}>{labels.cancel}</button>}
    </div>
  );
  if (input) return (
    <form className="rpgjs-player-prompt" data-testid="rpgjs-input" onSubmit={(event) => {
      event.preventDefault();
      input.resolve(value);
    }}>
      <label>{input.prompt}<input autoFocus value={value} onChange={(event) => setValue(event.target.value)} data-testid="rpgjs-input-field" /></label>
      <button type="submit">{labels.input}</button>
    </form>
  );
  return null;
}

/** Shared interactive RPGJS player: learner course page and editor iframe preview. */
export function RpgjsPlayer({ course, onReady }: RpgjsPlayerProps) {
  const { t } = useI18n();
  const courseRef = useRef(course);
  courseRef.current = course;
  const courseKey = `${course.project.id}:${course.project.start.mapId}`;
  const initialMapId = resolveMapId(course, course.project.start.mapId);
  const initialPosition = useCallback((): PlayerPosition => ({
    ...spawnFor(courseRef.current, initialMapId, courseRef.current.project.start.spawn),
    direction: courseRef.current.project.start.spawnDirection,
  }), [initialMapId]);

  const [mapId, setMapId] = useState(initialMapId);
  const [player, setPlayer] = useState<PlayerPosition>(initialPosition);
  const [dialog, setDialog] = useState<DialogPrompt | null>(null);
  const [choice, setChoice] = useState<ChoicePrompt | null>(null);
  const [input, setInput] = useState<InputPrompt | null>(null);
  const [activeChallenge, setActiveChallenge] = useState<ActiveChallenge | null>(null);
  const activeChallengeRef = useRef<ActiveChallenge | null>(null);
  activeChallengeRef.current = activeChallenge;
  const [notices, setNotices] = useState<string[]>([]);
  const [imagesVersion, setImagesVersion] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapIdRef = useRef(mapId);
  const playerRef = useRef(player);
  mapIdRef.current = mapId;
  playerRef.current = player;
  const mounted = useRef(true);
  const readySent = useRef(false);
  const images = useRef(new Map<string, HTMLImageElement>());

  const labels = useMemo(() => ({
    continue: t("rpgjsPlayer.continue"),
    cancel: t("rpgjsPlayer.cancel"),
    input: t("rpgjsPlayer.continue"),
  }), [t]);

  const makeSession = useCallback((): Session => {
    const controller = new AbortController();
    const ctx: RunContext = {
      signal: controller.signal,
      clock: { sleep: (ms) => new Promise((done) => window.setTimeout(done, ms)) },
    };
    clearRunOnceState(ctx);
    const variables = Object.fromEntries(
      (courseRef.current.project.variables ?? []).map((item) => [item.key, item.default]),
    );
    const ui: HostUi = {
      text: (text, speaker) => new Promise((resolve) => {
        setDialog({ text, speaker, resolve: () => { setDialog(null); resolve(true); } });
      }),
      choice: (prompt, options, cancellable) => new Promise<ChoiceAnswer>((resolve) => {
        setChoice({ prompt, options, cancellable, resolve: (answer) => { setChoice(null); resolve(answer); } });
      }),
      input: (prompt) => new Promise<string | null>((resolve) => {
        setInput({ prompt, resolve: (value) => { setInput(null); resolve(value); } });
      }),
      teleport: (position) => {
        const map = courseRef.current.maps[mapIdRef.current];
        if (!map) return;
        setPlayer((current) => ({
          ...current,
          x: Math.max(0, Math.min(map.width - 1, position.x)),
          y: Math.max(0, Math.min(map.height - 1, position.y)),
          ...(position.direction ? { direction: position.direction } : {}),
        }));
      },
      changeMap: (nextId, spawn) => {
        const id = resolveMapId(courseRef.current, nextId);
        setMapId(id);
        setPlayer({ ...spawnFor(courseRef.current, id, spawn), direction: "down" });
      },
      move: (route: MoveRouteStep[], target) => {
        if (target !== "player") return;
        for (const step of route) {
          const delta = DIRECTION_DELTAS[step.dir];
          for (let index = 0; index < step.steps; index += 1) {
            const map = courseRef.current.maps[mapIdRef.current];
            const current = playerRef.current;
            const next = { x: current.x + delta.x, y: current.y + delta.y, direction: step.dir };
            if (map && canEnter(courseRef.current, map, next.x, next.y)) {
              playerRef.current = next;
              setPlayer(next);
            }
          }
        }
      },
      log: () => undefined,
      challenge: (challengeId) => new Promise<boolean>((resolve) => {
        const challenge = courseRef.current.challenges[challengeId];
        if (!challenge) {
          setNotices((current) => [...current, t("rpgjsPlayer.challengeMissing", { id: challengeId })].slice(-3));
          resolve(false);
          return;
        }
        const judge = challenge.judge ? courseRef.current.judges[challenge.judge] : undefined;
        setActiveChallenge({ challenge, judge, resolve });
      }),
    };
    const host = new MemoryEventHost(ui, ctx, variables, {
      equip: t("rpgjsPlayer.equip"),
      bgm: "BGM",
      bgmStop: "BGM: stop",
      sfx: "SFX",
      weather: t("rpgjsPlayer.weather"),
      camera: t("rpgjsPlayer.camera"),
      challengeLocal: t("rpgjsPlayer.challenge"),
      challengePass: t("rpgjsPlayer.challengePass"),
      challengeFail: t("rpgjsPlayer.challengeFail"),
      tokenLocal: t("rpgjsPlayer.token"),
      goalLocal: t("rpgjsPlayer.goal"),
    });
    return { controller, ctx, host, seen: new Set<string>() };
  }, [t]);

  const [session, setSession] = useState<Session>(makeSession);
  const busy = useRef(false);

  const finishChallenge = useCallback((passed: boolean) => {
    const current = activeChallengeRef.current;
    activeChallengeRef.current = null;
    setActiveChallenge(null);
    current?.resolve(passed);
  }, []);

  const reset = useCallback(() => {
    dialog?.resolve();
    choice?.resolve(null);
    input?.resolve(null);
    activeChallengeRef.current?.resolve(false);
    activeChallengeRef.current = null;
    setActiveChallenge(null);
    session.controller.abort();
    clearRunOnceState(session.ctx);
    const next = makeSession();
    const nextMap = resolveMapId(courseRef.current, courseRef.current.project.start.mapId);
    const position = {
      ...spawnFor(courseRef.current, nextMap, courseRef.current.project.start.spawn),
      direction: courseRef.current.project.start.spawnDirection,
    };
    setSession(next);
    setMapId(nextMap);
    mapIdRef.current = nextMap;
    setPlayer(position);
    playerRef.current = position;
    setDialog(null);
    setChoice(null);
    setInput(null);
    setNotices([]);
  }, [choice, dialog, input, makeSession, session]);

  // A different course must start at its own entry; draft edits on the same course keep the run.
  useEffect(() => {
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseKey]);

  // Editing can remove the map the player currently stands on; fall back to the entry.
  useEffect(() => {
    if (course.maps[mapId]) return;
    const next = resolveMapId(course, course.project.start.mapId);
    const position = {
      ...spawnFor(course, next, course.project.start.spawn),
      direction: course.project.start.spawnDirection,
    };
    setMapId(next);
    mapIdRef.current = next;
    setPlayer(position);
    playerRef.current = position;
  }, [course, mapId]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      session.controller.abort();
      clearRunOnceState(session.ctx);
    };
  }, [session]);

  useEffect(() => {
    if (readySent.current) return;
    readySent.current = true;
    onReady?.();
  }, [onReady]);

  useEffect(() => {
    const urls = new Set<string>();
    for (const tileset of Object.values(courseRef.current.tilesets)) {
      if (tileset.image) urls.add(tileset.image);
    }
    for (const url of urls) {
      if (images.current.has(url)) continue;
      const image = new Image();
      image.decoding = "async";
      image.src = url;
      const loaded = () => { if (mounted.current) setImagesVersion((value) => value + 1); };
      images.current.set(url, image);
      if (image.complete) loaded();
      else {
        image.addEventListener("load", loaded, { once: true });
        image.addEventListener("error", loaded, { once: true });
      }
    }
  }, [course]);

  const run = useCallback(async (event: EventJson, trigger?: TriggerContext) => {
    if (busy.current || session.ctx.signal.aborted) return;
    if (trigger && !shouldRun(event, trigger, session.seen)) return;
    const key = trigger ? onceKey(event, trigger.kind) : null;
    if (key) session.seen.add(key);
    busy.current = true;
    try {
      await runPlayerEvent(event, session.host, session.ctx, () => {
        if (!mounted.current) return;
        setNotices([...session.host.state.notices].slice(-3));
      });
    } finally {
      busy.current = false;
    }
  }, [session]);

  const runTriggers = useCallback(async (id: string, position: PlayerPosition, previous?: PlayerPosition) => {
    const map = courseRef.current.maps[id];
    if (!map) return;
    for (const kind of ["autorun", "touch", "enterZone"] as const) {
      for (const object of candidatesFor(kind, map, position)) {
        const event = courseRef.current.events.find((item) => item.id === object.eventId);
        if (!event) continue;
        await run(event, {
          kind,
          object,
          current: position,
          previous: previous ? { x: previous.x, y: previous.y } : undefined,
          mapEntry: kind === "autorun",
        });
      }
    }
  }, [run]);

  useEffect(() => { void runTriggers(mapId, playerRef.current); }, [mapId, runTriggers]);

  const move = useCallback(async (direction: Direction) => {
    if (dialog || choice || input || activeChallenge || busy.current || session.host.state.inputLocked) return;
    const map = courseRef.current.maps[mapIdRef.current];
    if (!map) return;
    const current = playerRef.current;
    const delta = DIRECTION_DELTAS[direction];
    const next: PlayerPosition = { x: current.x + delta.x, y: current.y + delta.y, direction };
    if (!canEnter(courseRef.current, map, next.x, next.y)) {
      setPlayer({ ...current, direction });
      return;
    }
    playerRef.current = next;
    setPlayer(next);
    await runTriggers(mapIdRef.current, next, current);
  }, [activeChallenge, choice, dialog, input, runTriggers, session]);

  const interact = useCallback(() => {
    if (dialog) { dialog.resolve(); return; }
    if (choice || input || activeChallenge || busy.current) return;
    const map = courseRef.current.maps[mapIdRef.current];
    if (!map) return;
    for (const object of candidatesFor("action", map, playerRef.current)) {
      const event = courseRef.current.events.find((item) => item.id === object.eventId);
      if (event) void run(event, { kind: "action", object, current: playerRef.current });
    }
  }, [activeChallenge, choice, dialog, input, run]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (activeChallengeRef.current) return;
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)));
      if (typing && !input) return;
      const key = event.key.toLowerCase();
      const vectors: Record<string, Direction> = {
        arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right", w: "up", s: "down", a: "left", d: "right",
      };
      if (dialog && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        dialog.resolve();
        return;
      }
      if (dialog || choice || input) {
        if (vectors[key] || key === "r") { event.preventDefault(); }
        return;
      }
      if (vectors[key]) { event.preventDefault(); void move(vectors[key]); return; }
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); interact(); return; }
      if (key === "r") { event.preventDefault(); reset(); }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [dialog, choice, input, interact, move, reset]);

  const map = course.maps[mapId] ?? course.maps[resolveMapId(course, course.project.start.mapId)];
  useEffect(() => {
    if (map && canvasRef.current) paint(canvasRef.current, course, map, images.current, player);
  }, [course, imagesVersion, map, player]);
  if (!map) return null;
  const width = map.width * map.tileWidth;
  const height = map.height * map.tileHeight;

  return (
    <div
      className="rpgjs-player"
      data-testid="rpgjs-player"
      data-map-id={map.id}
      data-player-x={player.x}
      data-player-y={player.y}
      data-player-direction={player.direction}
      tabIndex={0}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => event.currentTarget.focus()}
    >
      <div className="rpgjs-player-stage">
        <div className="rpgjs-player-canvas-scroll" data-testid="rpgjs-player-canvas-scroll">
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            className="rpgjs-player-canvas"
            data-testid="rpgjs-player-canvas"
            aria-label={map.name}
          />
          <div className="sr-only" data-testid="rpgjs-player-position">
            {player.x},{player.y},{player.direction}
          </div>
        </div>
        <p className="rpgjs-player-hint" data-testid="rpgjs-player-hint">{t("rpgjsPlayer.hint")}</p>
        <PromptBar dialog={dialog} choice={choice} input={input} labels={labels} />
        {notices.length > 0 && (
          <ul className="rpgjs-player-notices" data-testid="rpgjs-player-notices">
            {notices.map((notice, index) => <li key={`${index}-${notice}`}>{notice}</li>)}
          </ul>
        )}
      </div>
      {activeChallenge && (
        <ChallengeOverlay
          challenge={activeChallenge.challenge}
          judge={activeChallenge.judge}
          onFinish={finishChallenge}
        />
      )}
    </div>
  );
}
