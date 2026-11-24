---
title: Container Shell
sidebar_position: 9
description: Use real Shell, C/C++, Java, Python, and JavaScript containers in the browser.
---

# Container Shell

Container Shell provides five Alpine development environments—Shell, C/C++, Java, Python, and JavaScript—through container2wasm in the browser. xterm transports bytes; commands execute in the container's real Shell.

## Enter, switch, and exit

1. Open it from the course library or the Shell tab in Free mode. Signed-out `/container` visits go to sign-in first.
2. The header selector switches environments. First use or an environment change downloads its runtime artifact.
3. Reset closes the current session and starts a fresh container with empty files and history; exit closes the session.
4. Every environment includes git/vim/nano. Shell also has procps/iproute; C/C++ has compilers and GDB; Java has OpenJDK 21.

## Files and judging

- Write files, then read, transform, or inspect them with Shell scripts.
- Shell script cases and file checks run in the same real session; stdin and preset files are written into the container.
- Automated runs use separate temporary directories, serial execution, independent timeouts, and a 1 MiB output cap.
- `file-exists` and `command-stdout` use Shell probes inside the container, not simulated frontend state.

## Network, cache, and size

- Containers have no outbound network or access to local ports.
- SharedArrayBuffer and WasmGC require COOP/COEP isolation headers and a current browser.
- Compressed artifacts are SHA-256 verified before Cache API storage; first download shows progress.
- The current pure WASI container has no PTY resize channel. The grid stays fixed after window resize; restart for a new size.

:::warning Artifacts are instance-provided

The deployer builds and uploads artifacts to R2. The learner app never hot-links runtimes from a third-party CDN. Missing artifacts show an unavailable-environment message.

:::
