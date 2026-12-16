/**
 * Zero-dependency strict YAML 1.2 block parser for OpenAPI 3.1 validation in Node.js 20+.
 * Supports: block mappings, block sequences, folded (>) and literal (|) block scalars,
 * inline empty containers ([] / {}), single/double-quoted strings, booleans, numbers,
 * null, comments, and duplicate-key / indentation error detection.
 */

function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inDouble) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'" && line[i + 1] === "'") { i++; continue; }
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === '' || s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === '[]') return [];
  if (s === '{}') return {};
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return JSON.parse(s);
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)) {
    return Number(s);
  }
  return s;
}

function splitKeyValue(text) {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inDouble) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'" && text[i + 1] === "'") { i++; continue; }
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === ':' && (i === text.length - 1 || /\s/.test(text[i + 1]))) {
      const rawKey = text.slice(0, i).trim();
      const rawVal = text.slice(i + 1).trim();
      const key = String(parseScalar(rawKey));
      return { key, rawVal };
    }
  }
  return null;
}

export function parseYamlStrict(source) {
  const rawLines = String(source).replace(/\r\n/g, '\n').split('\n');
  const lines = [];
  for (let idx = 0; idx < rawLines.length; idx++) {
    const raw = rawLines[idx];
    if (raw.includes('\t') && /^\s*\t/.test(raw)) {
      throw new SyntaxError(`YAML tab indentation not allowed on line ${idx + 1}`);
    }
    const clean = stripComment(raw);
    if (!clean.trim()) {
      lines.push({ lineNo: idx + 1, indent: -1, text: '', raw });
    } else {
      const indent = clean.match(/^ */)[0].length;
      lines.push({ lineNo: idx + 1, indent, text: clean.slice(indent).trimEnd(), raw });
    }
  }

  let pos = 0;
  const skipBlank = () => {
    while (pos < lines.length && lines[pos].indent === -1) pos++;
  };

  function parseBlockScalar(parentIndent, style) {
    const mode = style[0]; // '>' or '|'
    const chomp = style[1] || ''; // '-' or '+' or ''
    const blockLines = [];
    let blockIndent = null;

    while (pos < lines.length) {
      const cur = lines[pos];
      if (cur.indent === -1) {
        blockLines.push('');
        pos++;
        continue;
      }
      if (cur.indent <= parentIndent) break;
      if (blockIndent === null) blockIndent = cur.indent;
      if (cur.indent < blockIndent) {
        throw new SyntaxError(`Invalid block scalar indentation on line ${cur.lineNo}`);
      }
      blockLines.push(cur.raw.slice(blockIndent));
      pos++;
    }

    let trailingBlanks = 0;
    while (blockLines.length && blockLines[blockLines.length - 1] === '') {
      blockLines.pop();
      trailingBlanks++;
    }

    let text;
    if (mode === '|') {
      text = blockLines.join('\n');
    } else {
      // Folded scalar (>): single newlines fold to spaces; blank lines preserve paragraph breaks.
      let out = '';
      for (let i = 0; i < blockLines.length; i++) {
        const line = blockLines[i];
        if (line === '') {
          out += '\n';
        } else if (i === 0) {
          out += line;
        } else if (blockLines[i - 1] === '') {
          out += line;
        } else {
          out += ` ${line}`;
        }
      }
      text = out;
    }

    if (chomp === '-') return text;
    if (chomp === '+') return text + '\n'.repeat(trailingBlanks + 1);
    return blockLines.length ? `${text}\n` : '';
  }

  function parseNode(expectedIndent) {
    skipBlank();
    if (pos >= lines.length || lines[pos].indent < expectedIndent) return null;
    const cur = lines[pos];
    if (cur.text === '-' || cur.text.startsWith('- ')) {
      return parseSequence(cur.indent);
    }
    return parseMapping(cur.indent);
  }

  function parseSequence(seqIndent) {
    const arr = [];
    while (true) {
      skipBlank();
      if (pos >= lines.length || lines[pos].indent < seqIndent) break;
      const cur = lines[pos];
      if (cur.indent !== seqIndent) {
        throw new SyntaxError(`Unexpected sequence indentation on line ${cur.lineNo}`);
      }
      if (!(cur.text === '-' || cur.text.startsWith('- '))) break;

      const rest = cur.text === '-' ? '' : cur.text.slice(2).trim();
      const itemIndent = seqIndent + 2;
      pos++;

      if (!rest) {
        arr.push(parseNode(itemIndent));
        continue;
      }
      if (/^[>|][+-]?$/.test(rest)) {
        arr.push(parseBlockScalar(seqIndent, rest));
        continue;
      }
      const kv = splitKeyValue(rest);
      if (kv) {
        // Inline mapping started on the "- key: val" line
        const obj = Object.create(null);
        if (!kv.rawVal) {
          skipBlank();
          if (pos < lines.length && lines[pos].indent >= itemIndent) {
            obj[kv.key] = parseNode(lines[pos].indent);
          } else {
            obj[kv.key] = null;
          }
        } else if (/^[>|][+-]?$/.test(kv.rawVal)) {
          obj[kv.key] = parseBlockScalar(itemIndent, kv.rawVal);
        } else {
          obj[kv.key] = parseScalar(kv.rawVal);
        }
        // Parse any sibling keys at itemIndent
        while (true) {
          skipBlank();
          if (pos >= lines.length || lines[pos].indent < itemIndent) break;
          if (lines[pos].indent !== itemIndent) {
            throw new SyntaxError(`Unexpected mapping indentation inside sequence on line ${lines[pos].lineNo}`);
          }
          const sub = splitKeyValue(lines[pos].text);
          if (!sub) break;
          if (Object.prototype.hasOwnProperty.call(obj, sub.key)) {
            throw new SyntaxError(`Duplicate YAML key "${sub.key}" on line ${lines[pos].lineNo}`);
          }
          const subLineIndent = lines[pos].indent;
          pos++;
          if (!sub.rawVal) {
            skipBlank();
            obj[sub.key] = (pos < lines.length && lines[pos].indent > subLineIndent)
              ? parseNode(lines[pos].indent)
              : null;
          } else if (/^[>|][+-]?$/.test(sub.rawVal)) {
            obj[sub.key] = parseBlockScalar(subLineIndent, sub.rawVal);
          } else {
            obj[sub.key] = parseScalar(sub.rawVal);
          }
        }
        arr.push(Object.assign({}, obj));
      } else {
        arr.push(parseScalar(rest));
      }
    }
    return arr;
  }

  function parseMapping(mapIndent) {
    const obj = Object.create(null);
    while (true) {
      skipBlank();
      if (pos >= lines.length || lines[pos].indent < mapIndent) break;
      const cur = lines[pos];
      if (cur.indent !== mapIndent) {
        throw new SyntaxError(`Unexpected mapping indentation on line ${cur.lineNo}`);
      }
      if (cur.text === '-' || cur.text.startsWith('- ')) break;
      const kv = splitKeyValue(cur.text);
      if (!kv) {
        throw new SyntaxError(`Expected key: value mapping on line ${cur.lineNo}: ${cur.text}`);
      }
      if (Object.prototype.hasOwnProperty.call(obj, kv.key)) {
        throw new SyntaxError(`Duplicate YAML key "${kv.key}" on line ${cur.lineNo}`);
      }
      pos++;
      if (!kv.rawVal) {
        skipBlank();
        if (pos < lines.length && lines[pos].indent > mapIndent) {
          obj[kv.key] = parseNode(lines[pos].indent);
        } else if (pos < lines.length && lines[pos].indent === mapIndent && (lines[pos].text === '-' || lines[pos].text.startsWith('- '))) {
          // YAML allows block sequence indented at the same level as its mapping key
          obj[kv.key] = parseSequence(mapIndent);
        } else {
          obj[kv.key] = null;
        }
      } else if (/^[>|][+-]?$/.test(kv.rawVal)) {
        obj[kv.key] = parseBlockScalar(mapIndent, kv.rawVal);
      } else {
        obj[kv.key] = parseScalar(kv.rawVal);
      }
    }
    return Object.assign({}, obj);
  }

  const root = parseNode(0);
  skipBlank();
  if (pos < lines.length) {
    throw new SyntaxError(`Unexpected trailing content on line ${lines[pos].lineNo}`);
  }
  return root;
}
