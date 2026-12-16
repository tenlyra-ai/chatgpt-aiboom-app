#!/usr/bin/env node
/**
 * Deterministic zero-dependency builder for dist/chatgpt-aiboom-plugin.zip
 * Follows OpenAI's 2026 ChatGPT & Codex Agent Plugins 1.0 ZIP specification:
 *   - plugin.json (root)
 *   - mcp.json (root)
 *   - LICENSE (root, when present)
 *   - assets/<referenced square icon(s)>
 *   - skills/<skill-name>/SKILL.md
 *
 * Zero external packages or OS-specific zip flags: emits clean POSIX forward-slash
 * entries, fixed timestamps, 0644 file modes, strict symlink/traversal containment,
 * icon & archive limit checks, and verified CRC32 checksums.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'dist', 'chatgpt-aiboom-plugin.zip');

// OpenAI directory ZIP limits + ZIP32 structural bounds
const MAX_ENTRIES = 5000;
const MAX_MEMBER_BYTES = 100 * 1024 * 1024; // 100 MiB
const MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MiB
const MAX_COMPRESSED_ZIP_BYTES = 100 * 1024 * 1024; // 100 MB
const MAX_ICON_BYTES = 5 * 1024 * 1024; // 5 MiB
const MIN_ICON_DIM = 48;
const MAX_ICON_DIM = 4096;
const ALLOWED_ICON_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg']);
const IGNORED_OS_JUNK = new Set(['.DS_Store', 'Thumbs.db']);

// Fixed reproducible DOS timestamp: 2026-12-16 00:00:00 UTC
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 16;

// Precomputed standard IEEE 802.3 CRC32 table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function cmpCodePoint(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function assertContainedRealpath(absPath, realRoot, label) {
  let realTarget;
  try {
    realTarget = fs.realpathSync(absPath);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      throw new Error(`${label} target does not exist: ${absPath}`);
    }
    throw err;
  }
  const rel = path.relative(realRoot, realTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`${label} escapes plugin root via symlink: ${absPath}`);
  }
  return realTarget;
}

function assertSafeRelativePackagePath(relPath, label, rootDir, realRoot) {
  if (typeof relPath !== 'string' || !relPath.startsWith('./')) {
    throw new Error(`${label} must be a "./"-prefixed relative path, got: ${String(relPath)}`);
  }
  const normalized = relPath.slice(2);
  if (
    !normalized ||
    normalized.includes('\\') ||
    normalized.startsWith('/') ||
    normalized.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')
  ) {
    throw new Error(`${label} contains unsafe path segments: ${relPath}`);
  }
  const abs = path.resolve(rootDir, normalized);
  const relFromRoot = path.relative(rootDir, abs);
  if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
    throw new Error(`${label} escapes plugin root: ${relPath}`);
  }
  if (!fs.existsSync(abs)) {
    throw new Error(`${label} file does not exist: ${relPath}`);
  }
  const lstat = fs.lstatSync(abs);
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new Error(`${label} must resolve to a regular non-symlink file: ${relPath}`);
  }
  assertContainedRealpath(abs, realRoot, label);
  return { zipPath: normalized, absPath: abs };
}

function validateBrandingIcon(zipPath, absPath, label) {
  if (!zipPath.startsWith('assets/')) {
    throw new Error(`${label} must live under ./assets/, got: ./${zipPath}`);
  }
  const ext = path.extname(zipPath).toLowerCase();
  if (!ALLOWED_ICON_EXTS.has(ext)) {
    throw new Error(`${label} has unsupported icon extension (${ext}): ./${zipPath}`);
  }
  const buf = fs.readFileSync(absPath);
  if (buf.length === 0 || buf.length > MAX_ICON_BYTES) {
    throw new Error(`${label} size (${buf.length} bytes) must be 1..${MAX_ICON_BYTES} bytes`);
  }
  if (ext === '.png') {
    const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (buf.length < 24 || pngMagic.some((b, i) => buf[i] !== b) || buf.subarray(12, 16).toString('ascii') !== 'IHDR') {
      throw new Error(`${label} is not a valid PNG file: ./${zipPath}`);
    }
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width !== height || width < MIN_ICON_DIM || width > MAX_ICON_DIM) {
      throw new Error(`${label} PNG must be square and ${MIN_ICON_DIM}..${MAX_ICON_DIM}px, got ${width}x${height}`);
    }
  }
}

function collectPluginEntries(rootDir = ROOT) {
  const realRoot = fs.realpathSync(rootDir);
  const pluginJsonPath = path.join(rootDir, 'plugin.json');
  const mcpJsonPath = path.join(rootDir, 'mcp.json');
  if (!fs.existsSync(pluginJsonPath)) throw new Error('Missing root plugin.json');
  if (!fs.existsSync(mcpJsonPath)) throw new Error('Missing root mcp.json');
  assertContainedRealpath(pluginJsonPath, realRoot, 'plugin.json');
  assertContainedRealpath(mcpJsonPath, realRoot, 'mcp.json');

  const manifest = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
  const mcpConfig = JSON.parse(fs.readFileSync(mcpJsonPath, 'utf8'));

  if (manifest.$schema !== 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json') {
    throw new Error(`Unexpected plugin.json $schema: ${manifest.$schema}`);
  }
  if (mcpConfig.$schema !== 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json') {
    throw new Error(`Unexpected mcp.json $schema: ${mcpConfig.$schema}`);
  }

  const fileMap = new Map();
  fileMap.set('plugin.json', pluginJsonPath);
  fileMap.set('mcp.json', mcpJsonPath);

  // Include root LICENSE when present and regular non-symlink file
  const licensePath = path.join(rootDir, 'LICENSE');
  if (fs.existsSync(licensePath)) {
    const lstat = fs.lstatSync(licensePath);
    if (!lstat.isSymbolicLink() && lstat.isFile()) {
      assertContainedRealpath(licensePath, realRoot, 'LICENSE');
      fileMap.set('LICENSE', licensePath);
    }
  }

  // Include and validate all branding assets referenced in extensions["com.openai"].interface
  const openaiExt = manifest.extensions?.['com.openai'] || {};
  const iface = openaiExt.interface || {};
  for (const field of ['logo', 'logoDark', 'composerIcon', 'composerIconDark']) {
    if (iface[field]) {
      const { zipPath, absPath } = assertSafeRelativePackagePath(iface[field], `interface.${field}`, rootDir, realRoot);
      validateBrandingIcon(zipPath, absPath, `interface.${field}`);
      fileMap.set(zipPath, absPath);
    }
  }

  // Validate onboardingSkill if declared (must reside inside skills/<name>/SKILL.md)
  if (openaiExt.onboardingSkill) {
    const { zipPath, absPath } = assertSafeRelativePackagePath(
      openaiExt.onboardingSkill,
      'extensions.com.openai.onboardingSkill',
      rootDir,
      realRoot,
    );
    if (!/^skills\/[^/]+\/SKILL\.md$/.test(zipPath)) {
      throw new Error(`extensions.com.openai.onboardingSkill must point to ./skills/<skill>/SKILL.md, got: ./${zipPath}`);
    }
    fileMap.set(zipPath, absPath);
  }

  // Collect all immediate child skill directories containing SKILL.md
  const skillsDir = path.join(rootDir, 'skills');
  if (!fs.existsSync(skillsDir) || fs.lstatSync(skillsDir).isSymbolicLink() || !fs.statSync(skillsDir).isDirectory()) {
    throw new Error('Missing or invalid root skills/ directory');
  }
  assertContainedRealpath(skillsDir, realRoot, 'skills/');

  const skillDirs = fs
    .readdirSync(skillsDir, { withFileTypes: true })
    .sort((a, b) => cmpCodePoint(a.name, b.name));

  let skillCount = 0;
  for (const dirent of skillDirs) {
    if (IGNORED_OS_JUNK.has(dirent.name)) continue;
    if (dirent.name.startsWith('.')) {
      throw new Error(`Hidden entry inside skills/ is not allowed: skills/${dirent.name}`);
    }
    if (dirent.isSymbolicLink() || !dirent.isDirectory()) {
      throw new Error(`skills/ may contain only real skill directories, found: skills/${dirent.name}`);
    }
    const skillFolder = path.join(skillsDir, dirent.name);
    assertContainedRealpath(skillFolder, realRoot, `skills/${dirent.name}`);
    const skillMd = path.join(skillFolder, 'SKILL.md');
    if (!fs.existsSync(skillMd) || fs.lstatSync(skillMd).isSymbolicLink() || !fs.statSync(skillMd).isFile()) {
      throw new Error(`Skill directory missing regular SKILL.md: skills/${dirent.name}`);
    }
    skillCount++;

    const walk = (dir, prefix) => {
      const entries = fs
        .readdirSync(dir, { withFileTypes: true })
        .sort((a, b) => cmpCodePoint(a.name, b.name));
      for (const e of entries) {
        if (IGNORED_OS_JUNK.has(e.name)) continue;
        if (e.name.startsWith('.')) {
          throw new Error(`Hidden file/directory inside skill is not allowed: ${prefix}/${e.name}`);
        }
        const full = path.join(dir, e.name);
        const relZip = `${prefix}/${e.name}`;
        if (e.isSymbolicLink()) {
          throw new Error(`Symlink not allowed in plugin archive: ${relZip}`);
        }
        assertContainedRealpath(full, realRoot, relZip);
        if (e.isDirectory()) {
          walk(full, relZip);
        } else if (e.isFile()) {
          fileMap.set(relZip, full);
        }
      }
    };
    walk(skillFolder, `skills/${dirent.name}`);
  }

  if (skillCount === 0) {
    throw new Error('Plugin archive must include at least one valid skill under skills/');
  }

  const sorted = [...fileMap.entries()].sort(([a], [b]) => cmpCodePoint(a, b));
  if (sorted.length > MAX_ENTRIES || sorted.length > 0xffff) {
    throw new Error(`Archive entry count ${sorted.length} exceeds limit (${MAX_ENTRIES})`);
  }

  // Case-insensitive + Unicode NFC normalization collision guard & size bounds
  const seenNormalized = new Set();
  let totalUncompressed = 0;
  const collected = [];
  for (const [zipPath, absPath] of sorted) {
    const norm = zipPath.normalize('NFC').toLowerCase();
    if (seenNormalized.has(norm)) {
      throw new Error(`Archive path normalization collision: ${zipPath}`);
    }
    seenNormalized.add(norm);
    const data = fs.readFileSync(absPath);
    if (data.length > MAX_MEMBER_BYTES) {
      throw new Error(`Archive entry ${zipPath} (${data.length} bytes) exceeds 100 MiB limit`);
    }
    totalUncompressed += data.length;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      throw new Error(`Total uncompressed archive size (${totalUncompressed} bytes) exceeds 512 MiB limit`);
    }
    collected.push({ zipPath, absPath, data });
  }
  return collected;
}

function buildZipBuffer(entries) {
  if (entries.length === 0 || entries.length > MAX_ENTRIES || entries.length > 0xffff) {
    throw new Error(`Unsupported ZIP entry count: ${entries.length}`);
  }

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { zipPath, data } of entries) {
    const nameBuf = Buffer.from(zipPath, 'utf8');
    if (nameBuf.length > 0xffff) {
      throw new Error(`ZIP entry path too long: ${zipPath}`);
    }
    const crc = crc32(data);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    // Store already-compressed files (like PNG) when deflate doesn't shrink them
    const useDeflate = deflated.length < data.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : data;
    const flags = 0x0800; // UTF-8 filename encoding

    if (data.length > 0xffffffff || payload.length > 0xffffffff || offset > 0xffffffff) {
      throw new Error(`ZIP32 size/offset overflow while packing ${zipPath}`);
    }

    // Local File Header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(DOS_TIME, 10);
    lfh.writeUInt16LE(DOS_DATE, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, payload);

    // Central Directory Header (46 bytes + filename)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE((3 << 8) | 20, 4); // Unix (3), zip 2.0
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flags, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(DOS_TIME, 12);
    cdh.writeUInt16LE(DOS_DATE, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38); // Unix regular file 0644
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  if (centralDir.length > 0xffffffff || offset > 0xffffffff) {
    throw new Error('ZIP32 central directory overflow');
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const out = Buffer.concat([...localParts, centralDir, eocd]);
  if (out.length > MAX_COMPRESSED_ZIP_BYTES) {
    throw new Error(`Compressed ZIP size (${out.length} bytes) exceeds 100 MB limit`);
  }
  return out;
}

export function buildPluginZip({ rootDir = ROOT, outFile = DEFAULT_OUT } = {}) {
  const entries = collectPluginEntries(rootDir);
  const zipBuffer = buildZipBuffer(entries);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, zipBuffer);

  const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');
  return {
    outFile,
    bytes: zipBuffer.length,
    sha256,
    entries: entries.map(({ zipPath, data }) => ({ path: zipPath, bytes: data.length })),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outArg = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_OUT;
  const result = buildPluginZip({ outFile: outArg });
  console.log(`Built ${result.outFile} (${result.bytes} bytes, sha256=${result.sha256})`);
  for (const e of result.entries) {
    console.log(`  - ${e.path} (${e.bytes} bytes)`);
  }
}
