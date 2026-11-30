---
title: Classic level challenges
sidebar_position: 6
description: Level selection, dialogue, and the judging workbench in classic courses.
---

# Classic level challenges

Classic is a distinct course type organized around chapters and levels. It does not load RPGJS, Canvas maps, or Durable Object rooms. The learning experience has three parts: **level selection, dialogue, and the judging workbench**.

## Level selection

- Chapters show each level's title, objective, language, time, reward, and state.
- New learners usually start with only the first level unlocked. The next level unlocks only after server-side judging and outro completion.
- Completed levels can be practiced again without repeating first-completion rewards or relocking later levels.
- Locked deep links explain why access is denied and cannot bypass the rules.

## Dialogue

- A level may have intro and outro dialogue rendered as ordinary web text.
- Enter/Space completes a line or continues; Skip never chooses an option for you; number keys select visible choices.
- The server validates branches and variables by replaying the dialogue trace. Clients cannot submit `variables`, `points`, or `passed`.
- Replaying dialogue after completion does not repeat rewards.

## Judging workbench

1. Read the prompt, edit the template, and provide stdin.
2. **Run** uses public cases in browser Workers/WASM; Shell scripts use a persistent real container.
3. **Submit** sends public-case outputs and a code hash to the Worker. The same pure TypeScript judge evaluates public and sealed configurations.
4. Local success is shown as “pending sync” until the server confirms it and does not unlock the next level.
5. After a pass, the outro plays and completion, first rewards, and unlocks commit together.

## Markdown and mathematical formulas

Classic prompts support Markdown, with mathematical formulas rendered by KaTeX. Use `$...$` or `\(...\)` for inline formulas and `$$...$$` or `\[...\]` for display formulas.

For example, the Pythagorean theorem can be written as $a^2+b^2=c^2$, and a fraction can be displayed on its own:

$$
\frac{a}{b}
$$

:::note First-release scope

Classic reuses JavaScript, Python, Java, C/C++, and Shell runtimes but accepts only OI stdio judges. `term/explore` and RPGJS `kind: "script"` judges are not supported. The map editor does not yet author classic courses; validate pack files and upload them through the admin panel.

:::

See [course pack format](./course-format.md) for authors.
