---
title: Instance setup (administrator)
sidebar_position: 2
description: Initialize an empty instance and create its first administrator.
---

# Instance setup (administrator)

`/setup` is the only initialization entry for an empty instance. Once users exist, another setup attempt is refused. The deployer must configure `TOKEN_PEPPER` in the deployment environment, never on a public page or in a repository.

## Required information

1. **Instance**: choose a display name (CodeQuest by default). It appears in the page title and header.
2. **Administrator**: provide a username, optional email and display name, and a password of at least 10 characters. The first administrator cannot be created through batch issuance.
3. **Course pack**: the initialization API accepts an optional RPGJS (`project.json + TMX/TSX`) or classic (`classic/course.json`) pack. The visible wizard covers instance, administrator, and review; a pack can also be uploaded later in the admin panel.
4. **Review**: confirm the details before submitting. Settings, administrator, audit entry, and session are committed together.

:::warning Keep credentials private

Never paste `TOKEN_PEPPER`, session cookies, or one-time claim links into documentation, chats, or public repositories.

:::
