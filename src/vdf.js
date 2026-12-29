'use strict';

/**
 * Minimal parser for Valve KeyValues text files (the .vdf build scripts
 * SteamPipe reads). Supports quoted and unquoted tokens, // comments,
 * nested blocks, and duplicate keys (kept in order, never merged).
 *
 * A node is { key, value, children, line } where exactly one of
 * `value` (string) or `children` (array of nodes) is set.
 */

class VdfSyntaxError extends Error {
  constructor(message, line) {
    super(`${message} (line ${line})`);
    this.name = 'VdfSyntaxError';
    this.line = line;
  }
}

function tokenize(text) {
  const tokens = [];
  let i = 0;
  let line = 1;
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') { line++; i++; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '{' || ch === '}') {
      tokens.push({ type: ch, line });
      i++;
      continue;
    }
    if (ch === '"') {
      const startLine = line;
      i++;
      let raw = '';
      let value = '';
      let closed = false;
      while (i < n) {
        const c = text[i];
        if (c === '\\' && i + 1 < n) {
          raw += c + text[i + 1];
          const next = text[i + 1];
          value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          i += 2;
          continue;
        }
        if (c === '"') { closed = true; i++; break; }
        if (c === '\n') line++;
        raw += c;
        value += c;
        i++;
      }
      if (!closed) throw new VdfSyntaxError('Unterminated quoted string', startLine);
      tokens.push({ type: 'string', value, raw, line: startLine });
      continue;
    }
    // Unquoted token: runs until whitespace, a brace, or a comment.
    const startLine = line;
    let value = '';
    while (i < n) {
      const c = text[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '{' || c === '}') break;
      if (c === '/' && text[i + 1] === '/') break;
      value += c;
      i++;
    }
    tokens.push({ type: 'string', value, raw: value, line: startLine });
  }
  return tokens;
}

function parseVdf(text) {
  if (typeof text !== 'string') throw new TypeError('parseVdf expects a string');
  // Strip a UTF-8 BOM, which some Windows editors add.
  const tokens = tokenize(text.replace(/^\uFEFF/, ''));
  let pos = 0;

  function parseBlock(expectClose, openLine) {
    const nodes = [];
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.type === '}') {
        if (!expectClose) throw new VdfSyntaxError('Unexpected closing brace', tok.line);
        pos++;
        return nodes;
      }
      if (tok.type === '{') throw new VdfSyntaxError('Unexpected opening brace', tok.line);
      const keyTok = tok;
      pos++;
      const next = tokens[pos];
      if (!next) {
        throw new VdfSyntaxError(`Key "${keyTok.value}" has no value`, keyTok.line);
      }
      if (next.type === '{') {
        pos++;
        const children = parseBlock(true, next.line);
        nodes.push({ key: keyTok.value, value: null, children, line: keyTok.line, raw: keyTok.raw });
      } else if (next.type === 'string') {
        pos++;
        nodes.push({ key: keyTok.value, value: next.value, children: null, line: keyTok.line, raw: next.raw });
      } else {
        throw new VdfSyntaxError(`Key "${keyTok.value}" has no value`, keyTok.line);
      }
    }
    if (expectClose) throw new VdfSyntaxError('Missing closing brace', openLine);
    return nodes;
  }

  return parseBlock(false, 1);
}

/** All direct children of `node` whose key matches (case-insensitive). */
function childrenNamed(node, key) {
  if (!node || !node.children) return [];
  const wanted = key.toLowerCase();
  return node.children.filter((c) => c.key.toLowerCase() === wanted);
}

/** First direct child value for `key`, or undefined. */
function valueOf(node, key) {
  const found = childrenNamed(node, key).find((c) => c.value !== null);
  return found ? found.value : undefined;
}

module.exports = { parseVdf, childrenNamed, valueOf, VdfSyntaxError };
