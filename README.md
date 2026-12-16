# aiboom AI Studio — Official ChatGPT & Codex Plugin ZIP Package (2026)

Official **2026 ChatGPT & Codex Plugin ZIP package** (**Agent Plugins 1.0** `plugin.json` + `mcp.json` + `skills/`), pointing directly to our live remote Streamable HTTP OAuth 2.1 MCP server at **`https://aiboom.ai/mcp`**, plus legacy OpenAPI 3.1 Action & thin Cloudflare Worker REST-over-MCP adapter for backwards compatibility.

Bring ChatGPT and Codex users straight into [**aiboom AI Studio**](https://aiboom.ai/?utm_source=chatgpt&utm_medium=github) — **59 live AI models** (`29` video, `27` photo, `3` audio/tools), anti-plastic 60–120s cinematic storyboards, exact server quotes, and the **`$9/mo` Wholesale Club** (**60–80% cheaper than Higgsfield & Runway**, eternal USD wallet, **100% auto-refund** on failed renders, **45 free credits** on Google/Apple/Telegram/phone sign-in; 0 free credits on Email-only sign-in).

> **Note on OpenAI 2026 Platform Transition:** OpenAI retired legacy Custom GPT creation (`chatgpt.com/gpts/editor`) in favor of the unified **ChatGPT & Codex Plugins Directory** (`chatgpt.com/plugins` / `platform.openai.com/plugins`) backed by portable Agent Plugins ZIP packages and remote Streamable HTTP MCP servers.

---

## Architecture: Verified Live Integration Paths

Every endpoint referenced in this repository is verified live on **`https://aiboom.ai`** — **zero invented endpoints**.

| Path | How It Connects | Auth | Infrastructure Cost | Best For |
|---|---|---|---|---|
| **1. Official 2026 ChatGPT & Codex Plugin ZIP** (`dist/chatgpt-aiboom-plugin.zip`) | Upload ZIP to `platform.openai.com/plugins` / `chatgpt.com/plugins` → `plugin.json` + `mcp.json` + `skills/` → `https://aiboom.ai/mcp` | **OAuth 2.1 + PKCE `S256` + DCR** (`/.well-known/oauth-authorization-server`) | **`$0`** (already live on `aiboom.ai`) | Public directory publication across ChatGPT & Codex with 4 live tools (`catalog`, `quote`, `start`, `status`), 2 skills, and EN/RU/PT/ES metadata |
| **2. Direct Custom MCP Server** (`https://aiboom.ai/mcp`) | `chatgpt.com/plugins` → `+` → **Add custom MCP server** → `https://aiboom.ai/mcp` | **OAuth 2.1 + PKCE `S256`** (1-click sign-in & revoke) | **`$0`** (already live on `aiboom.ai`) | Instant personal or workspace testing before public directory review completes |
| **3. Legacy OpenAPI 3.1 Action & Thin REST Adapter** (`openapi-aiboom-gpt.yaml`, `worker/`) | Public live REST endpoints (`catalog`, `quote`, `status`, `mcp/tools`) + optional Cloudflare Worker `REST ↔ MCP` proxy | None (public read-only) or Bearer (`mcp_...`) for adapter | **`$0`** | Backwards compatibility with existing REST clients or Cloudflare Workers free tier |

---

## Verified Live Endpoints on `https://aiboom.ai`

| Method & Endpoint | Status | Purpose |
|---|---|---|
| `POST /mcp` | Live (`401` + `WWW-Authenticate` without token; Streamable HTTP `2025-03-26`) | Authenticated JSON-RPC 2.0 MCP server exposing `catalog`, `quote`, `start`, `status` |
| `GET /mcp/tools` | Live `200 OK` (~4 KB) | Public MCP `2025-03-26` discovery metadata & input schemas for all 4 tools |
| `GET /.well-known/oauth-authorization-server` | Live `200 OK` | RFC 8414 OAuth 2.1 metadata (`authorize`, `token`, `register`, PKCE `S256`, scopes `read generate`) |
| `GET /.well-known/oauth-protected-resource` & `/mcp` | Live `200 OK` | RFC 9728 Protected Resource metadata for `https://aiboom.ai/mcp` |
| `GET /api/v2/wholesale/catalog` | Live `200 OK` (~39 KB) | All 59 models (`29` video, `27` photo, `3` audio/tools), plans, eternal USD wallet packs, competitor benchmarks |
| `POST /api/v2/wholesale/quote` | Live `200 OK` (<1 KB) | Authoritative live USD & credit quote for any model, duration, resolution, aspect ratio, ref count, or dubbing |
| `GET /api/v2/wholesale/status` | Live `200 OK` (~3.8 KB) | Live `$9/mo` Club & `$49/mo` Agency plans, welcome bonuses, `$15–$100` eternal USD wallet packs |
| `GET /privacy` & `GET /terms` | Live `200 OK` | Public Privacy Policy and Terms / Support pages required by OpenAI directory review |

> **Billing transparency:** `$9/mo` Wholesale Club USD rates apply in the `aiboom.ai` Web/App Studio (up to `$25/mo` Club / `$150/mo` Agency wholesale volume caps with automatic retail pay-as-you-go overflow). Authenticated MCP tool calls bill your aiboom account credit balance strictly by server-signed `quoteToken` — failed upstream renders auto-refund 100%.

---

## Repository Contents

```text
chatgpt-aiboom-app/
├── plugin.json                             # Agent Plugins 1.0 manifest + extensions.com.openai listing/review/i18n
├── mcp.json                                # Agent Plugins 1.0 remote Streamable HTTP OAuth 2.1 DCR config
├── skills/
│   ├── aiboom-studio/SKILL.md              # 59-model director & strict catalog->quote->confirm->start->status workflow
│   └── get-started/SKILL.md                # First-run onboarding skill referenced by onboardingSkill
├── assets/
│   ├── aiboom-rec-lens-512.png             # Official 512x512 REC Lens square icon (logo & composerIcon)
│   └── aiboom-rec-lens.svg                 # Official vector REC Lens source
├── scripts/
│   └── build-plugin-zip.mjs                # Deterministic zero-dep builder for dist/chatgpt-aiboom-plugin.zip
├── dist/
│   └── chatgpt-aiboom-plugin.zip           # Ready-to-upload OpenAI 2026 ChatGPT & Codex Plugin ZIP archive
├── CHATGPT_SETUP_CARD_RU.md                # Russian step-by-step guide for 2026 chatgpt.com/plugins ZIP upload
├── GPT_STORE_LISTING.md                    # Reference copy & conversation starters
├── gpt-instructions.md                     # Legacy Custom GPT prompt reference (<= 8,000 chars)
├── openapi-aiboom-gpt.yaml                 # Legacy public OpenAPI 3.1.0 schema (zero extra servers)
├── worker/
│   ├── src/index.js                        # Optional zero-dep Cloudflare Worker REST-over-MCP adapter
│   ├── openapi-aiboom-rest-adapter.yaml    # OpenAPI 3.1.0 schema for the thin REST adapter
│   ├── wrangler.toml
│   └── package.json
├── test/
│   ├── validate.test.mjs                   # Zero-dep schema, ZIP, brand-rule, logo, adapter & live smoke tests
│   └── yaml-lite.mjs                       # Pure-JS strict YAML 1.2 parser
├── package.json
├── LICENSE                                 # MIT
└── README.md
```

---

## Quick Start

### Option A · Upload the 2026 Plugin ZIP to ChatGPT & Codex Directory (`$0`)
1. *(Optional)* Rebuild the deterministic archive:
   ```bash
   npm run build:zip
   ```
   Output: `dist/chatgpt-aiboom-plugin.zip`
2. Open **https://platform.openai.com/plugins** (or **https://chatgpt.com/plugins**) → **Upload new or existing plugin**.
3. Select your verified **Developer identity** and upload **`dist/chatgpt-aiboom-plugin.zip`**.
4. Open **MCPs** → select **`aiboom`** → **Connect**, verify `https://aiboom.ai/.well-known/openai-apps-challenge`, and run **Scan Tools**.
5. In **Review details**, add dedicated non-MFA reviewer credentials and your demo recording URL, then click **Submit for review** → **Publish plugin**.

### Option B · Connect Directly in ChatGPT Right Now (`https://aiboom.ai/mcp`)
1. Open **https://chatgpt.com/plugins** → click **`+`** → **Add custom MCP server**.
2. Enter **`https://aiboom.ai/mcp`** and select **OAuth** authentication.
3. Authorize with your `aiboom.ai` account (PKCE `S256`, Dynamic Client Registration, 1-click revoke in `aiboom.ai → MCP`).

### Option C · Deploy the Optional Thin REST-over-MCP Adapter (Cloudflare Workers Free Tier)
```bash
cd worker
npx wrangler deploy
```

---

## Security Guarantees (`worker/src/index.js`)

- **Hardcoded Upstream Allowlist:** Proxies strictly to `https://aiboom.ai` (or `https://getaireels.com`); rejects untrusted `UPSTREAM_ORIGIN` fail-closed.
- **Zero Credential Leakage on Redirects:** Uses `redirect: 'error'` on all upstream fetches, redacts `Bearer ...` / `mcp_*` secrets from errors, and enforces `Cache-Control: no-store` on authenticated routes.
- **Strict Input & SSRF Guards:** Enforces `application/json`, streaming 64 KB body cap, and public-domain `https://`-only URLs for `imageUrls` / `audioUrls`.
- **Mandatory Two-Step Spend Confirmation:** Rejects `/v1/mcp/start` without a signed `quoteToken` and marks `startMcpGeneration` with `x-openai-isConsequential: true`.

---

## Validation & Tests

Zero external dependencies — requires only Node.js 20+:

```bash
npm run build:zip   # Build deterministic dist/chatgpt-aiboom-plugin.zip
npm test            # Full offline schema, ZIP, skill, OpenAPI, brand & worker validation
npm run test:live   # Same suite + live HTTP smoke tests against https://aiboom.ai
```

## Links & Support
- **Studio:** [https://aiboom.ai](https://aiboom.ai/?utm_source=chatgpt&utm_medium=github)
- **Privacy Policy:** [https://aiboom.ai/privacy](https://aiboom.ai/privacy)
- **Terms & Support:** [https://aiboom.ai/terms](https://aiboom.ai/terms)
- **Live MCP Endpoint (OAuth 2.1):** `https://aiboom.ai/mcp`
- **Support Email:** `support@aiboom.ai`
- **License:** MIT — see [`LICENSE`](./LICENSE)
