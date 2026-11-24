---
title: Not yet shipped and boundaries
sidebar_position: 13
description: Classic release-line boundaries, unimplemented capabilities, and safety limits.
---

# Not yet shipped and boundaries

The following capabilities are not shipped or are still being verified. Treat this page as authoritative when a preview looks more complete than the real feature.

1. The main release line contains classic level courses only. RPGJS story courses, map editing, and Durable Object rooms continue on the `dev` branch and are not part of this product.
2. Remote publishing is not verified end to end in production. Local build, validation, and same-origin editor publishing are implemented.
3. Classic sealed cases hide expected output, weights, and names, not their public input corpus. Unseen-input black-box cases are outside the current execution protocol.
4. The classic editor edits level courses only; it does not provide maps, tiles, collision, event blocks, or RPGJS asset management.
5. Background music is still a design proposal and is not enabled by default; audio uses only licensed media inside the pack.
6. M7 achievements, statistics, and anti-cheat replay have not started; general JS/TS IntelliSense and Python completion are not connected.
7. Containers do not support in-session PTY resizing; restart to change the grid.
8. Containers are offline by default. Only Inspector sessions use the in-browser virtual network, and there is no public egress.

:::warning Placeholders are not results

Do not treat preview output as a real verdict or completed progress, and do not treat local success as server confirmation.

:::
