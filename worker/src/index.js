/**
 * Optional zero-dependency Cloudflare Worker thin REST-over-MCP adapter for
 * ChatGPT Custom GPT Actions -> live https://aiboom.ai.
 *
 * Security & correctness invariants:
 *  - Hardcoded upstream allowlist (https://aiboom.ai, https://getaireels.com) — zero SSRF.
 *  - Disables redirects (`redirect: 'error'`) on all upstream fetches so Bearer tokens can never leak.
 *  - Redacts `mcp_*` and `Bearer ...` tokens from every error response.
 *  - Enforces strict JSON content-type, bounded request body (<= 64 KB), and public HTTPS-only media URLs.
 *  - Never invokes `start` without a signed `quoteToken` and non-empty `prompt`.
 *  - Keeps `/v1/models` responses compact (< 15 KB) for ChatGPT Custom GPT Actions.
 */

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const DEFAULT_UPSTREAM_ORIGIN = 'https://aiboom.ai';
export const ALLOWED_UPSTREAM_ORIGINS = Object.freeze([
  'https://aiboom.ai',
  'https://getaireels.com',
]);

const MAX_BODY_BYTES = 64 * 1024;
const MAX_PROMPT_CHARS = 5000;
const MAX_IMAGE_URLS = 10;
const MAX_AUDIO_URLS = 2;
const MAX_URL_LEN = 2048;
const PUBLIC_TIMEOUT_MS = 15_000;
const MCP_TIMEOUT_MS = 25_000;

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
  '.localdomain',
];

const CORS_HEADERS = Object.freeze({
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '600',
});

export function redactSecrets(input) {
  return String(input ?? '')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\bmcp_[0-9a-fA-F]{8,}\b/g, 'mcp_[REDACTED]');
}

export function resolveUpstreamOrigin(env) {
  const raw = env?.UPSTREAM_ORIGIN ?? DEFAULT_UPSTREAM_ORIGIN;
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new AdapterError(500, 'invalid_upstream_config', 'Invalid upstream origin configuration.');
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new AdapterError(500, 'invalid_upstream_config', 'Invalid upstream origin configuration.');
  }
  if (
    parsed.protocol !== 'https:'
    || parsed.port
    || parsed.username
    || parsed.password
    || (parsed.pathname && parsed.pathname !== '/')
    || parsed.search
    || parsed.hash
    || !ALLOWED_UPSTREAM_ORIGINS.includes(parsed.origin)
  ) {
    throw new AdapterError(500, 'invalid_upstream_config', 'Upstream origin is not in the trusted aiboom allowlist.');
  }
  return parsed.origin;
}

class AdapterError extends Error {
  constructor(status, code, message, extraHeaders = {}) {
    super(redactSecrets(message));
    this.status = status;
    this.code = code;
    this.extraHeaders = extraHeaders;
  }
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function errorResponse(err) {
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
  const code = typeof err?.code === 'string' && err.code ? err.code : 'internal_error';
  const message = redactSecrets(err?.message || 'Unexpected adapter error.');
  return jsonResponse({ error: message, code }, status, {
    'Cache-Control': 'no-store',
    ...(err?.extraHeaders || {}),
  });
}

export function extractBearerToken(request, origin) {
  const header = request.headers.get('authorization') || '';
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]{16,256})$/i.exec(header.trim());
  if (!m) {
    throw new AdapterError(
      401,
      'unauthorized',
      'Valid Authorization: Bearer <aiboom_mcp_token> header is required. Create a token at https://aiboom.ai (MCP tab) or connect via OAuth 2.1 at https://aiboom.ai/mcp.',
      {
        'WWW-Authenticate': `Bearer realm="aiboom-mcp", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
      },
    );
  }
  return m[1];
}

async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  const ct = String(request.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    throw new AdapterError(415, 'json_required', 'Content-Type must be application/json.');
  }
  const lenHeader = request.headers.get('content-length');
  if (lenHeader !== null && lenHeader.trim() !== '') {
    const declared = Number(lenHeader);
    if (!Number.isFinite(declared) || declared < 0 || declared > maxBytes) {
      throw new AdapterError(413, 'payload_too_large', `Request body must not exceed ${maxBytes} bytes.`);
    }
  }
  if (!request.body) {
    throw new AdapterError(400, 'invalid_json', 'Request body is required.');
  }

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new AdapterError(413, 'payload_too_large', `Request body must not exceed ${maxBytes} bytes.`);
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(combined));
  } catch {
    throw new AdapterError(400, 'invalid_json', 'Request body must be valid UTF-8 JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AdapterError(400, 'invalid_json', 'JSON body must be an object.');
  }
  return parsed;
}

function isIpLiteralOrNumericHost(host) {
  const h = host.toLowerCase();
  // IPv6 literal (with or without brackets)
  if (h.startsWith('[') || h.includes(':')) return true;
  // Dotted IPv4 / octal / hex IPv4 obfuscation / integer IPv4 (e.g. 2130706433, 0x7f000001)
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/.test(h)) return true;
  if (/^(?:(?:0x[0-9a-f]+|\d+)\.){1,3}(?:0x[0-9a-f]+|\d+)$/.test(h)) return true;
  return false;
}

export function validatePublicHttpsUrls(urls, { field, maxCount }) {
  if (urls === undefined) return [];
  if (!Array.isArray(urls)) {
    throw new AdapterError(400, 'bad_input', `${field} must be an array of public https:// URLs.`);
  }
  if (urls.length > maxCount) {
    throw new AdapterError(400, 'bad_input', `${field} supports at most ${maxCount} URL(s).`);
  }
  const clean = [];
  for (const raw of urls) {
    if (typeof raw !== 'string' || !raw.trim() || raw.length > MAX_URL_LEN) {
      throw new AdapterError(400, 'bad_input', `${field} items must be non-empty https:// URLs (<= ${MAX_URL_LEN} chars).`);
    }
    let u;
    try {
      u = new URL(raw.trim());
    } catch {
      throw new AdapterError(400, 'bad_input', `${field} contains an invalid URL.`);
    }
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    if (
      u.protocol !== 'https:'
      || u.username
      || u.password
      || (u.port && u.port !== '443')
      || !host
      || !host.includes('.')
      || host === 'localhost'
      || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))
      || isIpLiteralOrNumericHost(host)
    ) {
      throw new AdapterError(400, 'bad_input', `${field} allows only public domain https:// URLs (no credentials, private hosts, or raw IPs).`);
    }
    clean.push(u.toString());
  }
  return clean;
}

function projectPublicModel(m) {
  const out = {
    id: m.id,
    name: m.name,
    kind: m.kind,
    category: m.cat || m.category || m.kind,
    tier: m.tier,
    tag: m.tag,
    unit: m.unit,
    available: Boolean(m.available),
    clubUsd: m.clubUsd,
    retailUsd: m.retailUsd,
    clubPrice: m.clubPrice,
    retailPrice: m.retailPrice,
  };
  if (typeof m.seconds === 'number') out.seconds = m.seconds;
  if (Array.isArray(m.resolutions) && m.resolutions.length) {
    out.resolutions = m.resolutions.map((r) => ({
      resolution: r.resolution,
      clubUsd: r.clubUsd,
      retailUsd: r.retailUsd,
      clubPrice: r.clubPrice,
      retailPrice: r.retailPrice,
    }));
  }
  return out;
}

function projectPublicQuote(q) {
  const out = {
    modelId: q.modelId,
    name: q.name,
    kind: q.kind,
    tier: q.tier,
    seconds: q.seconds ?? null,
    aspect: q.aspect ?? null,
    quality: q.quality ?? null,
    channel: q.channel || 'web',
    clubUsd: q.clubUsd,
    retailUsd: q.retailUsd,
    clubCredits: q.clubCredits,
    retailCredits: q.retailCredits,
    standardCredits: q.standardCredits,
    effectiveUsd: q.effectiveUsd,
    effectivePrice: q.effectivePrice,
    effectiveCredits: q.effectiveCredits,
    billingMode: q.billingMode,
    savingsUsd: q.savingsUsd,
  };
  if (q.resolution) out.resolution = q.resolution;
  if (q.variant) out.variant = q.variant;
  if (typeof q.refCount === 'number') out.refCount = q.refCount;
  return out;
}

async function fetchJsonSafe(fetchImpl, url, init, timeoutMs) {
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
  let res;
  try {
    res = await fetchImpl(url, {
      ...init,
      redirect: 'error',
      ...(signal ? { signal } : {}),
    });
  } catch (e) {
    throw new AdapterError(502, 'upstream_network_error', `Upstream aiboom request failed: ${e?.message || 'network error'}`);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, ok: res.ok, data, text };
}

export async function callMcpTool({ origin, token, toolName, args, fetchImpl = fetch }) {
  const rpcId = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `req_${Date.now()}`;
  const resp = await fetchJsonSafe(
    fetchImpl,
    `${origin}/mcp`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: rpcId,
        method: 'tools/call',
        params: { name: toolName, arguments: args || {} },
      }),
    },
    MCP_TIMEOUT_MS,
  );

  if (resp.status === 401 || resp.status === 403) {
    const msg = resp.data?.error?.message || resp.data?.error || 'Authentication failed on aiboom MCP.';
    throw new AdapterError(resp.status, resp.data?.code || 'unauthorized', msg);
  }

  if (resp.data?.error) {
    const errObj = resp.data.error;
    const status = resp.status >= 400 && resp.status < 600 ? resp.status : 400;
    const code = errObj?.data?.code || resp.data?.code || 'mcp_error';
    const msg = typeof errObj === 'string' ? errObj : (errObj?.message || 'aiboom MCP tool call failed.');
    throw new AdapterError(status, code, msg);
  }

  if (!resp.ok || !resp.data || typeof resp.data !== 'object' || resp.data.result === undefined) {
    throw new AdapterError(
      resp.status >= 400 && resp.status < 600 ? resp.status : 502,
      'upstream_bad_response',
      'Unexpected response from aiboom MCP.',
    );
  }

  const result = resp.data.result;
  if (result?.isError === true) {
    const textMsg = Array.isArray(result.content)
      ? result.content.map((c) => c?.text || '').filter(Boolean).join(' ')
      : 'Tool returned an error.';
    throw new AdapterError(400, 'mcp_tool_error', textMsg || 'Tool returned an error.');
  }

  if (result && typeof result === 'object' && result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  if (result && Array.isArray(result.content) && typeof result.content[0]?.text === 'string') {
    try {
      return JSON.parse(result.content[0].text);
    } catch {
      return { text: result.content[0].text };
    }
  }
  return result;
}

function clampLimit(raw, fallback = 20, max = 59) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new AdapterError(400, 'bad_input', `limit must be an integer between 1 and ${max}.`);
  }
  return Math.min(max, n);
}

function normalizeMcpCatalogModels(modelsField) {
  if (Array.isArray(modelsField)) return modelsField;
  if (!modelsField || typeof modelsField !== 'object') return [];
  const combined = [];
  const seen = new Set();
  const pushUnique = (list, forcedCat = null) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const key = item.id || JSON.stringify(item);
      if (seen.has(key)) continue;
      seen.add(key);
      combined.push(forcedCat ? { ...item, cat: forcedCat } : item);
    }
  };
  pushUnique(modelsField.all);
  pushUnique(modelsField.tools, 'tool');
  pushUnique(modelsField.dubbing, 'audio');
  return combined;
}

function filterModels(models, { category = 'all', q = '', limit = 20 }) {
  const cat = String(category || 'all').trim().toLowerCase();
  const query = String(q || '').trim().toLowerCase().slice(0, 80);
  if (!['all', 'video', 'photo', 'audio', 'tool'].includes(cat)) {
    throw new AdapterError(400, 'bad_input', 'category must be one of: all, video, photo, audio, tool.');
  }
  const filtered = models.filter((m) => {
    const mCat = String(m.cat || m.category || m.kind || '').toLowerCase();
    const mKind = String(m.kind || '').toLowerCase();
    const catOk = cat === 'all'
      || mCat === cat
      || (cat === 'photo' && (mCat === 'photo' || (mKind === 'image' && mCat !== 'tool')))
      || (cat === 'tool' && (mCat === 'tool' || mKind === 'tool'));
    if (!catOk) return false;
    if (!query) return true;
    const hay = `${m.id || ''} ${m.name || ''} ${m.tag || ''} ${m.tier || ''}`.toLowerCase();
    return hay.includes(query);
  });
  return {
    matched: filtered.length,
    items: filtered.slice(0, limit),
  };
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    const origin = resolveUpstreamOrigin(env);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/healthz') {
      if (request.method !== 'GET') {
        throw new AdapterError(405, 'method_not_allowed', 'Use GET for /healthz.', { Allow: 'GET, OPTIONS' });
      }
      return jsonResponse({
        ok: true,
        service: 'chatgpt-aiboom-rest-adapter',
        upstream: origin,
        mcpProtocol: MCP_PROTOCOL_VERSION,
      }, 200, { 'Cache-Control': 'no-store' });
    }

    if (path === '/v1/models') {
      if (request.method !== 'GET') {
        throw new AdapterError(405, 'method_not_allowed', 'Use GET for /v1/models.', { Allow: 'GET, OPTIONS' });
      }
      const channel = (url.searchParams.get('channel') || 'web').trim().toLowerCase();
      if (!['web', 'iap'].includes(channel)) {
        throw new AdapterError(400, 'bad_input', 'channel must be web or iap.');
      }
      const limit = clampLimit(url.searchParams.get('limit'), 20, 59);
      const category = url.searchParams.get('category') || 'all';
      const q = url.searchParams.get('q') || '';

      const resp = await fetchJsonSafe(
        fetchImpl,
        `${origin}/api/v2/wholesale/catalog?channel=${encodeURIComponent(channel)}`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        PUBLIC_TIMEOUT_MS,
      );
      if (!resp.ok || !Array.isArray(resp.data?.models)) {
        throw new AdapterError(502, 'upstream_bad_response', 'Could not fetch live aiboom catalog.');
      }
      const { matched, items } = filterModels(resp.data.models, { category, q, limit });
      return jsonResponse({
        total: resp.data.total ?? resp.data.models.length,
        matched,
        returned: items.length,
        counts: resp.data.counts || null,
        channel: resp.data.channel || channel,
        currency: resp.data.currency || 'USD',
        affiliatePct: resp.data.affiliatePct ?? 20,
        welcomeBonusMonthlyUsd: resp.data.welcomeBonusMonthlyUsd ?? 1,
        welcomeBonusAnnualUsd: resp.data.welcomeBonusAnnualUsd ?? 2,
        models: items.map(projectPublicModel),
        plans: Array.isArray(resp.data.plans) ? resp.data.plans : [],
        competitors: Array.isArray(resp.data.competitors) ? resp.data.competitors : [],
        walletPacks: Array.isArray(resp.data.walletPacks) ? resp.data.walletPacks : [],
        studioUrl: `${origin}/?utm_source=chatgpt&utm_medium=gpt_store`,
      }, 200, { 'Cache-Control': 'public, max-age=120' });
    }

    if (path === '/v1/quote/public') {
      if (request.method !== 'POST') {
        throw new AdapterError(405, 'method_not_allowed', 'Use POST for /v1/quote/public.', { Allow: 'POST, OPTIONS' });
      }
      const body = await readJsonBody(request);
      const payload = {};
      if (typeof body.modelId === 'string' && body.modelId.trim()) {
        payload.modelId = body.modelId.trim().slice(0, 80);
      }
      if (body.dub && typeof body.dub === 'object' && !Array.isArray(body.dub)) {
        payload.dub = { stems: Boolean(body.dub.stems) };
      }
      if (!payload.modelId && !payload.dub) {
        throw new AdapterError(400, 'bad_input', 'modelId (or dub options) is required.');
      }
      if (body.seconds !== undefined) {
        if (typeof body.seconds !== 'number' || !Number.isFinite(body.seconds) || body.seconds <= 0 || body.seconds > 600) {
          throw new AdapterError(400, 'bad_input', 'seconds must be a positive number (<= 600).');
        }
        payload.seconds = body.seconds;
      }
      if (body.aspect !== undefined) {
        if (typeof body.aspect !== 'string' || body.aspect.length > 20) {
          throw new AdapterError(400, 'bad_input', 'aspect must be a short ratio string like 9:16 or 16:9.');
        }
        payload.aspect = body.aspect.trim();
      }
      if (body.resolution !== undefined) {
        if (typeof body.resolution !== 'string' || body.resolution.length > 20) {
          throw new AdapterError(400, 'bad_input', 'resolution must be a valid tier string like 720p or 1080p.');
        }
        payload.resolution = body.resolution.trim();
      }
      if (body.refCount !== undefined) {
        if (!Number.isInteger(body.refCount) || body.refCount < 0 || body.refCount > MAX_IMAGE_URLS) {
          throw new AdapterError(400, 'bad_input', `refCount must be an integer between 0 and ${MAX_IMAGE_URLS}.`);
        }
        payload.refCount = body.refCount;
      }
      if (body.channel !== undefined) {
        const ch = String(body.channel).trim().toLowerCase();
        if (!['web', 'iap'].includes(ch)) {
          throw new AdapterError(400, 'bad_input', 'channel must be web or iap.');
        }
        payload.channel = ch;
      }

      const resp = await fetchJsonSafe(
        fetchImpl,
        `${origin}/api/v2/wholesale/quote`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(payload),
        },
        PUBLIC_TIMEOUT_MS,
      );
      if (!resp.ok) {
        throw new AdapterError(
          resp.status >= 400 && resp.status < 600 ? resp.status : 502,
          resp.data?.code || 'quote_failed',
          resp.data?.error || 'Could not compute quote on aiboom.',
        );
      }
      if (!resp.data || typeof resp.data !== 'object' || Array.isArray(resp.data)) {
        throw new AdapterError(502, 'upstream_bad_response', 'Invalid quote response from aiboom.');
      }
      return jsonResponse(projectPublicQuote(resp.data), 200, { 'Cache-Control': 'no-store' });
    }

    if (path === '/v1/mcp/catalog') {
      if (request.method !== 'GET') {
        throw new AdapterError(405, 'method_not_allowed', 'Use GET for /v1/mcp/catalog.', { Allow: 'GET, OPTIONS' });
      }
      const token = extractBearerToken(request, origin);
      const data = await callMcpTool({ origin, token, toolName: 'catalog', args: {}, fetchImpl });
      const rawModels = normalizeMcpCatalogModels(data?.models);
      const limit = clampLimit(url.searchParams.get('limit'), 25, 59);
      const category = url.searchParams.get('category') || 'all';
      const q = url.searchParams.get('q') || '';
      const { matched, items } = filterModels(rawModels, { category, q, limit });
      return jsonResponse({
        total: rawModels.length,
        matched,
        returned: items.length,
        ...(data?.models?.counts ? { counts: data.models.counts } : {}),
        models: items,
        note: data?.note || 'Always call /v1/mcp/quote and obtain explicit user confirmation before calling /v1/mcp/start.',
      }, 200, { 'Cache-Control': 'no-store' });
    }

    if (path === '/v1/mcp/quote') {
      if (request.method !== 'POST') {
        throw new AdapterError(405, 'method_not_allowed', 'Use POST for /v1/mcp/quote.', { Allow: 'POST, OPTIONS' });
      }
      const token = extractBearerToken(request, origin);
      const body = await readJsonBody(request);
      if (typeof body.modelId !== 'string' || !body.modelId.trim() || body.modelId.length > 80) {
        throw new AdapterError(400, 'bad_input', 'modelId is required.');
      }
      const args = { modelId: body.modelId.trim() };
      if (body.seconds !== undefined) {
        if (typeof body.seconds !== 'number' || !Number.isFinite(body.seconds) || body.seconds <= 0 || body.seconds > 600) {
          throw new AdapterError(400, 'bad_input', 'seconds must be a positive number.');
        }
        args.seconds = body.seconds;
      }
      if (body.aspect !== undefined) {
        if (typeof body.aspect !== 'string' || body.aspect.length > 20) {
          throw new AdapterError(400, 'bad_input', 'aspect must be a short string (e.g. 9:16).');
        }
        args.aspect = body.aspect.trim();
      }
      if (body.resolution !== undefined) {
        if (typeof body.resolution !== 'string' || body.resolution.length > 20) {
          throw new AdapterError(400, 'bad_input', 'resolution must be a short string (e.g. 720p, 1080p).');
        }
        args.resolution = body.resolution.trim();
      }
      if (body.refCount !== undefined) {
        if (!Number.isInteger(body.refCount) || body.refCount < 0 || body.refCount > MAX_IMAGE_URLS) {
          throw new AdapterError(400, 'bad_input', `refCount must be an integer between 0 and ${MAX_IMAGE_URLS}.`);
        }
        args.refCount = body.refCount;
      }
      const data = await callMcpTool({ origin, token, toolName: 'quote', args, fetchImpl });
      return jsonResponse(data, 200, { 'Cache-Control': 'no-store' });
    }

    if (path === '/v1/mcp/start') {
      if (request.method !== 'POST') {
        throw new AdapterError(405, 'method_not_allowed', 'Use POST for /v1/mcp/start.', { Allow: 'POST, OPTIONS' });
      }
      const token = extractBearerToken(request, origin);
      const body = await readJsonBody(request);
      if (typeof body.quoteToken !== 'string' || !body.quoteToken.trim() || body.quoteToken.length > 2048) {
        throw new AdapterError(400, 'quote_required', 'A valid signed quoteToken from /v1/mcp/quote is required before starting generation.');
      }
      if (typeof body.prompt !== 'string' || !body.prompt.trim() || [...body.prompt.trim()].length > MAX_PROMPT_CHARS) {
        throw new AdapterError(400, 'bad_input', `prompt is required and must be <= ${MAX_PROMPT_CHARS} characters.`);
      }
      const imageUrls = validatePublicHttpsUrls(body.imageUrls, { field: 'imageUrls', maxCount: MAX_IMAGE_URLS });
      const audioUrls = validatePublicHttpsUrls(body.audioUrls, { field: 'audioUrls', maxCount: MAX_AUDIO_URLS });

      const args = {
        quoteToken: body.quoteToken.trim(),
        prompt: body.prompt.trim(),
        ...(imageUrls.length ? { imageUrls } : {}),
        ...(audioUrls.length ? { audioUrls } : {}),
      };
      const data = await callMcpTool({ origin, token, toolName: 'start', args, fetchImpl });
      return jsonResponse(data, 200, { 'Cache-Control': 'no-store' });
    }

    if (path.startsWith('/v1/mcp/status/')) {
      if (request.method !== 'GET') {
        throw new AdapterError(405, 'method_not_allowed', 'Use GET for /v1/mcp/status/{jobId}.', { Allow: 'GET, OPTIONS' });
      }
      const token = extractBearerToken(request, origin);
      let rawJobId;
      try {
        rawJobId = decodeURIComponent(path.slice('/v1/mcp/status/'.length));
      } catch {
        throw new AdapterError(400, 'bad_input', 'Malformed jobId path parameter.');
      }
      const jobId = rawJobId.trim();
      if (!jobId || jobId.length > 128 || /[\u0000-\u001f\u007f/]/.test(jobId)) {
        throw new AdapterError(400, 'bad_input', 'Invalid jobId.');
      }
      const data = await callMcpTool({ origin, token, toolName: 'status', args: { jobId }, fetchImpl });
      return jsonResponse(data, 200, { 'Cache-Control': 'no-store' });
    }

    throw new AdapterError(404, 'not_found', 'Endpoint not found.');
  } catch (err) {
    return errorResponse(err);
  }
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env, fetch);
  },
};
