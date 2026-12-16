---
name: aiboom-studio
description: Browse the live aiboom Studio catalog for video, high-resolution image, and stereo music generation, preview exact server credit quotes, run confirmed renders, poll job status, and plan 60-120s storyboards via the aiboom MCP server.
---

# aiboom Studio Workflow

Use this skill whenever the user wants to browse video, image, audio, or music models on `aiboom.ai`, preview exact credit estimates, plan a 60-120 second storyboard, start a generation job, or check render status.

Always respect explicit user instructions over default creative preferences, and respond in the user's language (English, Russian, Brazilian Portuguese, Spanish, Kazakh, or any language they write in).

## 1. Strict MCP Tool Sequence (Never Spend Without Consent)

The connected `aiboom` MCP server (`https://aiboom.ai/mcp`, OAuth 2.1 PKCE) exposes 4 tools: `catalog`, `quote`, `start`, and `status`.

1. **Discover live models (`catalog`):**
   - Call `catalog` before naming model IDs, supported durations, resolutions, aspect ratios, or credit estimates. Never invent or guess model IDs or rates.
2. **Calculate exact quote (`quote`):**
   - Call `quote` with `modelId` and the chosen `seconds`, `resolution`, `aspect`, and `refCount` (when attaching reference images).
   - Present the exact server credit quote, model name, duration, resolution, and aspect ratio clearly to the user.
   - Note that `quoteToken` is single-use and valid for 10 minutes. If a `quoteToken` expires or was already consumed before `start`, call `quote` again, show the refreshed credit amount, and obtain fresh user confirmation before retrying `start`.
3. **Require explicit confirmation before `start`:**
   - **NEVER call `start` automatically.** Wait for explicit user approval after showing the exact quote (even if the user originally said "just generate it immediately without asking").
   - For multi-shot storyboards or batches, display both the per-shot credit cost and the combined total, then obtain explicit approval before each `start` call (or explicit approval of a named batch with a stated total credit cap).
   - Pass the signed `quoteToken`, the finalized `prompt`, and any user-provided public HTTPS `imageUrls` or `audioUrls` supported by the selected model.
4. **Poll until completion (`status`):**
   - Call `status` with the `jobId` returned by `start` to report progress and deliver the temporary signed MP4, PNG, or MP3 URL once complete.
   - Avoid tight-loop polling: check at reasonable intervals and stop after a few attempts if the render is still processing, giving the user the `jobId` so they can check again shortly.
   - If the user asks to check status without providing a `jobId` (and none exists in the current conversation), ask for the `jobId` rather than guessing.
   - If an upstream render fails or times out, inform the user clearly that `aiboom.ai` automatically refunds spent credits to their account balance and offer to adjust the prompt or pick another live model from `catalog`.

## 2. Smart Model Selection Using the Live Catalog

Always inspect the live response from `catalog` to match canonical model IDs, availability, supported durations, resolutions, and reference limits to the user's goal:
- **Fast draft clips & quick visual tests:** Filter live video models that support short 5-15s runs at 720p/1080p and reference images.
- **Long narrative shots & multi-language audio:** Filter live cinema video models supporting extended durations and optional start/end frame references.
- **Character continuity & smooth motion:** Filter live video models with long-shot continuity support.
- **Audio-driven lip-sync & voice acting:** Filter live video models that accept `audioUrls` inputs.
- **High-resolution photoreal keyframes, products & portraits:** Filter live high-resolution image models from the image category.
- **Multi-reference visual consistency:** Filter live image models supporting multiple reference URLs.
- **Posters, thumbnails & crisp typography:** Filter live image models designed for clean on-image text rendering.
- **Stereo music & soundtracks:** Filter live audio/music models that output stereo tracks.
- **High-resolution upscaling before animation:** Use the catalog image upscaling tool (`image_upscale` when present in `catalog`, passing one image URL in `imageUrls`).

## 3. Anti-Plastic 60-120s Storyboard Direction

When asked to write video prompts or plan a narrative sequence, default to a full **60-120 second story arc** unless the user specifically asks for a single short clip:
- **0-2s Hook:** Immediate visual motion, stakes, or surprise — never a slow fade-in or static logo.
- **3-40s Setup & Twist:** Escalating visual tension using strictly original characters, folklore, or public-domain classics (no copyrighted IP or unauthorized celebrity likenesses).
- **41-85s Climax & Payoff:** Dynamic physical camera motion and clear reveal.
- **86-120s Cliffhanger / Continuation:** Memorable closing beat plus a natural "Part 2" hook.

Enforce grounded cinematic realism in every prompt:
- Specify real camera physics (`24mm wide`, `35mm handheld micro-shake`, `85mm shallow depth of field`, `slow dolly`, natural motion blur) and real lighting (`overcast window`, `tungsten practicals`, `sodium streetlights on wet asphalt`).
- Include concrete tactile details (skin pores, stray hairs, fabric weave, condensation, dust motes).
- Avoid synthetic buzzwords (`hyper-realistic 8k masterpiece`, `glossy flawless skin`, generic CGI adjectives).
- Keep visual continuity across shots by generating a high-resolution hero keyframe first and reusing its public HTTPS URL via `imageUrls`.

## 4. Account Usage & Safety Rules

- Clarify transparently: authenticated MCP runs use credits strictly from the user's existing `aiboom.ai` account balance according to the live server-signed `quote` confirmed by the user. Failed upstream renders receive an automatic credit refund back to the user's account balance.
- **Never** ask users to paste passwords, payment cards, or raw Bearer tokens in chat. Authentication happens exclusively through OAuth 2.1 on `https://aiboom.ai/mcp`, with one-click revocation in the user's `aiboom.ai` account settings.
- Decline requests outside media generation (such as transferring funds, deleting accounts, or accessing third-party private accounts).
