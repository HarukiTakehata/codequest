---
title: Publishing
sidebar_position: 8
description: Preflight, build, publish, and common release errors.
---

# Publishing

The publish dialog separates preflight, build, and publish into three steps.

## Three steps

1. **Preflight**: validate the draft and show counts. Fix errors before reviewing hints that affect the course.
2. **Build**: generate text files and a media plan, checking tiles, audio, events, and license references.
3. **Publish**: choose a course id and `x.y.z` version. The id cannot change later, and draft replacement is recorded as `replaceDraft`.

## Common errors

- **422**: validation failed, fields are missing, or the pack is legacy.
- **503**: R2 is unavailable. Publishing requires `CQ_CONTENT` and `CQ_SEALED`; it never downgrades sealed data to the public bucket.

:::warning Sealed and remote boundaries

Sealed hidden judges stay on the server, and remote publishing is not yet verified end to end. After publishing, sign in as a learner and check version, visibility, and the actual challenge flow.

:::

Back to the [editor overview](../guide/editor.md).
