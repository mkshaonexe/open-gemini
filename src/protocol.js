const XSSI_PREFIX = ")]}'";

/**
 * Parse Google's XSSI-protected, length-prefixed JSON response frames.
 * The length field is treated as a boundary hint; a JSON scanner is used as
 * a fallback because some streamed responses include a small separator in
 * the declared length. No frame contents are logged on failure.
 */
export function parseFrames(text) {
  if (typeof text !== 'string') throw new TypeError('Google response must be text');
  let source = text.replace(/^\uFEFF/, '');
  if (source.startsWith(XSSI_PREFIX)) source = source.slice(XSSI_PREFIX.length);

  const frames = [];
  let cursor = 0;
  while (cursor < source.length) {
    cursor = skipWhitespace(source, cursor);
    if (cursor >= source.length) break;

    const lineEnd = source.indexOf('\n', cursor);
    if (lineEnd < 0) break;
    const lengthText = source.slice(cursor, lineEnd).trim();
    if (!/^\d+$/.test(lengthText)) {
      // Ignore a final transport trailer, but reject malformed leading data.
      if (frames.length) break;
      throw new Error('Malformed Google response frame length');
    }

    const bodyStart = lineEnd + 1;
    const declaredEnd = Math.min(source.length, bodyStart + Number(lengthText));
    const end = scanJsonEnd(source, bodyStart, declaredEnd);
    if (end < 0) throw new Error('Malformed or truncated Google response frame');

    let value;
    try {
      value = JSON.parse(source.slice(bodyStart, end));
    } catch {
      throw new Error('Malformed Google response JSON frame');
    }
    frames.push(value);
    cursor = end;
    // Consume framing whitespace and any count discrepancy before the next
    // numeric length line. Never scan or report the payload itself.
    cursor = skipWhitespace(source, cursor);
  }

  return frames;
}

/** Decode the matching `wrb.fr` response, throwing a sanitized error on failure. */
export function decodeRpc(rpcId, text) {
  const frames = parseFrames(text);
  for (const frame of frames) {
    for (const row of rowsIn(frame)) {
      if (row[0] !== 'wrb.fr' || String(row[1]) !== String(rpcId)) continue;
      const encoded = row[2];
      if (encoded == null) {
        const status = findRpcStatus(row);
        throw new Error(status ? `Google RPC ${rpcId} failed (${status})` : `Google RPC ${rpcId} returned no payload`);
      }
      try {
        return typeof encoded === 'string' ? JSON.parse(encoded) : encoded;
      } catch {
        throw new Error(`Google RPC ${rpcId} returned malformed JSON`);
      }
    }
  }
  throw new Error(`Google RPC ${rpcId} response frame was missing`);
}

/** Parse StreamGenerate chunks, retaining the last rich candidate response. */
export function parseGeneration(text) {
  const frames = parseFrames(text);
  let rich = null;
  for (const frame of frames) {
    for (const row of rowsIn(frame)) {
      const encoded = row[0] === 'wrb.fr' ? row[2] : row;
      const payload = parseMaybeJson(encoded);
      for (const data of generationPayloads(payload)) {
        const candidate = Array.isArray(data?.[4]) ? data[4][0] : null;
        if (Array.isArray(candidate) && candidate.length > 1) {
          rich = { data, candidate };
        }
      }
    }
  }

  if (!rich) {
    return {
      answer: '', conversationId: null, responseId: null, candidateId: null,
      model: null, modelLabel: null, complete: false, media: [],
    };
  }

  const { data, candidate } = rich;
  const answer = stringsAt(candidate[1]).join('');
  const ids = Array.isArray(data[1]) ? data[1] : [];
  const state = candidate?.[8]?.[0];
  const model = scalarLabel(data[40]);
  const modelLabel = scalarLabel(data[41]) || scalarLabel(data[42]) || null;
  return {
    answer,
    conversationId: stringOrNull(ids[0]),
    responseId: stringOrNull(ids[1]),
    candidateId: stringOrNull(candidate[0]),
    model,
    modelLabel,
    complete: state === 2 || data[14] === true,
    // Media block formats vary; only expose URLs after a known safe shape is
    // confirmed. The current parser deliberately leaves that extension empty.
    media: [],
  };
}

/** Parse a MaZiqc conversation-list response payload. */
export function parseHistory(data) {
  const payload = unwrapPayload(data);
  const rows = Array.isArray(payload?.[2]) ? payload[2] : [];
  const conversations = rows
    .filter((row) => Array.isArray(row) && typeof row[0] === 'string')
    .map((row) => ({
      id: row[0],
      title: typeof row[1] === 'string' ? row[1] : '',
      ...(row[21] != null ? { updatedAt: row[21] } : {}),
    }));
  return {
    conversations,
    ...(typeof payload?.[1] === 'string' && payload[1] ? { nextPageToken: payload[1] } : {}),
  };
}

function rowsIn(value) {
  if (!Array.isArray(value)) return [];
  const rows = [];
  const visit = (node, depth = 0) => {
    if (depth > 5 || !Array.isArray(node)) return;
    if (node[0] === 'wrb.fr') rows.push(node);
    else for (const child of node) visit(child, depth + 1);
  };
  visit(value);
  return rows;
}

function findRpcStatus(row) {
  const seen = new Set();
  const visit = (node, depth = 0) => {
    if (depth > 6 || node == null || seen.has(node)) return null;
    if (typeof node === 'object') seen.add(node);
    if (Array.isArray(node)) {
      if (node[0] === 'google.rpc.Status') return node[1] ?? 'error';
      for (const child of node) {
        const result = visit(child, depth + 1);
        if (result != null) return result;
      }
    }
    return null;
  };
  return visit(row);
}

function generationPayloads(payload) {
  const result = [];
  const visit = (node, depth = 0) => {
    if (depth > 7 || !Array.isArray(node)) return;
    if (Array.isArray(node[1]) && node[1].length >= 2 &&
        typeof node[1][0] === 'string' && typeof node[1][1] === 'string' &&
        Array.isArray(node[4]) && Array.isArray(node[4][0])) {
      result.push(node);
    }
    for (const child of node) visit(child, depth + 1);
  };
  visit(payload);
  return result;
}

function unwrapPayload(data) {
  if (typeof data === 'string') {
    const frames = parseFrames(data);
    for (const frame of frames) {
      for (const row of rowsIn(frame)) {
        if (row[0] === 'wrb.fr' && row[2] != null) return parseMaybeJson(row[2]);
      }
    }
    return parseMaybeJson(data);
  }
  if (Array.isArray(data)) {
    const rows = rowsIn(data);
    if (rows.length) {
      const row = rows.find((candidate) => candidate[0] === 'wrb.fr' && candidate[2] != null);
      if (row) return parseMaybeJson(row[2]);
    }
  }
  return data;
}

function parseMaybeJson(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

function stringsAt(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const child of value) stringsAt(child, out);
  return out;
}

function scalarLabel(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return null;
}

function stringOrNull(value) {
  return typeof value === 'string' && value ? value : null;
}

function skipWhitespace(source, cursor) {
  while (cursor < source.length && /[\s]/.test(source[cursor])) cursor++;
  return cursor;
}

// Find the end of one JSON value without exposing its content in diagnostics.
function scanJsonEnd(source, start, limit) {
  let cursor = start;
  while (cursor < limit && /\s/.test(source[cursor])) cursor++;
  const first = source[cursor];
  if (first !== '[' && first !== '{') {
    if (first === '"') return scanString(source, cursor, limit);
    const end = source.indexOf('\n', cursor);
    return end < 0 || end > limit ? -1 : end;
  }
  const stack = [];
  let inString = false;
  let escaped = false;
  for (; cursor < limit; cursor++) {
    const char = source[cursor];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '[' || char === '{') stack.push(char);
    else if (char === ']' || char === '}') {
      const open = stack.pop();
      if ((open === '[' && char !== ']') || (open === '{' && char !== '}')) return -1;
      if (!stack.length) return cursor + 1;
    }
  }
  // If the declared size was too small, allow the value to finish before the
  // next numeric length marker on its own line.
  if (limit < source.length) return scanJsonEnd(source, start, source.length);
  return -1;
}

function scanString(source, start, limit) {
  let escaped = false;
  for (let cursor = start + 1; cursor < limit; cursor++) {
    if (escaped) escaped = false;
    else if (source[cursor] === '\\') escaped = true;
    else if (source[cursor] === '"') return cursor + 1;
  }
  return -1;
}
