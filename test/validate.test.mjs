import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { parseYamlStrict } from './yaml-lite.mjs';
import {
  handleRequest,
  resolveUpstreamOrigin,
  validatePublicHttpsUrls,
  redactSecrets,
  MCP_PROTOCOL_VERSION,
} from '../worker/src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseYaml(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const rawText = fs.readFileSync(fullPath, 'utf8');
  const parsed = parseYamlStrict(rawText);

  // Optional parity check: if python3 + PyYAML are installed locally, verify 100% equality.
  try {
    const pyJson = execFileSync(
      'python3',
      ['-c', 'import json, sys, yaml; print(json.dumps(yaml.safe_load(open(sys.argv[1], encoding="utf-8"))))', fullPath],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    assert.deepEqual(parsed, JSON.parse(pyJson), `${relPath}: pure-JS YAML parser must match PyYAML 100%`);
  } catch (err) {
    // Only ignore when python3/PyYAML is unavailable; rethrow assertion mismatches!
    if (err?.code === 'ERR_ASSERTION') throw err;
  }

  return parsed;
}

function collectSchemas(node, visit, trail = 'root') {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((item, idx) => collectSchemas(item, visit, `${trail}[${idx}]`));
    return;
  }
  visit(node, trail);
  for (const [k, v] of Object.entries(node)) {
    collectSchemas(v, visit, `${trail}.${k}`);
  }
}

function assertValidOpenApi31(spec, label) {
  assert.equal(spec.openapi, '3.1.0', `${label}: must declare openapi 3.1.0`);
  assert.ok(spec.info?.title && spec.info?.version && spec.info?.description, `${label}: info fields required`);
  assert.ok(Array.isArray(spec.servers) && spec.servers.length >= 1, `${label}: at least one server required`);
  for (const srv of spec.servers) {
    assert.match(srv.url, /^https:\/\//, `${label}: server URL must be https://`);
  }
  assert.ok(spec.paths && Object.keys(spec.paths).length >= 1, `${label}: paths required`);

  const opIds = new Set();
  for (const [p, methods] of Object.entries(spec.paths)) {
    assert.ok(p.startsWith('/'), `${label}: path ${p} must start with /`);
    for (const [method, op] of Object.entries(methods)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
      assert.ok(op.operationId && /^[A-Za-z][A-Za-z0-9_]*$/.test(op.operationId), `${label}: valid operationId on ${method.toUpperCase()} ${p}`);
      assert.ok(!opIds.has(op.operationId), `${label}: duplicate operationId ${op.operationId}`);
      opIds.add(op.operationId);
      assert.ok(op.summary && op.description, `${label}: summary and description required on ${op.operationId}`);
      assert.ok(op.summary.trim().length <= 120, `${label}: summary on ${op.operationId} is ${op.summary.trim().length} chars (must be <= 120)`);
      assert.ok(op.description.trim().length <= 300, `${label}: description on ${op.operationId} is ${op.description.trim().length} chars (ChatGPT Actions max is 300)`);
      assert.equal(typeof op['x-openai-isConsequential'], 'boolean', `${label}: x-openai-isConsequential must be boolean on ${op.operationId}`);
      assert.ok(op.responses && Object.keys(op.responses).length >= 1, `${label}: responses required on ${op.operationId}`);
    }
  }

  // Validate all $ref links resolve and ChatGPT Action schema hygiene (no empty object/array types)
  const schemas = spec.components?.schemas || {};
  collectSchemas(spec, (obj, trail) => {
    if (typeof obj.$ref === 'string') {
      const m = /^#\/components\/schemas\/([A-Za-z0-9_]+)$/.exec(obj.$ref);
      assert.ok(m, `${label}: unsupported $ref format at ${trail}: ${obj.$ref}`);
      assert.ok(Object.prototype.hasOwnProperty.call(schemas, m[1]), `${label}: dangling $ref ${obj.$ref} at ${trail}`);
    }
    if (trail.includes('schema') && obj.type === 'object' && !obj.$ref) {
      assert.ok(
        obj.properties && typeof obj.properties === 'object' && Object.keys(obj.properties).length > 0,
        `${label}: ChatGPT Actions require non-empty properties on object schema at ${trail}`,
      );
    }
    if (trail.includes('schema') && obj.type === 'array') {
      assert.ok(obj.items && typeof obj.items === 'object', `${label}: array schema missing items at ${trail}`);
    }
  });
}

test('yaml-lite parser catches duplicate keys and bad indentation', () => {
  assert.throws(() => parseYamlStrict('a: 1\na: 2\n'), /Duplicate YAML key/);
  assert.throws(() => parseYamlStrict('a:\n\tb: 1\n'), /tab indentation/);
});

test('openapi-aiboom-gpt.yaml is valid OpenAPI 3.1.0 with zero invented endpoints', () => {
  const spec = parseYaml('openapi-aiboom-gpt.yaml');
  assertValidOpenApi31(spec, 'openapi-aiboom-gpt.yaml');

  assert.equal(spec.servers[0].url, 'https://aiboom.ai');

  // Strict allowlist of verified live public endpoints on https://aiboom.ai
  const VERIFIED_LIVE = new Set([
    'GET /api/v2/wholesale/catalog',
    'POST /api/v2/wholesale/quote',
    'GET /api/v2/wholesale/status',
    'GET /mcp/tools',
  ]);
  const declared = new Set();
  for (const [p, methods] of Object.entries(spec.paths)) {
    for (const [m, op] of Object.entries(methods)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(m)) continue;
      const key = `${m.toUpperCase()} ${p}`;
      declared.add(key);
      assert.ok(VERIFIED_LIVE.has(key), `Unverified/invented endpoint in openapi-aiboom-gpt.yaml: ${key}`);
      assert.equal(op['x-openai-isConsequential'], false, `Public read-only/quote endpoint ${key} must be non-consequential`);
    }
  }
  assert.deepEqual([...declared].sort(), [...VERIFIED_LIVE].sort());
});

test('worker/openapi-aiboom-rest-adapter.yaml is valid OpenAPI 3.1.0 with spend guard', () => {
  const spec = parseYaml('worker/openapi-aiboom-rest-adapter.yaml');
  assertValidOpenApi31(spec, 'worker/openapi-aiboom-rest-adapter.yaml');

  assert.ok(spec.components?.securitySchemes?.bearerAuth?.scheme === 'bearer');
  assert.equal(spec.paths['/v1/mcp/start'].post['x-openai-isConsequential'], true, 'POST /v1/mcp/start MUST require explicit ChatGPT confirmation');
  assert.equal(spec.paths['/v1/mcp/quote'].post['x-openai-isConsequential'], false);
  assert.equal(spec.paths['/v1/models'].get['x-openai-isConsequential'], false);
});

test('strict copy compliance: zero forbidden markup wording and valid GPT Store limits', () => {
  const filesToCheck = [
    'openapi-aiboom-gpt.yaml',
    'gpt-instructions.md',
    'GPT_STORE_LISTING.md',
    'CHATGPT_SETUP_CARD_RU.md',
    'README.md',
    'worker/src/index.js',
    'worker/openapi-aiboom-rest-adapter.yaml',
    'worker/wrangler.toml',
  ];

  // Constructed dynamically so this test itself does not contain literal forbidden phrases
  const forbiddenPatterns = [
    new RegExp('API\\s*\\+\\s*20%', 'i'),
    new RegExp('0%\\s*markup', 'i'),
    new RegExp('0%\\s*наценки', 'i'),
    new RegExp('[×x]\\s*1\\.20\\b', 'i'),
  ];

  for (const rel of filesToCheck) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const re of forbiddenPatterns) {
      assert.equal(re.test(content), false, `Forbidden wording ${re} found in ${rel}`);
    }
  }

  // ChatGPT Custom GPT Instructions hard cap: 8,000 characters (keep <= 7,500 for CRLF headroom)
  const instructions = fs.readFileSync(path.join(ROOT, 'gpt-instructions.md'), 'utf8');
  assert.ok(instructions.length <= 7500, `gpt-instructions.md is ${instructions.length} chars (must be <= 7500)`);
  assert.ok(instructions.includes('$9/mo'), 'gpt-instructions.md must mention $9/mo Wholesale Club');
  assert.ok(instructions.includes('60–80%'), 'gpt-instructions.md must mention 60–80% savings');
  assert.ok(instructions.includes('59'), 'gpt-instructions.md must mention 59 models');
  assert.ok(instructions.includes('45 free credits'), 'gpt-instructions.md must mention 45 free credits');
  assert.ok(instructions.includes('100% auto-refund'), 'gpt-instructions.md must mention 100% auto-refund');
  assert.ok(instructions.includes('60–120'), 'gpt-instructions.md must coach 60–120s stories');

  // GPT_STORE_LISTING.md checks
  const listing = fs.readFileSync(path.join(ROOT, 'GPT_STORE_LISTING.md'), 'utf8');
  assert.ok(listing.includes('https://aiboom.ai/privacy'), 'Listing must include live privacy policy URL');
  assert.ok(listing.includes('assets/aiboom-rec-lens-512.png'), 'Listing must reference REC Lens 512px icon');
  const subtitleMatch = listing.match(/## Short Description \/ Subtitle[^\n]*\n`([^`]+)`/);
  assert.ok(subtitleMatch, 'Short Description backtick line must exist');
  assert.ok(subtitleMatch[1].length <= 300, `Short Description is ${subtitleMatch[1].length} chars (must be <= 300)`);
  const starters = listing.match(/^\d+\.\s+`[^`]+`/gm) || [];
  assert.equal(starters.length, 4, 'GPT_STORE_LISTING.md must define exactly 4 Conversation Starters');

  // Russian setup card checks
  const ruCard = fs.readFileSync(path.join(ROOT, 'CHATGPT_SETUP_CARD_RU.md'), 'utf8');
  assert.ok(ruCard.includes('chatgpt.com/gpts/editor'));
  assert.ok(ruCard.includes('https://aiboom.ai/privacy'));
  assert.ok(ruCard.includes('https://aiboom.ai/mcp'));
  assert.ok(ruCard.includes('$9/mo Wholesale Club'));
});

test('official REC Lens SVG and 512x512 PNG assets are structurally valid', () => {
  const svg = fs.readFileSync(path.join(ROOT, 'assets/aiboom-rec-lens.svg'), 'utf8');
  assert.ok(svg.includes('<svg') && svg.includes('#D9381E') && svg.includes('#0B0D12'));

  const png = fs.readFileSync(path.join(ROOT, 'assets/aiboom-rec-lens-512.png'));
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'Valid PNG magic header');
  assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.equal(width, 512);
  assert.equal(height, 512);
});

// ---- Cloudflare Worker Thin REST Adapter Unit Tests ----

test('worker: resolveUpstreamOrigin enforces strict trusted allowlist (fail-closed)', () => {
  assert.equal(resolveUpstreamOrigin({}), 'https://aiboom.ai');
  assert.equal(resolveUpstreamOrigin({ UPSTREAM_ORIGIN: 'https://aiboom.ai' }), 'https://aiboom.ai');
  assert.equal(resolveUpstreamOrigin({ UPSTREAM_ORIGIN: 'https://getaireels.com' }), 'https://getaireels.com');

  for (const bad of [
    'http://aiboom.ai',
    'https://evil.example',
    'https://aiboom.ai:8443',
    'https://user:pass@aiboom.ai',
    'https://aiboom.ai/path',
    'https://aiboom.ai.evil.com',
    'not-a-url',
  ]) {
    assert.throws(() => resolveUpstreamOrigin({ UPSTREAM_ORIGIN: bad }), /allowlist|Invalid upstream/);
  }
});

test('worker: validatePublicHttpsUrls blocks SSRF, private hosts, raw IPs, and credentials', () => {
  assert.deepEqual(
    validatePublicHttpsUrls(['https://cdn.example.com/hero.png'], { field: 'imageUrls', maxCount: 4 }),
    ['https://cdn.example.com/hero.png'],
  );

  for (const bad of [
    'http://cdn.example.com/a.png',
    'https://localhost/a.png',
    'https://api.localhost/a.png',
    'https://printer.local/a.png',
    'https://service.internal/a.png',
    'https://127.0.0.1/a.png',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.1/a.png',
    'https://[::1]/a.png',
    'https://[::ffff:127.0.0.1]/a.png',
    'https://2130706433/a.png',
    'https://0x7f000001/a.png',
    'https://user:pass@cdn.example.com/a.png',
    'https://cdn.example.com:8443/a.png',
    'https://intranet/a.png',
  ]) {
    assert.throws(
      () => validatePublicHttpsUrls([bad], { field: 'imageUrls', maxCount: 4 }),
      /public domain https/,
      `Expected SSRF/unsafe URL rejection for ${bad}`,
    );
  }

  assert.throws(
    () => validatePublicHttpsUrls(Array.from({ length: 11 }, (_, i) => `https://cdn.example.com/${i}.png`), { field: 'imageUrls', maxCount: 10 }),
    /at most 10/,
  );
});

test('worker: healthz, OPTIONS preflight, 404, and 405 enforcement', async () => {
  const h = await handleRequest(new Request('https://adapter.example/healthz'), {});
  assert.equal(h.status, 200);
  const hJson = await h.json();
  assert.equal(hJson.ok, true);
  assert.equal(hJson.upstream, 'https://aiboom.ai');
  assert.equal(hJson.mcpProtocol, MCP_PROTOCOL_VERSION);

  const opt = await handleRequest(new Request('https://adapter.example/v1/models', { method: 'OPTIONS' }), {});
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get('access-control-allow-origin'), '*');

  const wrongMethod = await handleRequest(new Request('https://adapter.example/v1/models', { method: 'POST' }), {});
  assert.equal(wrongMethod.status, 405);
  assert.ok(wrongMethod.headers.get('allow')?.includes('GET'));

  const missing = await handleRequest(new Request('https://adapter.example/v1/does-not-exist'), {});
  assert.equal(missing.status, 404);
});

test('worker: GET /v1/models filters catalog compactly and strips internal API cost fields', async () => {
  const fakeCatalog = {
    total: 59,
    counts: { video: 29, photo: 27, audioTools: 3 },
    channel: 'web',
    currency: 'USD',
    affiliatePct: 20,
    welcomeBonusMonthlyUsd: 1,
    welcomeBonusAnnualUsd: 2,
    models: [
      {
        id: 'vivix_w12', name: 'Vivix W1.2', kind: 'video', cat: 'video', tier: 'top', tag: 'VIDEO · TOP',
        unit: '5s', seconds: 5, available: true, apiCostMicroUsd: 50000, apiUsd: 0.05, apiPrice: '$0.050',
        clubUsd: 0.06, retailUsd: 0.11, clubPrice: '$0.060', retailPrice: '$0.11',
      },
      {
        id: 'kling45', name: 'Kling 4.5 Preview', kind: 'video', cat: 'video', tier: 'top', tag: 'VIDEO · TOP',
        unit: '5s', seconds: 5, available: true, apiCostMicroUsd: 245000, apiUsd: 0.245, apiPrice: '$0.245',
        clubUsd: 0.294, retailUsd: 0.539, clubPrice: '$0.29', retailPrice: '$0.54',
      },
      {
        id: 'nano_banana_3', name: 'Nano Banana 3', kind: 'image', cat: 'photo', tier: 'top', tag: 'PHOTO · TOP',
        unit: '1 image', seconds: null, available: true, apiCostMicroUsd: 63000, apiUsd: 0.063,
        clubUsd: 0.0756, retailUsd: 0.1386, clubPrice: '$0.076', retailPrice: '$0.14',
      },
    ],
    plans: [{ id: 'club-month', priceUsd: 9 }],
    competitors: [{ id: 'higgsfield', monthlyUsd: 59 }],
    walletPacks: [{ id: 'wallet-usd-15', priceUsd: 15, eternal: true }],
  };

  let fetchedUrl = null;
  let fetchedInit = null;
  const mockFetch = async (url, init) => {
    fetchedUrl = url;
    fetchedInit = init;
    return new Response(JSON.stringify(fakeCatalog), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const res = await handleRequest(
    new Request('https://adapter.example/v1/models?category=video&q=kling&limit=5'),
    {},
    mockFetch,
  );
  assert.equal(res.status, 200);
  assert.equal(fetchedUrl, 'https://aiboom.ai/api/v2/wholesale/catalog?channel=web');
  assert.equal(fetchedInit.redirect, 'error');

  const body = await res.json();
  assert.equal(body.total, 59);
  assert.equal(body.matched, 1);
  assert.equal(body.returned, 1);
  assert.equal(body.models[0].id, 'kling45');
  assert.equal('apiUsd' in body.models[0], false, 'Internal apiUsd should be omitted');
  assert.equal('apiCostMicroUsd' in body.models[0], false, 'Internal apiCostMicroUsd should be omitted');
});

test('worker: POST /v1/quote/public validates input and proxies cleanly', async () => {
  const badCt = await handleRequest(
    new Request('https://adapter.example/v1/quote/public', { method: 'POST', body: '{}' }),
    {},
  );
  assert.equal(badCt.status, 415);

  const oversized = await handleRequest(
    new Request('https://adapter.example/v1/quote/public', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: 'vivix_w12', pad: 'x'.repeat(70_000) }),
    }),
    {},
  );
  assert.equal(oversized.status, 413);

  let sentBody = null;
  const mockFetch = async (url, init) => {
    assert.equal(url, 'https://aiboom.ai/api/v2/wholesale/quote');
    assert.equal(init.redirect, 'error');
    sentBody = JSON.parse(init.body);
    return new Response(JSON.stringify({
      modelId: 'kling45', name: 'Kling 4.5 Preview', kind: 'video', tier: 'top',
      seconds: 10, aspect: '16:9', quality: '1080p', resolution: '1080p', channel: 'web',
      apiUsd: 1.97, clubUsd: 2.364, retailUsd: 4.334, clubCredits: 123, retailCredits: 226,
      standardCredits: 630, effectiveUsd: 4.334, effectivePrice: '$4.33', effectiveCredits: 226,
      billingMode: 'retail_overflow', savingsUsd: 0,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const okRes = await handleRequest(
    new Request('https://adapter.example/v1/quote/public', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: 'kling45', seconds: 10, aspect: '16:9', resolution: '1080p', ignoredField: 'drop' }),
    }),
    {},
    mockFetch,
  );
  assert.equal(okRes.status, 200);
  assert.deepEqual(sentBody, { modelId: 'kling45', seconds: 10, aspect: '16:9', resolution: '1080p' });
  const qJson = await okRes.json();
  assert.equal(qJson.modelId, 'kling45');
  assert.equal('apiUsd' in qJson, false);
});

test('worker: authenticated MCP routes enforce Bearer auth, nested catalog unwrap, quoteToken guard, and secret redaction', async () => {
  // 1. Missing auth -> 401 + WWW-Authenticate
  const noAuth = await handleRequest(new Request('https://adapter.example/v1/mcp/catalog'), {});
  assert.equal(noAuth.status, 401);
  assert.ok(noAuth.headers.get('www-authenticate')?.includes('oauth-protected-resource'));

  const fakeToken = 'mcp_0123456789abcdef0123456789abcdef0123456789abcdef';

  // 2. Nested publicCatalog unwrap from real aiboom.ai/mcp structure
  const catalogFetch = async (url, init) => {
    assert.equal(url, 'https://aiboom.ai/mcp');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers['MCP-Protocol-Version'], MCP_PROTOCOL_VERSION);
    assert.equal(init.headers.Authorization, `Bearer ${fakeToken}`);
    const rpc = JSON.parse(init.body);
    assert.equal(rpc.method, 'tools/call');
    assert.equal(rpc.params.name, 'catalog');
    return new Response(JSON.stringify({
      jsonrpc: '2.0',
      id: rpc.id,
      result: {
        structuredContent: {
          models: {
            all: [{ id: 'vivix_w12', name: 'Vivix W1.2', kind: 'video', creditsPer5s: 25, available: true }],
            tools: [{ id: 'image_upscale', name: '4K Photo Upscale', kind: 'image', credits: 10, available: true, needsImage: true }],
            dubbing: [{ id: 'seed_audio_15', name: 'Seed Audio 1.5', kind: 'audio', available: true }],
            counts: { video: 29, image: 27, audio: 1, available: 57 },
          },
          note: 'Always call quote before start.',
        },
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const catRes = await handleRequest(
    new Request('https://adapter.example/v1/mcp/catalog?category=tool', {
      headers: { Authorization: `Bearer ${fakeToken}` },
    }),
    {},
    catalogFetch,
  );
  assert.equal(catRes.status, 200);
  assert.equal(catRes.headers.get('cache-control'), 'no-store');
  const catJson = await catRes.json();
  assert.equal(catJson.total, 3);
  assert.equal(catJson.matched, 1);
  assert.equal(catJson.models[0].id, 'image_upscale');

  // 3. /v1/mcp/start MUST reject missing quoteToken BEFORE upstream call
  let upstreamCalled = false;
  const startNoQuote = await handleRequest(
    new Request('https://adapter.example/v1/mcp/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fakeToken}` },
      body: JSON.stringify({ prompt: 'A misty harbor at dawn' }),
    }),
    {},
    async () => { upstreamCalled = true; throw new Error('should not call upstream'); },
  );
  assert.equal(startNoQuote.status, 400);
  assert.equal(upstreamCalled, false);

  // 4. /v1/mcp/start valid call forwards quoteToken, prompt, imageUrls cleanly
  const startOkFetch = async (_url, init) => {
    const rpc = JSON.parse(init.body);
    assert.equal(rpc.params.name, 'start');
    assert.equal(rpc.params.arguments.quoteToken, 'signed.quote.token');
    assert.deepEqual(rpc.params.arguments.imageUrls, ['https://cdn.example.com/frame1.png']);
    return new Response(JSON.stringify({
      jsonrpc: '2.0',
      id: rpc.id,
      result: {
        content: [{ type: 'text', text: JSON.stringify({ jobId: 'job_abc123', status: 'queued', modelId: 'vivix_w12', creditsSpent: 25 }) }],
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const startOk = await handleRequest(
    new Request('https://adapter.example/v1/mcp/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fakeToken}` },
      body: JSON.stringify({
        quoteToken: 'signed.quote.token',
        prompt: '35mm handheld shot of rain falling on wet cobblestones at dusk',
        imageUrls: ['https://cdn.example.com/frame1.png'],
      }),
    }),
    {},
    startOkFetch,
  );
  assert.equal(startOk.status, 200);
  const startJson = await startOk.json();
  assert.equal(startJson.jobId, 'job_abc123');

  // 5. /v1/mcp/status/{jobId} redacts any accidentally echoed token in upstream errors
  const leakyErrFetch = async (_url, init) => {
    const rpc = JSON.parse(init.body);
    return new Response(JSON.stringify({
      jsonrpc: '2.0',
      id: rpc.id,
      error: { code: -32010, message: `Upstream failed for Bearer ${fakeToken} (${fakeToken})`, data: { code: 'upstream_err' } },
    }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  };
  const statusErr = await handleRequest(
    new Request('https://adapter.example/v1/mcp/status/job_abc123', {
      headers: { Authorization: `Bearer ${fakeToken}` },
    }),
    {},
    leakyErrFetch,
  );
  assert.equal(statusErr.status, 400);
  const errJson = await statusErr.json();
  assert.equal(errJson.error.includes(fakeToken), false, 'Bearer token must NEVER leak into error responses');
  assert.ok(redactSecrets(`Bearer ${fakeToken}`).includes('[REDACTED]'));
});
