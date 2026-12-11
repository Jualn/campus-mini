// yaml-parse.mjs — Minimal YAML 1.x parser for the Contract schema subset.
//
// Handles:
//   - Comments (# …)
//   - Key: value pairs (scalars, true/false/null, quoted strings)
//   - Indented nesting (objects and arrays)
//   - Flow collections [a, b] and {k: v, k2: v2}
//   - Literal block scalars with |
//   - $ref references
//
// Does NOT handle:
//   - Anchors/aliases (&anchor, *alias)
//   - Tags (!tag)
//   - Multi-document (--- / ...)
//   - Folded scalars (>)

export function parseYaml(text) {
  const lines = text.split('\n');
  let pos = 0;

  function peek() { return pos < lines.length ? lines[pos] : ''; }
  function advance() { return lines[pos++]; }
  function indentOf(line) { const m = line.match(/^(\s*)/); return m ? m[1].length : 0; }

  function skipBlank() {
    while (pos < lines.length) {
      const line = lines[pos];
      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('#')) { pos++; continue; }
      break;
    }
  }

  function parseValue(baseIndent) {
    skipBlank();
    if (pos >= lines.length) return undefined;

    const line = lines[pos];
    const currentIndent = indentOf(line);
    if (currentIndent < baseIndent) return undefined;

    const trimmed = line.trim();

    // Flow collection — array
    if (trimmed.startsWith('[')) {
      try { pos++; return JSON.parse(trimmed); } catch { pos++; return []; }
    }
    // Flow collection — object
    if (trimmed.startsWith('{')) {
      try { pos++; return JSON.parse(trimmed); } catch { pos++; return {}; }
    }

    // Array item
    if (/^\s*-\s/.test(line)) return parseArray(baseIndent);

    // Object key: value
    if (/^[\w"'-]/.test(trimmed)) return parseObject(baseIndent);

    // Scalar
    pos++;
    return parseScalar(trimmed);
  }

  function parseScalar(val) {
    if (val === 'true' || val === 'True' || val === 'TRUE') return true;
    if (val === 'false' || val === 'False' || val === 'FALSE') return false;
    if (val === 'null' || val === 'Null' || val === 'NULL' || val === '~') return null;
    if (val === '.inf' || val === '.Inf' || val === '.INF') return Infinity;
    if (val === '-.inf' || val === '-.Inf' || val === '-.INF') return -Infinity;
    if (val === '.nan' || val === '.NaN' || val === '.NAN') return NaN;
    // Integer
    if (/^-?(0|[1-9][0-9]*)$/.test(val)) return parseInt(val, 10);
    // Float
    if (/^-?(0|[1-9][0-9]*)\.[0-9]+([eE][+-]?[0-9]+)?$/.test(val)) return parseFloat(val);
    // Flow collection — array
    if (val.startsWith('[') && val.endsWith(']')) {
      try { return JSON.parse(val); } catch {
        // YAML flow without JSON quotes: [A, B, C]
        const inner = val.slice(1, -1).trim();
        if (!inner) return [];
        return inner.split(',').map(v => {
          const t = v.trim();
          if (t === 'true' || t === 'True') return true;
          if (t === 'false' || t === 'False') return false;
          if (t === 'null' || t === 'Null' || t === '~') return null;
          if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
          return t;
        });
      }
    }
    // Flow collection — object
    if (val.startsWith('{') && val.endsWith('}')) {
      try { return JSON.parse(val); } catch { return val; }
    }
    // Quoted
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      return val.slice(1, -1);
    }
    return val;
  }

  function parseObject(baseIndent) {
    const obj = {};
    while (pos < lines.length) {
      skipBlank();
      if (pos >= lines.length) break;

      const line = lines[pos];
      const ind = indentOf(line);
      if (ind < baseIndent) break;

      const trimmed = line.trim();
      // Check if this is a key: value line
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx === -1) { pos++; continue; }

      const key = trimmed.slice(0, colonIdx).trim();
      const cleanKey = (key.startsWith('"') || key.startsWith("'")) ? key.slice(1, -1) : key;

      const afterColon = trimmed.slice(colonIdx + 1).trim();
      pos++; // consume key line

      if (afterColon === '|' || afterColon === '|-' || afterColon === '>') {
        // Block scalar — read indented lines
        let scalar = '';
        while (pos < lines.length) {
          skipBlank();
          if (pos >= lines.length) break;
          const sline = lines[pos];
          const sind = indentOf(sline);
          if (sind <= ind) break;
          if (scalar) scalar += '\n';
          scalar += sline.trim();
          pos++;
        }
        obj[cleanKey] = scalar;
      } else if (afterColon === '') {
        // Value on next lines
        obj[cleanKey] = parseValue(ind + 2);
      } else {
        // Inline scalar or flow collection
        obj[cleanKey] = parseScalar(afterColon);
      }
    }
    return obj;
  }

  function parseArray(baseIndent) {
    const arr = [];
    while (pos < lines.length) {
      skipBlank();
      if (pos >= lines.length) break;

      const line = lines[pos];
      const ind = indentOf(line);
      if (ind < baseIndent) break;

      const trimmed = line.trim();
      if (!trimmed.startsWith('-')) break;

      const afterDash = trimmed.slice(1).trim();
      pos++;

      if (afterDash === '') {
        // Item on next lines
        const item = parseValue(ind + 2);
        if (item !== undefined) arr.push(item);
      } else {
        arr.push(parseScalar(afterDash));
      }
    }
    return arr;
  }

  skipBlank();
  if (pos >= lines.length) return null;

  const firstLine = lines[pos];
  const firstTrimmed = firstLine.trim();

  // Top-level arrays start with "- "
  if (firstTrimmed.startsWith('- ')) {
    return parseArray(0);
  }

  return parseObject(0);
}