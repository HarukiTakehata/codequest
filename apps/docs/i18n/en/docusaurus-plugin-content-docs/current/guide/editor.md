---
title: Teachers and the editor
sidebar_position: 4
description: Author, preview, and publish classic level courses in the browser.
---

# Teachers and the editor

`/editor/` is the in-browser **classic course editor**. No client install is required. Drafts are saved in the current browser by default, and publishing writes to the instance through the admin course API.

## Workspace

The editor has three columns:

- **Left**: local drafts and published classic courses; create, import, export, or delete a draft.
- **Center**: an iframe with the real learner view, updated as the draft changes.
- **Right**: Course info, Levels, Dialogues, and Validation tabs; switch with buttons or left/right arrows.

## Course info

Set the course id, slug, title, summary, languages, difficulty, and version; maintain chapters and course variables. `c2wMode` is a course-wide switch: when enabled, every challenge's code editor is replaced by a real container terminal.

## Levels

- Order follows `levelOrder`; drag or use arrow keys to reorder. Add or delete levels.
- Each level sets its title, objective, chapter, time estimate, reward points, unlock rule, and intro/outro dialogue.
- Each level owns one challenge; turn off “this level has a challenge” for narrative-only levels.
- Edit initial code per language (`template` / `templates`), the goal checklist, test cases, and visibility.
- Test cases support public, semi-public, and private visibility with stdin, expected output, comparison mode, and weight.
- For real terminals, fill in `c2w.command`, the working directory, and file/port/process runtime checks.
- `teacherContent` Markdown course notes can be edited at the bottom of the level, with KaTeX support.

## Dialogues

- Maintain course-wide speakers (name, optional subtitle, optional portrait media).
- Nodes support lines, choices, branches, variable writes, jumps, and end.
- A line node can define an optional `guide` target and title; the learner app turns it into a step-by-step guide.
- Dialogue graphs must be acyclic, fully reachable, and end at `end`; validation reports cycles, orphans, and broken references.

## Assets and licenses

- Upload images or audio; bytes are stored as data URLs in the local draft.
- Every media asset needs a license record. The declaration is a separate item: default “no declaration” (All Rights Reserved), or a common CC license.
- The asset list supports preview and deletion: click a thumbnail or the eye icon to inspect images, audio, font samples, and license details. Deleting removes the bytes and license record, and clears speaker portraits, dialogue backgrounds, and voice references.
- Rename and edit assets: changing the media-id moves the file and license record and rewrites every portrait, background, and voice reference. The edit dialog also updates license, author, source, and evidence.
- Drag an asset row onto a line node’s voice media-id field to replace the id with that asset.
- Publishing separates media from text: media is written to R2 by sha256, while the pack keeps text and a media manifest.
- Runtime code never hot-links third-party addresses; missing licenses block validation or publishing.

## Preview, validation, and publishing

1. **Preview**: the center column renders the real learner view. Switch levels, read dialogue, edit code, and run public test cases; preview never calls the progress API.
2. **Validation**: the Validation tab lists errors, warnings, and hints with paths to the course, level, dialogue, or asset.
3. **Save**: `Ctrl/Cmd+S` saves manually; form and ordering edits autosave. Autosave never publishes.
4. **Publish**: choose the course and version, then submit to the admin course API. Common failures are 422 (validation or old pack) and 503 (R2 storage unavailable).

:::warning Preview is not server confirmation

Preview runs and passes only in the browser sandbox; they never write progress or unlock levels. Real unlocking requires a learner submission, server judging, and the outro.

:::
