---
title: Classic level challenges
sidebar_position: 6
description: Level selection, dialogue, and the judging workbench in classic courses.
---

# Classic level challenges

Classic is a distinct course type organized around chapters and levels. It does not load a map engine, Canvas stage, or real-time rooms. The learning experience has three parts: **level selection, dialogue, and the judging workbench**.

## Level selection

- Chapters show each level's title, objective, language, time, reward, and state.
- New learners usually start with only the first level unlocked. The next level unlocks only after server-side judging and outro completion.
- Completed levels can be practiced again without repeating first-completion rewards or relocking later levels.
- Locked deep links explain why access is denied and cannot bypass the rules.
- A level can define `teacherContent` Markdown course notes, shown between the level brief and the dialogue/judge area; edit it at the bottom of the Levels tab.

## Dialogue

- A level may have intro and outro dialogue rendered as ordinary web text.
- Enter/Space completes a line or continues; Skip never chooses an option for you; number keys select visible choices.
- The server validates branches and variables by replaying the dialogue trace. Clients cannot submit `variables`, `points`, or `passed`.
- Replaying dialogue after completion does not repeat rewards.

## Judging workbench

1. Read the prompt, edit the template, and provide stdin.
2. **Run** executes only fully public test cases in browser Workers/WASM; Shell scripts use a persistent real container.
3. **Test-case cards** follow their visibility: fully public shows input, expected output, and results; semi-public shows only the title and pass status; private shows only the group pass rate.
4. **Submit** sends each test case's output and a code hash to the Worker. The Worker evaluates with the complete expected data and the same pure TypeScript judge.
5. Local success is shown as “pending sync” until the server confirms it and does not unlock the next level.
6. After a pass, the outro plays and completion, first rewards, and unlocks commit together.

## Markdown and mathematical formulas

Classic prompts support Markdown, with mathematical formulas rendered by KaTeX. Use `$...$` or `\(...\)` for inline formulas and `$$...$$` or `\[...\]` for display formulas.

For example, the Pythagorean theorem can be written as $a^2+b^2=c^2$, and a fraction can be displayed on its own:

$$
\frac{a}{b}
$$

:::note First-release scope

Classic reuses the JavaScript, Python, Java, C/C++, and Shell runtimes, and test cases use OI stdio judging; Shell script challenges use `mode: "term", termMode: "script"`, while `term/explore` is not supported. When a real terminal is needed, enable the course-level `c2wMode`; the learner code editor is then replaced by a container2wasm terminal. Terminal mode keeps stdin/stdout test-case judging and combines it with Container Net Inspector runtime checks; for example, a challenge may require both \"the console prints 200 OK\" and \"port 8080 is listening\". A challenge specifies the argv executed for each test case in `c2w.command` and declares file/port/process conditions in `c2w.runtimeChecks`; both sides must pass. The editor can author classic courses directly: each level owns one challenge, and teachers edit fully public, semi-public, and private test cases in the level panel without binding a judge file.

:::

See [course pack format](./course-format.md) for authors.
