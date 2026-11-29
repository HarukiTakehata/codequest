---
title: Free mode
sidebar_position: 8
description: Choose a language, run code, define tests, and save per-language drafts.
---

# Free mode

Free mode is independent of the story: choose a language, write code, define tests, run or judge them, and keep drafts under your account.

## Workflow

1. **Language**: choose JavaScript, Python, Java, C/C++, or Shell.
2. **Run and submit**: Run shows stdout, stderr, and diagnostics; Submit judges each test case in order.
3. **Test cases**: set stdin, expected output, and comparison mode: `eol` (ignore trailing whitespace and final newline), `exact`, `ws`, `regex-line`, or `numeric-tol`.
4. **Drafts**: code, stdin, and test cases are stored per language, so switching languages does not overwrite another draft.
5. **Shell**: Run and test cases share one persistent container. Reset closes the old session and starts a new one.

## Example

```text
stdin: 2 3
expected: 5
mode: eol
```

Shell exploration and automated judging share the [Container Shell](./container.md) runtime. First load downloads the selected artifact, and containers have no outbound network by default.
