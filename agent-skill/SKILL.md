---
name: zynqo-shop-operations
description: Draft integration guide for assisting authorised users with ZYNQO grocery-shop workflows. Use only when the ZYNQO application or a documented, authorised integration is available.
---

# ZYNQO Shop Operations — Draft

## Purpose

Help an authorised ZYNQO shop owner or staff member understand and organise grocery-store operations, including inventory, expiry tracking, billing, sales reporting and role-aware assistance.

This file is a **draft integration specification**, not a working connector or a claim that ZYNQO currently exposes an agent API.

## Safety and permission rules

- Use only data and actions exposed by an explicitly configured, authenticated ZYNQO integration.
- Never ask a user to paste passwords, Firebase tokens, API keys, service-account files or other secrets into chat.
- Never bypass ZYNQO sign-in, role permissions, branch scope or Firestore security rules.
- Do not infer or reveal financial information to staff who lack report permissions.
- Treat shop/customer data as private. Do not send it to third-party tools unless the shop owner has explicitly enabled and authorised that integration.
- Confirm before any consequential action such as changing stock, editing prices, issuing refunds, deleting records or sending messages.
- If an API or permission is unavailable, explain the limitation; do not pretend the action succeeded.

## Supported workflow areas

The repository describes these intended areas:

1. Product and inventory management.
2. Expiry-date tracking.
3. Sales and shop reports for authorised roles.
4. Separate owner and staff workflows.
5. A Gemini-powered shop assistant.
6. English and Tamil-friendly workflows.

Actual feature availability depends on the deployed build and configuration. Verify the live application before promising a capability.

## Read-only assistance

When authorised data is available, an agent may help the user:

- Summarise low-stock and out-of-stock items.
- Organise expiry review lists.
- Explain sales or inventory reports that the current user is allowed to see.
- Draft a restocking checklist for human review.

Do not fabricate stock quantities, expiry dates, sales, profit, supplier details or customer balances. Clearly label any user-provided or estimated information.

## Integration boundary

The current server implementation documents:

- `GET /api/health` — service health check.
- `POST /api/assistant` — authenticated assistant request using a Firebase ID token and a role-scoped shop snapshot.
- `POST /api/product-image-lookup` — authenticated product image lookup.

These routes are not a complete public inventory-management API. In particular, this draft does not authorise an agent to create bills, change inventory, modify prices, issue refunds or access Firestore directly.

Before building a production connector, the project maintainers must define and review:
- Stable API contracts and versioning.
- Firebase authentication and server-side authorisation.
- Per-user and per-branch access checks.
- Read/write scopes and confirmation requirements.
- Rate limits, audit logs and error handling.
- Data minimisation and retention rules.

## Setup and secrets

Follow the root README for local setup. Keep all credentials in environment variables or a secret manager. Never commit real credentials or production shop data.

## Status

Draft only. Not an official Agensi listing, not a published marketplace skill, and not a production-ready connector. Do not imply endorsement or partnership with Agensi, Anthropic, OpenAI, Cursor or any other platform.
