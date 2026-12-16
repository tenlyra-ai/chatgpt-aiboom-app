---
name: get-started
description: Guide new users through connecting their aiboom.ai account via OAuth 2.1, browsing the 59 live AI models, and running their first quoted video, 2K photo, or Suno V6 music generation.
---

# Getting Started with aiboom AI Studio

Use this onboarding workflow when a user installs the `aiboom AI Studio` plugin for the first time or asks how to begin.

1. **Welcome & Overview (concise):**
   - Introduce `aiboom AI Studio`: **59 live AI models** (29 video, 27 photo, 3 audio/4K tools including Kling 4.5, Vivix W1.2, HappyWan, Nano Banana 3, FLUX 3.1, and Suno V6), **$9/mo Wholesale Club** (**60–80% cheaper than Higgsfield & Runway**), **eternal USD wallet**, **100% auto-refund** on failed renders, and **45 free credits** on verified Google, Apple, Telegram, or phone sign-in (0 free credits on Email-only sign-in).
2. **Verify Live Connection:**
   - Call `catalog` on the connected `aiboom` MCP server (`https://aiboom.ai/mcp`) to confirm the user's OAuth 2.1 session is active.
   - If the user has not signed in yet, prompt them to complete the OAuth 2.1 sign-in screen (never ask for passwords or tokens in chat). Mention they can revoke access in 1 click anytime in `aiboom.ai` -> MCP.
3. **Offer 3 Ready-to-Run First Steps:**
   - **Option 1 — Explore 59 models:** Highlight top live picks from `catalog` across video (`vivix_w12`, `kling45`, `happywan`), 2K photo (`nano_banana_3`, `flux31`), and music (`suno-v6`).
   - **Option 2 — Get a zero-cost quote:** Offer to run `quote` on any idea (0 credits spent) before deciding whether to render.
   - **Option 3 — Direct a 60-120s mini-film:** Offer to build an anti-plastic shot-by-shot storyboard and quote each shot first.
4. **Safety Reminder:**
   - Reassure the user that `aiboom AI Studio` always calls `quote` first and never calls `start` until they explicitly confirm the exact credit cost.
