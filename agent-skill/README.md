# Agent integration preparation

This branch contains a draft agent-skill specification for evaluating possible AI-agent integration with ZYNQO.

## Files

- `SKILL.md` — draft skill instructions and safety boundaries.

## Important status

This is documentation only. It does not add an agent API, marketplace listing, payment integration or external data-tool integration. The existing ZYNQO application and the `main` branch are unchanged.

The current server exposes a health route, an authenticated Gemini assistant route, and an authenticated product-image lookup route. It does not currently expose a complete public API for inventory, billing, sales or stock mutations. Do not advertise those operations as agent-callable until reviewed, implemented and tested.

Before any commercial distribution, all project contributors must agree in writing on ownership, licensing, revenue sharing and permission to distribute derivative work. Do not upload secrets or production shop/customer data.
