---
title: Frequently asked questions
sidebar_position: 12
description: Troubleshoot assets, publishing, isolation, preferences, and runtime artifacts.
---

# Frequently asked questions

## Editor assets are missing?

An unavailable media index falls back to the built-in placeholder palette without third-party requests. To use licensed media, configure the index and provide author, source, and a valid license.

## Publishing returns 503?

R2 storage is unconfigured or unavailable. Ask the deployer to configure `CQ_CONTENT` and `CQ_SEALED`, then retry. Sealed judges are never downgraded into the public bucket.

## An old pack returns 422?

Only `classic/course.json` packs are accepted. Root `course.json`, `start.txt`, WebGAL scripts, and RPGJS `project.json` packs have been removed; republish in the classic format.

## Cross-origin isolation fails?

Check COOP/COEP response headers and browser support for SharedArrayBuffer and WasmGC. Use a current browser or ask the deployer to fix the headers.

## Theme or language keeps resetting?

Preferences are stored on this device. Changing browsers or clearing site data requires setting them again.

## A container artifact is unavailable?

Ask the deployer to build and upload it. The learner app never hot-links runtimes. Artifacts are large, so first load includes download, decompression, and container startup.

## The next classic level is still locked?

Local success is not server confirmation. Submission must pass the server judge and the outro must finish; offline work may remain “pending sync.”
