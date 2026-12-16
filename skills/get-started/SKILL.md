---
name: get-started
description: Guide new users through connecting their aiboom.ai account via OAuth 2.1, browsing the live aiboom Studio catalog, and running their first quoted video, high-resolution image, or stereo music render.
---

# Getting Started with aiboom Studio

Use this onboarding workflow when a user installs the `aiboom Studio` plugin for the first time or asks how to begin.

1. **Welcome & Overview (concise):**
   - Introduce `aiboom Studio`: unified live catalog on `aiboom.ai` for video generation, high-resolution images, stereo music, audio tools, and image upscaling — featuring exact server-calculated credit estimates before execution, job status polling for signed media links, and automatic credit refunds on failed renders.
2. **Verify Live Connection:**
   - Call `catalog` on the connected `aiboom` MCP server (`https://aiboom.ai/mcp`) to confirm the user's OAuth 2.1 session is active.
   - If the user has not signed in yet, prompt them to complete the OAuth 2.1 sign-in screen (never ask for passwords or tokens in chat). Mention they can revoke access in one click anytime in `aiboom.ai` account settings.
3. **Offer 3 Ready-to-Run First Steps:**
   - **Option 1 — Explore the live catalog:** Inspect current video, high-resolution image, and stereo music models from `catalog` with supported durations and resolutions.
   - **Option 2 — Preview a credit quote:** Run `quote` on any creative idea without spending credits before deciding whether to render.
   - **Option 3 — Plan a 60-120s storyboard:** Build a grounded shot-by-shot storyboard and preview exact credit quotes for each shot first.
4. **Safety Reminder:**
   - Reassure the user that `aiboom Studio` always calls `quote` first and never calls `start` until they explicitly confirm the exact credit estimate.
