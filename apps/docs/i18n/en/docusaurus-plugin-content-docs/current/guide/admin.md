---
title: Admin panel
sidebar_position: 3
description: Issue accounts, manage users and courses, and review audit records.
---

# Admin panel

`/admin/` is the teacher and administrator workspace. Students do not see its link; it appears only for roles with management access.

## Overview and issuance

1. **Overview**: user and course counts, issuance status, recent batches, and an issuance shortcut.
2. **Batch issuance**: upload, drag, or paste CSV with `username,email,display_name,password`. Username is required and unique; email is optional; an empty display name falls back to the username; an empty password generates a one-time temporary password.
3. **Preview**: check row counts and email conflicts before confirming. Each batch atomically creates 1–500 accounts.
4. **Claiming**: claim links expire after 24 hours and work once. Claiming clears plaintext CSV; unclaimed batches can be revoked, and expired or revoked plaintext is purged on a schedule.

## Accounts, courses, and audit

- Search and filter students, teachers, and administrators; edit display names, enable or disable accounts, change roles, and reset another administrator's temporary password. Teachers manage students only.
- Every change is audited, and at least one active administrator is always retained.
- Upload RPGJS (`project.json`) or classic (`classic/course.json`) packs, then manage versions and visibility. Legacy root `course.json/start.txt` packs return 422.
- Audit records cover issuance, account changes, resets, revocations, and publishing; only administrators can view them.
- Language and light/dark theme preferences are stored on the current device.

:::warning One-time credentials

Temporary passwords and claim links are shown once. Deliver them privately and never forward them publicly.

:::
