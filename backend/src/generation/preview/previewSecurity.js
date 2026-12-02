/**
 * Fiorify — GEN-07: Preview Security & Isolation Policy
 *
 * Enforces admin-only access, safe loopback binding (127.0.0.1), safe port ranges (4050-4099),
 * query complexity limits, path traversal prevention, and project isolation.
 */

export const SAFE_PORT_MIN = 4050;
export const SAFE_PORT_MAX = 4099;
export const MAX_REQUEST_BODY_BYTES = 1024 * 1024; // 1MB
export const MAX_QUERY_COMPLEXITY_DEPTH = 5;

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Validates same-origin / CSRF protection for cookie-authenticated state-changing
 * preview requests. Requests using explicit Bearer tokens are immune to cookie CSRF.
 */
export function verifyPreviewCsrf(req) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (!STATE_CHANGING_METHODS.has(method)) return true;
  if (String(req?.headers?.authorization || '').startsWith('Bearer ')) return true;

  const secFetchSite = String(req?.headers?.['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    const err = new Error(`Cross-site state-changing preview request blocked (Sec-Fetch-Site: ${secFetchSite}).`);
    err.code = 'CSRF_VALIDATION_FAILED';
    err.statusCode = 403;
    throw err;
  }

  const host = String(req?.headers?.host || '').toLowerCase();
  const origin = req?.headers?.origin;
  if (origin) {
    let originHost = '';
    try {
      originHost = new URL(String(origin)).host.toLowerCase();
    } catch {
      originHost = '';
    }
    if (!originHost || (host && originHost !== host)) {
      const err = new Error(`Cross-origin state-changing preview request blocked (Origin: ${origin}).`);
      err.code = 'CSRF_VALIDATION_FAILED';
      err.statusCode = 403;
      throw err;
    }
  }

  const referer = req?.headers?.referer;
  if (!origin && referer && host) {
    let refererHost = '';
    try {
      refererHost = new URL(String(referer)).host.toLowerCase();
    } catch {
      refererHost = '';
    }
    if (!refererHost || refererHost !== host) {
      const err = new Error('Cross-site Referer on state-changing preview request blocked.');
      err.code = 'CSRF_VALIDATION_FAILED';
      err.statusCode = 403;
      throw err;
    }
  }

  return true;
}

/**
 * Redacts credentials, tokens, and secrets from runtime log lines.
 */
export function redactSecretsFromLog(line) {
  return String(line ?? '')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED]')
    .replace(/\b(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, '$1[REDACTED]')
    .replace(/((?:password|passwd|clientsecret|client_secret|apikey|api_key|token|secret)\s*[:=]\s*["']?)[^\s"',;}]{4,}/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/[^:\s/@]+:)[^@\s/]+(@)/gi, '$1[REDACTED]$2');
}

/**
 * Lightweight per-runtime sliding-window rate limiter for preview proxy requests.
 */
export function createPreviewRateLimiter({ windowMs = 60_000, maxRequests = Number(process.env.FIORIX_PREVIEW_RATE_LIMIT_MAX || 600) } = {}) {
  const buckets = new Map();
  return function checkPreviewRateLimit(key) {
    const now = Date.now();
    if (buckets.size > 2000) {
      for (const [k, v] of buckets) if (now > v.resetAt) buckets.delete(k);
    }
    let entry = buckets.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 1, resetAt: now + windowMs };
      buckets.set(key, entry);
      return { allowed: true, remaining: maxRequests - 1 };
    }
    entry.count += 1;
    if (entry.count > maxRequests) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
    }
    return { allowed: true, remaining: maxRequests - entry.count };
  };
}

/**
 * Validates that the request identity has Fiorify Administrator privileges.
 *
 * @param {Object} userContext
 * @returns {boolean}
 */
export function verifyAdminAccess(userContext) {
  if (!userContext) {
    const err = new Error('Authentication required: Admin credentials missing.');
    err.code = 'UNAUTHORIZED';
    err.statusCode = 401;
    throw err;
  }

  const isAdmin = userContext.role === 'ADMIN' ||
    userContext.role === 'Fiorify_ADMIN' ||
    userContext.role === 'LEAD_ARCHITECT' ||
    userContext.isAdmin === true ||
    (Array.isArray(userContext.scopes) && (
      userContext.scopes.includes('Fiorify.generation.manage') ||
      userContext.scopes.includes('Fiorify.admin.access')
    ));

  if (!isAdmin) {
    const err = new Error('Access denied: Preview subsystem requires Fiorify Administrator role.');
    err.code = 'FORBIDDEN';
    err.statusCode = 403;
    throw err;
  }

  return true;
}

/**
 * Validates and sanitizes a projectId to prevent directory traversal or injection.
 *
 * @param {string} projectId
 * @returns {string} Sanitized projectId
 */
export function validateProjectId(projectId) {
  if (!projectId || typeof projectId !== 'string') {
    const err = new Error('Invalid project ID: Must be a non-empty string.');
    err.code = 'INVALID_ARGUMENT';
    err.statusCode = 400;
    throw err;
  }

  const clean = projectId.trim();
  if (!/^[a-zA-Z0-9_\-]+$/.test(clean)) {
    const err = new Error(`Invalid project ID format "${projectId}". Must contain only alphanumeric, dash, or underscore.`);
    err.code = 'INVALID_ARGUMENT';
    err.statusCode = 400;
    throw err;
  }

  if (clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
    const err = new Error('Path traversal detected in project ID.');
    err.code = 'SECURITY_VIOLATION';
    err.statusCode = 400;
    throw err;
  }

  return clean;
}

/**
 * Validates that an allocated port resides strictly in the safe local range.
 *
 * @param {number} port
 * @returns {boolean}
 */
export function isSafePort(port) {
  return typeof port === 'number' && Number.isInteger(port) && port >= SAFE_PORT_MIN && port <= SAFE_PORT_MAX;
}

/**
 * Sanitizes a URL path to prevent directory traversal outside of the webapp root.
 *
 * @param {string} requestedPath
 * @returns {string} Sanitized relative path
 */
export function sanitizeWebappPath(requestedPath) {
  const normalized = (requestedPath || '').replace(/\\/g, '/').split('?')[0];
  if (normalized.includes('..') || normalized.includes('//')) {
    const err = new Error('Directory traversal attempt blocked.');
    err.code = 'ACCESS_DENIED';
    err.statusCode = 403;
    throw err;
  }

  // Strip leading slashes
  return normalized.replace(/^\/+/, '');
}
