import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { parseYamlStrict } from './yaml-lite.mjs';
import { buildPluginZip, crc32 } from '../scripts/build-plugin-zip.mjs';
import {
  handleRequest,
  resolveUpstreamOrigin,
  validatePublicHttpsUrls,
  redactSecrets,
  MCP_PROTOCOL_VERSION,
} from '../worker/src/index.js';

const OPENAI_CATEGORIES = new Set([
  'Productivity',
  'Creativity',
  'Developer Tools',
  'Business & Operations',
  'Data & Analytics',
  'Communication',
  'Education & Research',
  'Security',
  'Finance',
  'Healthcare',
  'Travel',
  'Entertainment',
  'Other',
]);

function relativeLuminance(hex) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  assert.ok(m, `Expected 6-digit hex color, got ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const s = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hex1, hex2) {
  const l1 = relativeLuminance(hex1);
  const l2 = relativeLuminance(hex2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function assertSupportedText(val, label, { allowNewlines = false } = {}) {
  assert.equal(typeof val, 'string', `${label} must be a string`);
  assert.ok(val.trim().length > 0, `${label} must be non-empty`);
  if (!allowNewlines) {
    assert.equal(/[\r\n]/.test(val), false, `${label} must fit on one line`);
  }
  // Reject control chars (except \n when allowed) and Unicode line/paragraph separators
  const disallowed = allowNewlines
    ? /[\u0000-\u0009\u000B-\u001F\u007F\u2028\u2029]/
    : /[\u0000-\u001F\u007F\u2028\u2029]/;
  assert.equal(disallowed.test(val), false, `${label} contains unsupported control characters`);
}

function assertCleanHttpsUrl(val, label, { maxLen = 1024, allowFragment = false } = {}) {
  assertSupportedText(val, label);
  assert.ok(val.length <= maxLen, `${label} exceeds ${maxLen} chars`);
  const u = new URL(val);
  assert.equal(u.protocol, 'https:', `${label} must use https://`);
  assert.ok(u.hostname, `${label} must include host`);
  assert.equal(u.username, '', `${label} must not embed credentials`);
  assert.equal(u.password, '', `${label} must not embed credentials`);
  if (!allowFragment) {
    assert.equal(u.hash, '', `${label} must not contain a URL fragment`);
  }
}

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
    'plugin.json',
    'mcp.json',
    'skills/aiboom-studio/SKILL.md',
    'skills/get-started/SKILL.md',
    'scripts/build-plugin-zip.mjs',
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
    assert.equal(content.includes('$0.060'), false, `Stale "$0.060" price found in ${rel}`);
  }

  // OpenAPI example price matches live Vivix W1.2 Wholesale Club rate ($0.068)
  const openApiRaw = fs.readFileSync(path.join(ROOT, 'openapi-aiboom-gpt.yaml'), 'utf8');
  assert.ok(openApiRaw.includes('"$0.068"'), 'openapi-aiboom-gpt.yaml must cite live "$0.068" clubPrice example');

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

  // Russian 2026 setup card checks (chatgpt.com/plugins ZIP upload + remote OAuth 2.1 MCP)
  const ruCard = fs.readFileSync(path.join(ROOT, 'CHATGPT_SETUP_CARD_RU.md'), 'utf8');
  assert.ok(ruCard.includes('chatgpt.com/plugins'));
  assert.ok(ruCard.includes('platform.openai.com/plugins'));
  assert.ok(ruCard.includes('dist/chatgpt-aiboom-plugin.zip'));
  assert.ok(ruCard.includes('https://aiboom.ai/privacy'));
  assert.ok(ruCard.includes('https://aiboom.ai/terms'));
  assert.ok(ruCard.includes('https://aiboom.ai/mcp'));
  assert.ok(ruCard.includes('$9/mo Wholesale Club'));
});

test('plugin.json conforms strictly to Agent Plugins 1.0.0 & OpenAI 2026 directory submission rules', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8'));

  // Agent Plugins 1.0.0 strict top-level allowlist (additionalProperties: false)
  const ALLOWED_TOP_LEVEL = new Set([
    '$schema', 'name', 'version', 'description', 'author',
    'homepage', 'repository', 'license', 'keywords', 'extensions',
  ]);
  for (const key of Object.keys(manifest)) {
    assert.ok(ALLOWED_TOP_LEVEL.has(key), `Unexpected top-level key in plugin.json: ${key}`);
  }

  assert.equal(manifest.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.match(manifest.name, /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/);
  assert.ok(manifest.name.length >= 1 && manifest.name.length <= 64);
  assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
  assertSupportedText(manifest.description, 'description', { allowNewlines: true });
  assert.ok(manifest.description.length <= 1024);

  assert.ok(manifest.author && typeof manifest.author === 'object');
  for (const k of Object.keys(manifest.author)) {
    assert.ok(['name', 'email', 'url'].includes(k), `Unexpected author key: ${k}`);
  }
  assertSupportedText(manifest.author.name, 'author.name');
  assert.ok(manifest.author.name.length <= 120);
  assertSupportedText(manifest.author.email, 'author.email');
  assertCleanHttpsUrl(manifest.author.url, 'author.url', { maxLen: 2048 });
  assertCleanHttpsUrl(manifest.homepage, 'homepage', { maxLen: 2048 });
  assert.ok(Array.isArray(manifest.keywords) && manifest.keywords.length <= 25);

  const openai = manifest.extensions?.['com.openai'];
  assert.ok(openai && typeof openai === 'object', 'extensions["com.openai"] is required');
  assert.equal('apps' in openai, false, 'Public ZIP must NOT declare apps/.app.json');
  assert.equal('hooks' in openai, false, 'Public ZIP must NOT declare lifecycle hooks');

  // Onboarding skill check
  assert.ok(typeof openai.onboardingSkill === 'string' && openai.onboardingSkill.startsWith('./skills/'));
  assert.ok(fs.existsSync(path.join(ROOT, openai.onboardingSkill.slice(2))), 'onboardingSkill target must exist');

  // Interface / final directory submission limits
  const iface = openai.interface;
  assert.ok(iface && typeof iface === 'object');
  assertSupportedText(iface.displayName, 'interface.displayName');
  assert.ok(iface.displayName.length <= 30, `displayName is ${iface.displayName.length} chars (final limit <= 30)`);
  assertSupportedText(iface.shortDescription, 'interface.shortDescription');
  assert.ok(iface.shortDescription.length <= 30, `shortDescription is ${iface.shortDescription.length} chars (final limit <= 30)`);
  assertSupportedText(iface.longDescription, 'interface.longDescription', { allowNewlines: true });
  assert.ok(iface.longDescription.length <= 4000);
  assertSupportedText(iface.developerName, 'interface.developerName');
  assert.ok(iface.developerName.length <= 80);
  assert.ok(OPENAI_CATEGORIES.has(iface.category), `Unsupported OpenAI category: ${iface.category}`);

  assert.ok(Array.isArray(iface.capabilities) && iface.capabilities.length >= 1 && iface.capabilities.length <= 20);
  for (const cap of iface.capabilities) {
    assertSupportedText(cap, 'interface.capability');
    assert.ok(cap.length <= 120);
  }

  // Required public URLs
  assertCleanHttpsUrl(iface.websiteURL, 'interface.websiteURL');
  assertCleanHttpsUrl(iface.supportURL, 'interface.supportURL');
  assertCleanHttpsUrl(iface.privacyPolicyURL, 'interface.privacyPolicyURL');
  assertCleanHttpsUrl(iface.termsOfServiceURL, 'interface.termsOfServiceURL');
  assert.equal(iface.displayName, 'aiboom Studio');
  assert.equal(iface.websiteURL, 'https://aiboom.ai');
  assert.equal(iface.supportURL, 'https://aiboom.ai', 'supportURL must not point to /terms');
  assert.equal(iface.privacyPolicyURL, 'https://aiboom.ai/privacy');
  assert.equal(iface.termsOfServiceURL, 'https://aiboom.ai/terms');
  assert.equal(manifest.author.email, 'support@aiboom.ai');

  // Starter prompts (<= 3, unique, single-line, <= 128 chars, zero @mentions)
  assert.ok(Array.isArray(iface.defaultPrompt) && iface.defaultPrompt.length >= 1 && iface.defaultPrompt.length <= 3);
  const normalizedPrompts = new Set();
  for (const p of iface.defaultPrompt) {
    assertSupportedText(p, 'interface.defaultPrompt');
    assert.ok(p.length <= 128, `defaultPrompt exceeds 128 chars: ${p}`);
    assert.equal(/@[A-Za-z0-9_-]+/.test(p), false, `defaultPrompt must not contain @mention: ${p}`);
    const norm = p.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
    assert.equal(normalizedPrompts.has(norm), false, `Duplicate defaultPrompt: ${p}`);
    normalizedPrompts.add(norm);
  }

  // Brand color contrast >= 2:1 (OpenAI submission requirement)
  assert.ok(contrastRatio(iface.brandColor, '#FFFFFF') >= 2.0, 'brandColor must have >= 2:1 contrast vs white');
  assert.ok(contrastRatio(iface.brandColorDark, '#212121') >= 2.0, 'brandColorDark must have >= 2:1 contrast vs #212121');

  // Icons exist and are valid square PNGs (48..4096px, <= 5 MiB)
  for (const iconKey of ['logo', 'logoDark', 'composerIcon', 'composerIconDark']) {
    const rel = iface[iconKey];
    assert.ok(typeof rel === 'string' && rel.startsWith('./assets/'), `interface.${iconKey} must start with ./assets/`);
    const abs = path.join(ROOT, rel.slice(2));
    assert.ok(fs.existsSync(abs), `interface.${iconKey} target missing: ${rel}`);
    const buf = fs.readFileSync(abs);
    assert.ok(buf.length > 0 && buf.length <= 5 * 1024 * 1024, `interface.${iconKey} exceeds 5 MiB`);
    assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${iconKey}: valid PNG magic`);
    assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    assert.equal(w, h, `${iconKey}: icon must be square`);
    assert.ok(w >= 48 && w <= 4096, `${iconKey}: icon width ${w} must be 48..4096px`);
  }

  // Review test cases (5 positive, 3 negative, zero credentials in ZIP)
  const review = openai.review;
  assert.ok(review && typeof review === 'object');
  assert.equal('test_credentials' in review, false, 'ZIP must NEVER include test_credentials');
  assert.equal('reviewer_instructions' in review, false, 'ZIP must NEVER include reviewer_instructions');
  assert.equal(review.test_cases.positive.length, 5, 'Initial MCP review requires exactly 5 positive test cases');
  for (const tc of review.test_cases.positive) {
    assertSupportedText(tc.description, 'positive.description', { allowNewlines: true });
    assertSupportedText(tc.prompt, 'positive.prompt', { allowNewlines: true });
    assertSupportedText(tc.tools_triggered, 'positive.tools_triggered');
    assertSupportedText(tc.expected_behavior, 'positive.expected_behavior', { allowNewlines: true });
  }
  assert.equal(review.test_cases.negative.length, 3, 'Initial MCP review requires exactly 3 negative test cases');
  for (const tc of review.test_cases.negative) {
    assertSupportedText(tc.description, 'negative.description', { allowNewlines: true });
    assertSupportedText(tc.prompt, 'negative.prompt', { allowNewlines: true });
  }

  // Publication translations (subtitles <= 30 chars, single-line)
  const translations = openai.publication?.translations || {};
  for (const [locale, t] of Object.entries(translations)) {
    assertSupportedText(t.subtitle, `translations.${locale}.subtitle`);
    assert.ok(t.subtitle.length <= 30, `translations.${locale}.subtitle is ${t.subtitle.length} chars (must be <= 30)`);
    assertSupportedText(t.description, `translations.${locale}.description`, { allowNewlines: true });
    assert.ok(t.description.length <= 4000);
  }

  // Capability-focused description checks (OpenAI Directory 0-warning policy)
  assert.ok(iface.longDescription.includes('aiboom Studio'));
  assert.ok(/credit/i.test(iface.longDescription));
  assert.ok(/automatic credit refund/i.test(iface.longDescription));
  assert.ok(iface.longDescription.includes('https://aiboom.ai/mcp'));
});

test('OpenAI Directory 0-warning policy compliance across all packaged plugin ZIP text', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8'));

  // Collect all string leaf values from plugin.json (excluding structural $schema URL)
  const stringValues = [];
  function walkStrings(node, trail) {
    if (typeof node === 'string') {
      if (trail !== 'root.$schema') stringValues.push({ trail, text: node });
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, idx) => walkStrings(item, `${trail}[${idx}]`));
      return;
    }
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        walkStrings(v, `${trail}.${k}`);
      }
    }
  }
  walkStrings(manifest, 'root');

  const packagedDocs = [
    ...stringValues.map(({ trail, text }) => ({ label: `plugin.json:${trail}`, text })),
    { label: 'skills/aiboom-studio/SKILL.md', text: fs.readFileSync(path.join(ROOT, 'skills/aiboom-studio/SKILL.md'), 'utf8') },
    { label: 'skills/get-started/SKILL.md', text: fs.readFileSync(path.join(ROOT, 'skills/get-started/SKILL.md'), 'utf8') },
    { label: 'LICENSE', text: fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8') },
  ];

  // Finding 1: zero pricing, subscriptions, or promotional / free-credit claims
  const finding1Pricing = [
    /\$\s*\d/,
    /\/mo\b/i,
    /\/yr\b/i,
    /\bwholesale\s+club\b/i,
    /\bsubscription/i,
    /\bfree\s+credit/i,
    /\bwallet\b/i,
    /\bdiscount/i,
    /\bpromo(?:tion)?\b/i,
    /подписк/i,
    /бесплатн/i,
    /кошел[её]к/i,
    /оптовы/i,
    /grátis|\bgratis\b/i,
    /suscripci|assinatura|carteira|billetera/i,
  ];

  // Finding 2: zero comparative or disparaging claims
  const finding2Comparisons = [
    /\bcheaper\b/i,
    /\bbetter\s+than\b/i,
    /\bfaster\s+than\b/i,
    /\bvs\.?\b/i,
    /\bcompetitor/i,
    /дешевле/i,
    /mais\s+barat|más\s+barat/i,
  ];

  // Finding 3: zero third-party AI assistant, model, or platform brand names
  const finding3ThirdPartyBrands = [
    /\bhiggsfield\b/i,
    /\brunway\b/i,
    /\bkling\b/i,
    /\bvivix\b/i,
    /\bhappywan\b/i,
    /\bmagi-?2\b/i,
    /\bseedance\b/i,
    /\bsuno\b/i,
    /\bnano[\s_-]*banana\b/i,
    /\bflux\b/i,
    /\bideogram\b/i,
    /\bseed[\s_-]*audio\b/i,
    /\bseedream\b/i,
    /\bchatgpt\b/i,
    /\bcodex\b/i,
    /\bopenai\b/i,
    /\bclaude\b/i,
    /\bgemini\b/i,
    /\banthropic\b/i,
    /\bmidjourney\b/i,
    /\bsora\b/i,
    /\bveo\b/i,
    /\bluma\b/i,
    /\bpika\b/i,
    /\belevenlabs\b/i,
    /\bunreal\s+engine\b/i,
    /\bgpt\b/i,
    /\bgoogle\b/i,
    /\bapple\b/i,
    /\btelegram\b/i,
  ];

  for (const { label, text } of packagedDocs) {
    for (const re of finding1Pricing) {
      assert.equal(re.test(text), false, `Policy Finding 1 (pricing/promo) ${re} found in ${label}`);
    }
    for (const re of finding2Comparisons) {
      assert.equal(re.test(text), false, `Policy Finding 2 (comparison) ${re} found in ${label}`);
    }
    for (const re of finding3ThirdPartyBrands) {
      assert.equal(re.test(text), false, `Policy Finding 3 (third-party brand) ${re} found in ${label}`);
    }
  }
});

test('mcp.json conforms strictly to Agent Plugins 1.0.0 & OpenAI 2026 OAuth 2.1 DCR config', () => {
  const mcp = JSON.parse(fs.readFileSync(path.join(ROOT, 'mcp.json'), 'utf8'));
  assert.deepEqual(Object.keys(mcp).sort(), ['$schema', 'mcpServers']);
  assert.equal(mcp.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');

  const serverNames = Object.keys(mcp.mcpServers);
  assert.deepEqual(serverNames, ['aiboom'], 'Public plugin must declare exactly one remote MCP server');

  const srv = mcp.mcpServers.aiboom;
  assert.equal(srv.type, 'streamable-http');
  assert.equal(srv.url, 'https://aiboom.ai/mcp');
  assertCleanHttpsUrl(srv.url, 'mcpServers.aiboom.url');
  assert.equal('headers' in srv, false, 'Public remote MCP submissions must not include headers');

  const auth = srv.extensions?.['com.openai']?.auth;
  assert.ok(auth && typeof auth === 'object');
  assert.equal(auth.type, 'oauth');
  assert.equal(auth.authorizationUrl, 'https://aiboom.ai/oauth/authorize');
  assert.equal(auth.tokenUrl, 'https://aiboom.ai/oauth/token');
  assert.equal(auth.registrationUrl, 'https://aiboom.ai/oauth/register');
  assert.equal(auth.authorizationServerBase, 'https://aiboom.ai');
  assert.equal(auth.resource, 'https://aiboom.ai/mcp');
  assertCleanHttpsUrl(auth.authorizationUrl, 'auth.authorizationUrl');
  assertCleanHttpsUrl(auth.tokenUrl, 'auth.tokenUrl');
  assertCleanHttpsUrl(auth.registrationUrl, 'auth.registrationUrl');
  assert.deepEqual(auth.client, { mode: 'dcr' }, 'For DCR, client object must contain only { mode: "dcr" }');
  assert.deepEqual(auth.baseScopes, ['read', 'generate']);
  assert.equal('clientSecret' in auth, false, 'Never put clientSecret in ZIP');
});

test('bundled skills under skills/ conform to Agent Skills & OpenAI skill rules', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8'));
  const skillsRoot = path.join(ROOT, 'skills');
  const entries = fs.readdirSync(skillsRoot, { withFileTypes: true });
  assert.ok(entries.length >= 1, 'At least one skill directory is required');

  const seenNames = new Set();
  for (const dirent of entries) {
    assert.equal(dirent.name.startsWith('.'), false, `Hidden dir not allowed: ${dirent.name}`);
    assert.ok(dirent.isDirectory() && !dirent.isSymbolicLink(), `skills/${dirent.name} must be a real directory`);
    const skillPath = path.join(skillsRoot, dirent.name, 'SKILL.md');
    const raw = fs.readFileSync(skillPath, 'utf8');
    const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]+)$/.exec(raw);
    assert.ok(fmMatch, `${skillPath} must have YAML frontmatter and non-empty body`);
    const fm = parseYamlStrict(fmMatch[1]);
    assertSupportedText(fm.name, `${dirent.name}.name`);
    assert.equal(fm.name, dirent.name, `Skill frontmatter name "${fm.name}" must match directory name "${dirent.name}"`);
    assertSupportedText(fm.description, `${dirent.name}.description`);
    assert.ok(fm.description.length <= 1024, `${dirent.name}.description must be <= 1024 chars`);
    assert.ok(fmMatch[2].trim().length > 0, `${dirent.name} body must be non-empty`);
    const combinedId = `${manifest.name}:${fm.name}`;
    assert.ok(combinedId.length <= 64, `Combined skill identity exceeds 64 chars: ${combinedId}`);
    assert.equal(seenNames.has(fm.name), false, `Duplicate skill name: ${fm.name}`);
    seenNames.add(fm.name);
  }
  assert.ok(seenNames.has('aiboom-studio'));
  assert.ok(seenNames.has('get-started'));
});

test('build-plugin-zip CRC32 matches IEEE 802.3 vector and rejects unsafe inputs', () => {
  // Standard IEEE 802.3 CRC-32 check value for ASCII "123456789"
  assert.equal(crc32(Buffer.from('123456789', 'ascii')), 0xcbf43926);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aiboom-zip-neg-'));
  try {
    // 1. Safe build with .DS_Store inside skills/ must succeed (ignored cleanly)
    const validDir = path.join(tmpRoot, 'valid');
    fs.mkdirSync(path.join(validDir, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(validDir, 'skills', 'demo'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'assets/aiboom-rec-lens-512.png'), path.join(validDir, 'assets/aiboom-rec-lens-512.png'));
    fs.copyFileSync(path.join(ROOT, 'mcp.json'), path.join(validDir, 'mcp.json'));
    fs.writeFileSync(path.join(validDir, 'skills', '.DS_Store'), 'junk');
    fs.writeFileSync(path.join(validDir, 'skills', 'demo', 'SKILL.md'), '---\nname: demo\ndescription: Demo\n---\nBody\n');
    fs.writeFileSync(
      path.join(validDir, 'plugin.json'),
      JSON.stringify({
        $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
        name: 'demo',
        extensions: { 'com.openai': { interface: { logo: './assets/aiboom-rec-lens-512.png' } } },
      }),
    );
    const ok = buildPluginZip({ rootDir: validDir, outFile: path.join(tmpRoot, 'ok.zip') });
    assert.equal(ok.entries.some((e) => e.path.includes('.DS_Store')), false);

    // 2. Hidden directory in skills/ must be rejected
    fs.mkdirSync(path.join(validDir, 'skills', '.hidden'), { recursive: true });
    assert.throws(
      () => buildPluginZip({ rootDir: validDir, outFile: path.join(tmpRoot, 'bad-hidden.zip') }),
      /Hidden entry/,
    );
    fs.rmSync(path.join(validDir, 'skills', '.hidden'), { recursive: true, force: true });

    // 3. Path traversal in interface.logo must be rejected
    fs.writeFileSync(
      path.join(validDir, 'plugin.json'),
      JSON.stringify({
        $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
        name: 'demo',
        extensions: { 'com.openai': { interface: { logo: './assets/../../etc/passwd' } } },
      }),
    );
    assert.throws(
      () => buildPluginZip({ rootDir: validDir, outFile: path.join(tmpRoot, 'bad-trav.zip') }),
      /unsafe path segments/,
    );

    // 4. Symlinked parent directory escaping plugin root must be rejected
    const outsideDir = path.join(tmpRoot, 'outside');
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'assets/aiboom-rec-lens-512.png'), path.join(outsideDir, 'escape.png'));
    fs.rmSync(path.join(validDir, 'assets'), { recursive: true, force: true });
    fs.symlinkSync(outsideDir, path.join(validDir, 'assets'));
    fs.writeFileSync(
      path.join(validDir, 'plugin.json'),
      JSON.stringify({
        $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
        name: 'demo',
        extensions: { 'com.openai': { interface: { logo: './assets/escape.png' } } },
      }),
    );
    assert.throws(
      () => buildPluginZip({ rootDir: validDir, outFile: path.join(tmpRoot, 'bad-sym.zip') }),
      /escapes plugin root via symlink/,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('dist/chatgpt-aiboom-plugin.zip builds deterministically and passes full ZIP integrity & content checks', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiboom-zip-test-'));
  const tmpZip1 = path.join(tmpDir, 'build1.zip');
  const tmpZip2 = path.join(tmpDir, 'build2.zip');
  const committedZipPath = path.join(ROOT, 'dist', 'chatgpt-aiboom-plugin.zip');

  try {
    const build1 = buildPluginZip({ outFile: tmpZip1 });
    const build2 = buildPluginZip({ outFile: tmpZip2 });
    assert.equal(build2.sha256, build1.sha256, 'ZIP build must be byte-for-byte deterministic');
    assert.ok(build1.bytes > 0 && build1.bytes < 100 * 1024 * 1024);

    // Committed dist/chatgpt-aiboom-plugin.zip must exist and match fresh deterministic build byte-for-byte
    assert.ok(fs.existsSync(committedZipPath), 'dist/chatgpt-aiboom-plugin.zip must be built (run npm run build:zip)');
    const committedSha = crypto.createHash('sha256').update(fs.readFileSync(committedZipPath)).digest('hex');
    assert.equal(committedSha, build1.sha256, 'dist/chatgpt-aiboom-plugin.zip is stale — run npm run build:zip');

    // Verify with unzip -t when available
    try {
      const unzipOut = execFileSync('unzip', ['-t', committedZipPath], { encoding: 'utf8' });
      assert.ok(unzipOut.includes('No errors detected'), 'unzip -t must report zero errors');
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }

    // Deep inspection via Python zipfile: paths, compression, CRC, Unix mode, byte-for-byte source equality
    const pyInspect = execFileSync(
      'python3',
      [
        '-c',
        `
import json, sys, zipfile
zf = zipfile.ZipFile(sys.argv[1], 'r')
bad = zf.testzip()
assert bad is None, f"Corrupt member: {bad}"
members = []
for info in zf.infolist():
    members.append({
        "name": info.filename,
        "size": info.file_size,
        "flag_bits": info.flag_bits,
        "external_attr": info.external_attr,
    })
print(json.dumps(members))
`,
        committedZipPath,
      ],
      { encoding: 'utf8' },
    );

    const members = JSON.parse(pyInspect);
    const names = members.map((m) => m.name);
    assert.deepEqual(names, [
      'LICENSE',
      'assets/aiboom-rec-lens-512.png',
      'mcp.json',
      'plugin.json',
      'skills/aiboom-studio/SKILL.md',
      'skills/get-started/SKILL.md',
    ]);

    const seenLower = new Set();
    for (const m of members) {
      assert.equal((m.flag_bits & 0x1) !== 0, false, `Archive entry must not be encrypted: ${m.name}`);
      assert.equal((m.external_attr >>> 16), 0o100644, `Archive entry must have regular Unix mode 0644: ${m.name}`);
      assert.equal(m.name.includes('\\'), false, `No backslashes allowed: ${m.name}`);
      assert.equal(m.name.startsWith('/'), false, `No absolute paths allowed: ${m.name}`);
      assert.equal(m.name.split('/').includes('..'), false, `No .. segments allowed: ${m.name}`);
      assert.equal(m.name.split('/').includes(''), false, `No empty path segments allowed: ${m.name}`);
      assert.ok(m.name.split('/').length <= 20, `Path depth <= 20: ${m.name}`);
      const lower = m.name.normalize('NFC').toLowerCase();
      assert.equal(seenLower.has(lower), false, `Normalization collision: ${m.name}`);
      seenLower.add(lower);

      // Byte-for-byte comparison with source file (using python3 zipfile so it works without unzip CLI too)
      const extracted = execFileSync(
        'python3',
        ['-c', 'import sys, zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))', committedZipPath, m.name],
      );
      const source = fs.readFileSync(path.join(ROOT, m.name));
      assert.deepEqual(extracted, source, `ZIP member ${m.name} must match source file byte-for-byte`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('live smoke against https://aiboom.ai (run with AIBOOM_LIVE_SMOKE=1)', { skip: process.env.AIBOOM_LIVE_SMOKE !== '1' }, async () => {
  const mcp = JSON.parse(fs.readFileSync(path.join(ROOT, 'mcp.json'), 'utf8'));
  const authCfg = mcp.mcpServers.aiboom.extensions['com.openai'].auth;
  const fetchOpts = () => ({ signal: AbortSignal.timeout(10_000) });

  // 1. OAuth 2.1 Authorization Server Metadata matches mcp.json 1:1
  const asRes = await fetch('https://aiboom.ai/.well-known/oauth-authorization-server', fetchOpts());
  assert.equal(asRes.status, 200);
  const asJson = await asRes.json();
  assert.equal(asJson.issuer, authCfg.authorizationServerBase);
  assert.equal(asJson.authorization_endpoint, authCfg.authorizationUrl);
  assert.equal(asJson.token_endpoint, authCfg.tokenUrl);
  assert.equal(asJson.registration_endpoint, authCfg.registrationUrl);
  assert.ok(asJson.code_challenge_methods_supported.includes('S256'));
  for (const scope of authCfg.baseScopes) {
    assert.ok(asJson.scopes_supported.includes(scope), `Live server must support scope ${scope}`);
  }

  // 2. OAuth Protected Resource Metadata matches https://aiboom.ai/mcp
  const prRes = await fetch('https://aiboom.ai/.well-known/oauth-protected-resource', fetchOpts());
  assert.equal(prRes.status, 200);
  const prJson = await prRes.json();
  assert.equal(prJson.resource, 'https://aiboom.ai/mcp');

  // 3. Public MCP tool discovery returns all 4 tools & oauthRequired=true
  const toolsRes = await fetch('https://aiboom.ai/mcp/tools', fetchOpts());
  assert.equal(toolsRes.status, 200);
  const toolsJson = await toolsRes.json();
  assert.equal(toolsJson.oauthRequired, true);
  assert.deepEqual(toolsJson.tools.map((t) => t.name).sort(), ['catalog', 'quote', 'start', 'status']);

  // 4. Unauthenticated POST /mcp returns 401 with Bearer resource_metadata challenge
  const mcpRes = await fetch('https://aiboom.ai/mcp', {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'smoke', version: '1.0' } },
    }),
  });
  assert.equal(mcpRes.status, 401);
  const wwwAuth = mcpRes.headers.get('www-authenticate') || '';
  assert.ok(wwwAuth.includes('Bearer') && wwwAuth.includes('oauth-protected-resource'));

  // 5. Legal & public listing URLs return HTTP 200
  for (const url of ['https://aiboom.ai', 'https://aiboom.ai/privacy', 'https://aiboom.ai/terms']) {
    const r = await fetch(url, fetchOpts());
    assert.equal(r.status, 200, `${url} must return HTTP 200`);
  }

  // 6. Live catalog confirms active multi-category models, canonical IDs, and formatted USD prices
  const catRes = await fetch('https://aiboom.ai/api/v2/wholesale/catalog', fetchOpts());
  assert.equal(catRes.status, 200);
  const catJson = await catRes.json();
  assert.ok(catJson.total >= 50, `Expected >= 50 live models, got ${catJson.total}`);
  assert.ok(catJson.counts.video > 0 && catJson.counts.photo > 0 && catJson.counts.audioTools > 0);
  const vivix = catJson.models.find((m) => m.id === 'vivix_w12');
  assert.ok(vivix, 'vivix_w12 must exist in live catalog');
  assert.match(vivix.clubPrice, /^\$\d+\.\d{2,3}$/);
  assert.ok(catJson.models.some((m) => m.id === 'suno-v6'), 'suno-v6 must exist in live catalog');
  assert.ok(catJson.models.some((m) => m.id === 'kling45'), 'kling45 must exist in live catalog');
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
        clubUsd: 0.0675, retailUsd: 0.11, clubPrice: '$0.068', retailPrice: '$0.11',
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
