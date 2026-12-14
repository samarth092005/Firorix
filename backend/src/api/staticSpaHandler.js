/**
 * Fiorify API — Static Frontend SPA Serving
 *
 * Includes:
 * - In-memory buffer + gzip cache (capped at 2 MB per file, 32 MB total) to avoid
 *   repeated disk reads and shrink JS/CSS bundles by ~70-75%.
 * - Exact Content-Length headers (avoids slow chunked transfer stalls).
 * - ETag / If-None-Match 304 support.
 * - Immutable Cache-Control for Vite-hashed /assets/* files, no-cache for index.html.
 * - Strict path traversal containment check.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
});

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg']);
const MAX_CACHED_FILE_BYTES = 2 * 1024 * 1024; // 2 MB per file
const MAX_CACHE_TOTAL_BYTES = 32 * 1024 * 1024; // 32 MB total

const assetCache = new Map();
let cachedTotalBytes = 0;

function getCacheControl(urlPathname, ext) {
  if (urlPathname.startsWith('/assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  if (ext === '.html') {
    return 'no-cache';
  }
  return 'public, max-age=3600';
}

function acceptsGzip(req) {
  const encoding = req.headers?.['accept-encoding'];
  return typeof encoding === 'string' && /\bgzip\b/i.test(encoding);
}

function resolveContainedFile(frontendDistDir, safeRelativePath) {
  const root = path.resolve(frontendDistDir);
  const candidate = path.resolve(root, safeRelativePath.replace(/^[/\\]+/, ''));
  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    return null;
  }
  return candidate;
}

function loadCachedAsset(filePath, ext) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }
  if (!stat.isFile()) {
    return null;
  }

  const existing = assetCache.get(filePath);
  if (existing && existing.mtimeMs === stat.mtimeMs && existing.size === stat.size) {
    return existing;
  }

  // Evict stale entry before replacing
  if (existing) {
    cachedTotalBytes -= existing.memBytes;
    assetCache.delete(filePath);
  }

  if (stat.size > MAX_CACHED_FILE_BYTES) {
    return { streamOnly: true, size: stat.size, mtimeMs: stat.mtimeMs };
  }

  let raw;
  try {
    raw = fs.readFileSync(filePath);
  } catch {
    return null;
  }

  let gzipped = null;
  if (COMPRESSIBLE_EXTS.has(ext) && raw.length >= 1024) {
    try {
      const compressed = zlib.gzipSync(raw, { level: 6 });
      if (compressed.length < raw.length) {
        gzipped = compressed;
      }
    } catch {
      gzipped = null;
    }
  }

  const etagHash = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
  const etag = `"${stat.size.toString(16)}-${etagHash}"`;
  const memBytes = raw.length + (gzipped ? gzipped.length : 0);

  if (cachedTotalBytes + memBytes <= MAX_CACHE_TOTAL_BYTES) {
    const entry = {
      raw,
      gzipped,
      etag,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      memBytes,
      streamOnly: false
    };
    assetCache.set(filePath, entry);
    cachedTotalBytes += memBytes;
    return entry;
  }

  return { raw, gzipped, etag, size: stat.size, mtimeMs: stat.mtimeMs, memBytes, streamOnly: false };
}

function sendStaticFile(req, res, filePath, urlPathname, isFallbackIndex = false) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = isFallbackIndex ? 'no-cache' : getCacheControl(urlPathname, ext);

  const entry = loadCachedAsset(filePath, ext);
  if (!entry) {
    return false;
  }

  if (entry.streamOnly) {
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': entry.size,
      'Cache-Control': cacheControl
    });
    if (req.method === 'HEAD') {
      res.end();
    } else {
      fs.createReadStream(filePath).pipe(res);
    }
    return true;
  }

  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'ETag': entry.etag
  };

  if (COMPRESSIBLE_EXTS.has(ext)) {
    headers['Vary'] = 'Accept-Encoding';
  }

  if (req.headers?.['if-none-match'] === entry.etag) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }

  const useGzip = Boolean(entry.gzipped && acceptsGzip(req));
  const payload = useGzip ? entry.gzipped : entry.raw;

  if (useGzip) {
    headers['Content-Encoding'] = 'gzip';
  }
  headers['Content-Length'] = payload.length;

  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
  } else {
    res.end(payload);
  }
  return true;
}

export function serveFrontendSpa(req, res, url, frontendDistDir) {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || url.pathname.startsWith('/api/')) {
    return false;
  }

  const safePath = path.normalize(url.pathname).replace(/^(\.\.[\/\\])+/, '');
  let filePath = resolveContainedFile(frontendDistDir, safePath);
  if (!filePath) {
    return false;
  }

  if (fs.existsSync(filePath)) {
    try {
      if (fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
    } catch {
      return false;
    }
    if (sendStaticFile(req, res, filePath, url.pathname, false)) {
      return true;
    }
  }

  // Never return index.html for missing static assets under /assets/
  if (url.pathname.startsWith('/assets/')) {
    return false;
  }

  const indexPath = path.join(path.resolve(frontendDistDir), 'index.html');
  return sendStaticFile(req, res, indexPath, url.pathname, true);
}
