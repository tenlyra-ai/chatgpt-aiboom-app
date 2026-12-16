# aiboom AI Studio — Official ChatGPT Store, OpenAPI 3.1 Action & MCP Connector Kit

Official **ChatGPT Store Custom GPT**, **OpenAPI 3.1.0 Action schema**, **Native OAuth 2.1 MCP Connector guide**, and optional **Cloudflare Worker thin REST-over-MCP adapter** for [**aiboom.ai**](https://aiboom.ai/?utm_source=chatgpt&utm_medium=github).

Bring ChatGPT users straight into **aiboom AI Studio** — **59 live AI models** (`29` video, `27` photo, `3` audio/tools), anti-plastic 60–120s cinematic storyboards, real-time USD quotes, and the **`$9/mo` Wholesale Club** (**60–80% cheaper than Higgsfield & Runway**, eternal USD wallet, **100% auto-refund** on failed renders, **45 free credits** on Google/Apple/Telegram/phone sign-in; 0 free credits on Email-only sign-in).

---

## Architecture: 3 Verified Live Integration Paths

Every endpoint referenced in this repository is verified live on **`https://aiboom.ai`** — **zero invented endpoints**.

| Path | How It Connects | Auth | Infrastructure Cost | Best For |
|---|---|---|---|---|
| **1. Direct Public Custom GPT Action** (`openapi-aiboom-gpt.yaml`) | ChatGPT GPT Builder → live `https://aiboom.ai` REST endpoints (`catalog`, `quote`, `status`, `mcp/tools`) | None (public read-only) | **`$0`** (zero extra servers) | Instant ChatGPT Store launch: anti-plastic 60–120s prompts, live 59-model picker, exact USD quotes vs Higgsfield & Runway, 1-click funnel to `aiboom.ai` |
| **2. Native ChatGPT MCP Connector** (`https://aiboom.ai/mcp`) | ChatGPT Settings → Connectors / Apps → Streamable HTTP MCP (`2025-03-26`) | **OAuth 2.1 + PKCE `S256`** (live RFC 9728 / 8414 / 7591 discovery) | **`$0`** (already live on `aiboom.ai`) | Full in-chat generation (`catalog` → `quote` → `start` → `status`) with 1-click OAuth consent & revocation |
| **3. Optional Thin REST-over-MCP Adapter** (`worker/`) | ChatGPT GPT Builder → Cloudflare Worker → `https://aiboom.ai/mcp` JSON-RPC 2.0 + filtered `<10 KB` `/v1/models` | Bearer token (`mcp_...`) for `/v1/mcp/*`; public for `/v1/models` & `/v1/quote/public` | **`$0`** (Cloudflare Workers free tier: 100k req/day) | Full in-chat generation inside Custom GPT Actions where OpenAPI requires flat REST paths + `x-openai-isConsequential: true` spend confirmation |

---

## Verified Live Endpoints on `https://aiboom.ai`

| Method & Endpoint | Live Payload Size | Purpose | Included in `openapi-aiboom-gpt.yaml`? |
|---|---:|---|---|
| `GET /api/v2/wholesale/catalog` | ~39 KB | All 59 models (`29` video, `27` photo, `3` audio/tools), plans, eternal USD wallet packs, competitor benchmarks | **Yes** (`getWholesaleCatalog`) — safely under ChatGPT's 100 KB Action limit |
| `POST /api/v2/wholesale/quote` | <1 KB | Authoritative live USD & credit quote for any model, duration, resolution, aspect ratio, ref count, or dubbing | **Yes** (`quoteGeneration`) |
| `GET /api/v2/wholesale/status` | ~3.8 KB | Live `$9/mo` Club & `$49/mo` Agency plans, welcome bonuses, `$15–$100` eternal USD wallet packs, payment rails | **Yes** (`getPlansAndWalletStatus`) |
| `GET /mcp/tools` | ~4.0 KB | Live MCP `2025-03-26` protocol discovery & input schemas for `catalog`, `quote`, `start`, `status` | **Yes** (`getMcpTools`) |
| `GET /prices.json` | ~206 KB | Full 926-row machine-readable price feed (web/CLI/benchmark reference) | Documented only — intentionally omitted from GPT Actions to avoid ChatGPT's 100 KB `ResponseTooLargeError` |
| `POST /mcp` | Dynamic | Authenticated Streamable HTTP MCP JSON-RPC 2.0 (`catalog`, `quote`, `start`, `status`) | Connected natively via OAuth 2.1 MCP Connector or wrapped via `worker/src/index.js` |
| `GET /.well-known/oauth-protected-resource` & `/.well-known/oauth-authorization-server` | <1 KB | Live OAuth 2.1 discovery (PKCE `S256` + Dynamic Client Registration `/oauth/register`) | Used automatically by ChatGPT MCP Connectors |
| `GET /privacy` | HTML `200 OK` | Public Privacy Policy required by ChatGPT Store | Linked in `GPT_STORE_LISTING.md` |

> **Billing transparency:** `$9/mo` Wholesale Club USD rates apply in the `aiboom.ai` Web/App Studio (up to `$25/mo` Club / `$150/mo` Agency wholesale volume caps with automatic retail pay-as-you-go overflow). Authenticated MCP tool calls bill your aiboom account credit balance strictly by server-signed `quoteToken` — failed upstream renders auto-refund 100%.

---

## Repository Contents

```text
chatgpt-aiboom-app/
├── openapi-aiboom-gpt.yaml                 # Direct live OpenAPI 3.1.0 schema (zero extra servers)
├── gpt-instructions.md                     # Custom GPT system prompt (<= 8,000 chars)
├── GPT_STORE_LISTING.md                    # Copy-paste ChatGPT Store listing + 4 starters
├── CHATGPT_SETUP_CARD_RU.md                # 3-minute Russian setup guide for $0 publishing
├── assets/
│   ├── aiboom-rec-lens-512.png             # Official 512x512 REC Lens icon for GPT Store
│   └── aiboom-rec-lens.svg                 # Official vector REC Lens source
├── worker/
│   ├── src/index.js                        # Optional zero-dep Cloudflare Worker REST-over-MCP adapter
│   ├── openapi-aiboom-rest-adapter.yaml    # OpenAPI 3.1.0 schema for the thin REST adapter
│   ├── wrangler.toml                       # Cloudflare Worker deployment config
│   └── package.json
├── test/
│   ├── validate.test.mjs                   # Zero-dep OpenAPI 3.1, brand-rule, logo & adapter tests
│   └── yaml-lite.mjs                       # Pure-JS strict YAML 1.2 parser (zero npm/Python deps)
├── package.json
├── LICENSE                                 # MIT
└── README.md
```

---

## Quick Start

### Option A · Publish to ChatGPT Store in 3 Minutes (`$0`, Zero Servers)
1. Open **https://chatgpt.com/gpts/editor** → **Configure**.
2. Upload `assets/aiboom-rec-lens-512.png` as the GPT icon.
3. Copy Name, Description, and 4 Conversation Starters from [`GPT_STORE_LISTING.md`](./GPT_STORE_LISTING.md) and paste [`gpt-instructions.md`](./gpt-instructions.md) into **Instructions**.
4. Click **Create new action** → set Authentication to **None** → paste [`openapi-aiboom-gpt.yaml`](./openapi-aiboom-gpt.yaml) → set Privacy Policy to `https://aiboom.ai/privacy`.
5. Click **Test** on `getWholesaleCatalog` and `quoteGeneration`, then publish to **GPT Store (Everyone)**.

### Option B · Connect Native ChatGPT MCP (`https://aiboom.ai/mcp`)
1. In ChatGPT, open **Settings → Connectors / Apps → Add custom MCP server**.
2. Enter **`https://aiboom.ai/mcp`** and select **OAuth** authentication.
3. Authorize with your `aiboom.ai` account (PKCE `S256`, no client secret, instant 1-click revoke in `aiboom.ai → MCP`).

### Option C · Deploy the Optional Thin REST-over-MCP Adapter (Cloudflare Workers Free Tier)
```bash
cd worker
npx wrangler deploy
```
Then replace `servers[0].url` in `worker/openapi-aiboom-rest-adapter.yaml` with your deployed `*.workers.dev` URL and configure **Authentication → API Key (Bearer)** in ChatGPT GPT Builder.

---

## Security Guarantees (`worker/src/index.js`)

- **Hardcoded Upstream Allowlist:** Proxies strictly to `https://aiboom.ai` (or `https://getaireels.com`); rejects any untrusted `UPSTREAM_ORIGIN` configuration fail-closed.
- **Zero Credential Leakage on Redirects:** Uses `redirect: 'error'` on all upstream fetches so `Authorization: Bearer` tokens can never follow a redirect.
- **Secret Redaction:** Redacts `Bearer ...` and `mcp_*` patterns from every error response and enforces `Cache-Control: no-store` on all authenticated routes.
- **Strict Input & SSRF Guards:** Enforces `application/json`, streaming 64 KB body limit (even without `Content-Length`), and public-domain `https://`-only validation for `imageUrls` and `audioUrls` (blocking credentials, private/loopback/local hostnames, and raw IPv4/IPv6/numeric literals).
- **Mandatory Two-Step Spend Confirmation:** Rejects `/v1/mcp/start` without a signed `quoteToken` and marks `startMcpGeneration` with `x-openai-isConsequential: true` in OpenAPI so ChatGPT always prompts the user before spending credits.

---

## Validation & Tests

Zero external dependencies — requires only Node.js 20+:

```bash
npm test
```

## Links & Support
- **Studio:** [https://aiboom.ai](https://aiboom.ai/?utm_source=chatgpt&utm_medium=github)
- **Privacy Policy:** [https://aiboom.ai/privacy](https://aiboom.ai/privacy)
- **Terms:** [https://aiboom.ai/terms](https://aiboom.ai/terms)
- **Support:** `support@aiboom.ai`
- **License:** MIT — see [`LICENSE`](./LICENSE)
