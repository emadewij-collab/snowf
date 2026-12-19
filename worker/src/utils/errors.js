/** Structured API errors with safe, non-sensitive messages. */

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function normalizeError(err) {
  if (err instanceof ApiError) return err;
  if (err && err.name === 'AbortError') {
    return new ApiError(504, 'upstream_timeout', 'Upstream request timed out');
  }
  return new ApiError(500, 'internal_error', 'Unexpected server error');
}

/**
 * Short, secret-free error summary suitable for KV status records and logs.
 * Never includes URLs, headers or response bodies.
 */
export function safeErrorSummary(err) {
  if (!err) return 'unknown';
  if (err instanceof ApiError) return `${err.code}:${err.status}`;
  if (err.name === 'AbortError') return 'timeout';
  const msg = String(err.message || '');
  const http = msg.match(/HTTP \d{3}/);
  if (http) return http[0].replace(/\s+/g, '_');
  if (/network|fetch|failed/i.test(msg)) return 'network_error';
  return 'upstream_error';
}
