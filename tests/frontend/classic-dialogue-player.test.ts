import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClassicDialoguePlayer } from "../../packages/classic-dialogue-ui/src/ClassicDialoguePlayer";

const labels = {
  dialogue: "对话",
  dialogueMode: "对话播放模式",
  manual: "手动",
  auto: "自动",
  skip: "跳过",
  next: "继续",
  manualHint: "继续",
  choice: "选项",
  replayVoice: "重播语音",
};

function renderPlayer(portraitMediaId?: string, fixed = true) {
  return renderToStaticMarkup(createElement(ClassicDialoguePlayer, {
    dialogue: {
      id: "d1",
      title: "开场",
      startNodeId: "n1",
      typewriter: { enabled: false, charsPerSecond: 30, autoAdvanceMs: 1200 },
      nodes: [{ id: "n1", type: "line", speakerId: "mentor", text: "你好", next: "n2" }, { id: "n2", type: "end" }],
    },
    speakers: [{ id: "mentor", name: "导师", portraitMediaId }],
    variables: {},
    onComplete: () => undefined,
    portraitCandidates: (mediaId) => mediaId ? [`/media/${mediaId}.png`] : [],
    voiceCandidates: () => [],
    labels,
    fixed,
    testId: "player-frame",
  }));
}

describe("shared classic dialogue player", () => {
  it("renders a fixed top-left portrait frame without an in-player toolbar", () => {
    const html = renderPlayer("mentor");
    expect(html).toContain('class="classic-dialogue"');
    expect(html).not.toContain('class="classic-dialogue-head"');
    expect(html).not.toContain('class="classic-dialogue-actions"');
    expect(html).toContain('data-variant="portrait"');
    expect(html).toContain('data-fixed-placement="top-left"');
    expect(html).toContain('data-testid="player-frame-placeholder"');
  });

  it("renders a fixed mid-top plain frame when portrait is absent", () => {
    const html = renderPlayer();
    expect(html).not.toContain('class="classic-dialogue-head"');
    expect(html).toContain('data-variant="plain"');
    expect(html).toContain('data-fixed-placement="mid-top"');
    expect(html).toContain('data-placement="mid-top"');
  });

  it("keeps the aria-live transcript visually hidden so text never repeats", () => {
    const html = renderPlayer();
    expect(html).toContain('class="classic-dialogue-live"');
    expect(html).not.toContain('class="sr-only"');
    const css = readFileSync(new URL("../../packages/classic-dialogue-ui/src/styles.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.classic-dialogue-live\s*\{[^}]*clip:\s*rect\(0,\s*0,\s*0,\s*0\)/s);
  });

  it("can render inline without a fixed placement or placeholder", () => {
    const html = renderPlayer(undefined, false);
    expect(html).not.toContain("data-fixed-placement");
    expect(html).not.toContain("player-frame-placeholder");
    expect(html).toContain('data-testid="player-frame"');
  });

  it("puts a replay button before the line text and never exposes the media id", () => {
    const html = renderToStaticMarkup(createElement(ClassicDialoguePlayer, {
      dialogue: {
        id: "d1",
        title: "开场",
        startNodeId: "n1",
        typewriter: { enabled: false, charsPerSecond: 30, autoAdvanceMs: 1200 },
        nodes: [{ id: "n1", type: "line", text: "你好", voiceMediaId: "voice/intro", next: "n2" }, { id: "n2", type: "end" }],
      },
      speakers: [],
      variables: {},
      onComplete: () => undefined,
      portraitCandidates: () => [],
      voiceCandidates: (mediaId) => [`/media/${mediaId}.ogg`],
      labels,
    }));
    expect(html).toContain('class="classic-dialogue-voice-play"');
    expect(html).toContain('data-testid="classic-dialogue-replay"');
    expect(html).toContain('aria-label="重播语音"');
    expect(html).not.toContain('class="classic-dialogue-voice"');
    expect(html).not.toContain("voice/intro");
    expect(html.indexOf("classic-dialogue-voice-play")).toBeLessThan(html.indexOf("classic-dialogue-text"));
  });

  it("keeps line narration independent from the hidden guide frame", () => {
    const source = readFileSync(new URL("../../packages/classic-dialogue-ui/src/ClassicDialoguePlayer.tsx", import.meta.url), "utf8");
    const start = source.indexOf("const url = voices[voiceIdx];");
    const end = source.indexOf("}, [node?.id, voices, voiceIdx, voiceAttempt]);", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const voiceEffect = source.slice(start, end);
    expect(voiceEffect).not.toContain("hideFrame");
    expect(voiceEffect).toContain("audio.play()");
  });

  it("replaces the dialogue frame with the in-flow placeholder while a guide is active", () => {
    const html = renderToStaticMarkup(createElement(ClassicDialoguePlayer, {
      dialogue: {
        id: "d1",
        title: "开场",
        startNodeId: "n1",
        typewriter: { enabled: false, charsPerSecond: 30, autoAdvanceMs: 1200 },
        nodes: [{ id: "n1", type: "line", text: "引导台词", next: "n2" }, { id: "n2", type: "end" }],
      },
      speakers: [],
      variables: {},
      onComplete: () => undefined,
      portraitCandidates: () => [],
      voiceCandidates: () => [],
      labels,
      hideFrame: true,
      placeholder: createElement("section", { "data-testid": "guide-target" }, "判题区"),
    }));
    expect(html).not.toContain('class="classic-dialogue"');
    expect(html).not.toContain("引导台词");
    expect(html).toContain('data-testid="guide-target"');
  });
});
