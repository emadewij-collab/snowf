/**
 * Read a request body as UTF-8 text without buffering unbounded input.
 *
 * A Content-Length header over the limit is rejected before touching the
 * stream; otherwise chunks are counted as they arrive and the stream is
 * cancelled as soon as the limit is exceeded.
 */

import { ApiError } from './errors.js';

export async function readTextLimited(request, maxChars, { tooLargeCode = 'payload_too_large' } = {}) {
  const max = Number(maxChars);
  if (!Number.isFinite(max) || max < 0) {
    throw new ApiError(500, 'internal_error', 'Unexpected server error');
  }

  // UTF-8 can use at most 4 bytes per UTF-16 code unit (surrogate pair).
  const maxBytes = max * 4 + 4;
  const headers = request && request.headers;
  if (headers && typeof headers.get === 'function') {
    const lengthHeader = headers.get('Content-Length');
    if (lengthHeader !== null && lengthHeader !== undefined && lengthHeader !== '') {
      const len = Number(lengthHeader);
      if (Number.isFinite(len) && len > maxBytes) {
        throw new ApiError(413, tooLargeCode, 'Request body too large');
      }
    }
  }

  if (!request || !request.body || typeof request.body.getReader !== 'function') {
    let text = '';
    try {
      text = request && typeof request.text === 'function' ? await request.text() : '';
    } catch {
      throw new ApiError(400, 'bad_request', 'Invalid request body');
    }
    if (text.length > max) throw new ApiError(413, tooLargeCode, 'Request body too large');
    return text;
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let out = '';
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      bytes += value.length;
      if (bytes > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new ApiError(413, tooLargeCode, 'Request body too large');
      }
      out += decoder.decode(value, { stream: true });
      if (out.length > max) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new ApiError(413, tooLargeCode, 'Request body too large');
      }
    }
    out += decoder.decode();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(400, 'bad_request', 'Invalid request body');
  }
  if (out.length > max) throw new ApiError(413, tooLargeCode, 'Request body too large');
  return out;
}
