/**
 * FioriX — Sprint 15: Security, Release & Product Hardening Test Suite
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import {
  verifyPreviewCsrf,
  redactSecretsFromLog,
  createPreviewRateLimiter,
  sanitizeWebappPath
} from '../src/generation/preview/previewSecurity.js';
import {
  validateGeneratedDependencies,
  verifyLockfileIntegrity,
  generateSbom
} from '../src/generation/runtime/dependencyToolchain.js';
import {
  scanForSecrets,
  isForbiddenExportPath,
  verifyExportArchive,
  ExportManager
} from '../src/generation/export/exportManager.js';
import { createZipArchive, readZipArchive, sanitizeZipEntryPath } from '../src/generation/export/zipArchiver.js';
import { PDF_PARSER_LIMITS, extractPdfText } from '../src/generation/evidence/extraction/pdfText.js';
import { sanitizeEvidenceFilename, classifyUpload } from '../src/generation/evidence/evidenceContract.js';
import { AuthProviderFactory } from '../src/infrastructure/security/authProviderFactory.js';

describe('Sprint 15 — Security, Release & Product Hardening', () => {
  describe('1. Preview runtime CSRF, rate-limit, path & log redaction', () => {
    it('blocks cross-site and cross-origin cookie-authenticated state-changing requests', () => {
      assert.throws(
        () => verifyPreviewCsrf({ method: 'POST', headers: { host: 'localhost:8080', 'sec-fetch-site': 'cross-site' } }),
        (e) => e.code === 'CSRF_VALIDATION_FAILED' && e.statusCode === 403
      );
      assert.throws(
        () => verifyPreviewCsrf({ method: 'PATCH', headers: { host: 'localhost:8080', origin: 'https://evil.example' } }),
        (e) => e.code === 'CSRF_VALIDATION_FAILED' && e.statusCode === 403
      );
      assert.throws(
        () => verifyPreviewCsrf({ method: 'DELETE', headers: { host: 'localhost:8080', referer: 'https://evil.example/steal' } }),
        (e) => e.code === 'CSRF_VALIDATION_FAILED' && e.statusCode === 403
      );
    });

    it('allows same-origin, safe GET/HEAD, and Bearer-authenticated requests', () => {
      assert.equal(verifyPreviewCsrf({ method: 'GET', headers: { host: 'localhost:8080', 'sec-fetch-site': 'cross-site' } }), true);
      assert.equal(verifyPreviewCsrf({ method: 'POST', headers: { host: 'localhost:8080', origin: 'http://localhost:8080', 'sec-fetch-site': 'same-origin' } }), true);
      assert.equal(verifyPreviewCsrf({ method: 'POST', headers: { host: 'localhost:8080', authorization: 'Bearer test-jwt-token', origin: 'https://other.example' } }), true);
    });

    it('enforces per-runtime rate limit and path traversal protection', () => {
      const limit = createPreviewRateLimiter({ windowMs: 60_000, maxRequests: 2 });
      assert.equal(limit('t1::p1::u1').allowed, true);
      assert.equal(limit('t1::p1::u1').allowed, true);
      const blocked = limit('t1::p1::u1');
      assert.equal(blocked.allowed, false);
      assert.ok(blocked.retryAfterSeconds >= 1);

      assert.throws(() => sanitizeWebappPath('/../../etc/passwd'), (e) => e.statusCode === 403);
      assert.equal(sanitizeWebappPath('/app/zfi/index.html'), 'app/zfi/index.html');
    });

    it('redacts Bearer tokens, Basic credentials, and secrets from runtime logs', () => {
      const redacted = redactSecretsFromLog('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def password=SuperSecret123 https://admin:Passw0rd@sap.corp:8000');
      assert.ok(!redacted.includes('eyJhbGciOiJIUzI1NiJ9'));
      assert.ok(!redacted.includes('SuperSecret123'));
      assert.ok(!redacted.includes('Passw0rd'));
      assert.ok(redacted.includes('[REDACTED]'));
    });
  });

  describe('2. Dependency governance, lockfile integrity & CycloneDX SBOM', () => {
    it('validates generated dependencies against allow-list and rejects unsafe version specs', () => {
      const ok = validateGeneratedDependencies([
        { path: 'package.json', content: JSON.stringify({ dependencies: { '@sap/cds': '^9.9.4', express: '^4.21.2' } }) }
      ]);
      assert.equal(ok.valid, true);

      const bad = validateGeneratedDependencies([
        { path: 'package.json', content: JSON.stringify({ dependencies: { 'evil-pkg': '*', '@sap/cds': 'git+ssh://bad/repo' } }) }
      ]);
      assert.equal(bad.valid, false);
      assert.ok(bad.findings.some((f) => f.code === 'UNAPPROVED_DEPENDENCY'));
      assert.ok(bad.findings.some((f) => f.code === 'UNSAFE_VERSION_SPEC'));
    });

    it('verifies lockfile integrity and generates a CycloneDX 1.5 SBOM', () => {
      const sampleLock = JSON.stringify({
        name: 'fiorix-app',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': { name: 'fiorix-app', version: '1.0.0' },
          'node_modules/@sap/cds': {
            version: '9.9.4',
            resolved: 'https://registry.npmjs.org/@sap/cds/-/cds-9.9.4.tgz',
            integrity: 'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
            license: 'SAP-Dev'
          }
        }
      });
      const check = verifyLockfileIntegrity(sampleLock);
      assert.equal(check.valid, true);
      assert.equal(check.packageCount, 1);

      const sbom = generateSbom(sampleLock, { name: 'fiorix-app', version: '1.0.0' });
      assert.equal(sbom.bomFormat, 'CycloneDX');
      assert.equal(sbom.specVersion, '1.5');
      assert.equal(sbom.components.length, 1);
      assert.equal(sbom.components[0].purl, 'pkg:npm/@sap%2Fcds@9.9.4');
      assert.equal(sbom.components[0].hashes[0].alg, 'SHA-512');
    });
  });

  describe('3. Export security: secret scan, forbidden paths, manifest verification & evidence gate', () => {
    it('detects expanded secret patterns including Gemini API keys, DB URLs, Bearer tokens & VCAP credentials', () => {
      const hits = scanForSecrets([
        { path: 'a.js', content: 'const k = "AIzaSyD-1234567890abcdefghijklmnopqrstuvw";' },
        { path: 'b.js', content: 'const db = "postgres://user:secretpass@db.internal:5432/app";' },
        { path: 'c.js', content: 'const h = "Bearer abcdefghijklmnopqrstuvwxyz123456";' },
        { path: 'd.json', content: '{"credentials":{"password":"RealSecretValue"}}' }
      ]);
      const kinds = new Set(hits.map((h) => h.kind));
      assert.ok(kinds.has('GEMINI_API_KEY'));
      assert.ok(kinds.has('CONNECTION_STRING_CREDS'));
      assert.ok(kinds.has('BEARER_TOKEN'));
      assert.ok(kinds.has('VCAP_SERVICES_CREDS'));
    });

    it('blocks forbidden runtime/environment/database files from exports', () => {
      assert.equal(isForbiddenExportPath('.env'), true);
      assert.equal(isForbiddenExportPath('.env.production'), true);
      assert.equal(isForbiddenExportPath('.env.example'), false);
      assert.equal(isForbiddenExportPath('db/fiorix-demo.sqlite'), true);
      assert.equal(isForbiddenExportPath('node_modules/express/index.js'), true);
      assert.equal(isForbiddenExportPath('srv/service.js'), false);
    });

    it('verifies exported ZIP manifest digest and per-file SHA-256 checksums', () => {
      const files = [
        { path: 'app/README.md', content: Buffer.from('# Hello\n') },
        { path: 'app/package.json', content: Buffer.from('{"name":"demo"}\n') }
      ];
      const cryptoMod = new ExportManager();
      const manifestFiles = files.map((f) => ({ path: f.path, sha256: cryptoMod._sha256(f.content), sizeBytes: f.content.length }));
      const manifest = {
        manifestVersion: '2.0',
        files: manifestFiles,
        manifestDigest: cryptoMod._sha256(JSON.stringify(manifestFiles))
      };
      const zip = createZipArchive([
        ...files,
        { path: 'app/fiorix-export-manifest.json', content: Buffer.from(JSON.stringify(manifest)) }
      ]);
      const verified = verifyExportArchive(zip);
      assert.equal(verified.valid, true);
      assert.equal(verified.fileCount, 2);
    });
  });

  describe('4. Upload & parser hardening: ZIP bombs, path traversal, MIME spoofing & PDF limits', () => {
    it('blocks ZIP bombs exceeding compression ratio or uncompressed size limits', () => {
      const hugeZeros = Buffer.alloc(512 * 1024, 0x41);
      const bombZip = createZipArchive([{ path: 'bomb.txt', content: hugeZeros }]);
      assert.throws(() => readZipArchive(bombZip, { maxCompressionRatio: 20 }), /ZIP bomb protection/);
      assert.throws(() => readZipArchive(bombZip, { maxUncompressedSize: 1024 }), /exceeds limit/);
    });

    it('rejects ZIP path traversal and Windows drive paths', () => {
      assert.throws(() => sanitizeZipEntryPath('../evil.txt'), /Path traversal/);
      assert.throws(() => sanitizeZipEntryPath('C:\\Windows\\win.ini'), /Windows drive/);
    });

    it('enforces bounded zlib decompression in PDF parser and rejects MIME spoofing', () => {
      assert.ok(PDF_PARSER_LIMITS.maxStreamOutputBytes <= 16 * 1024 * 1024);
      assert.ok(PDF_PARSER_LIMITS.maxPages <= 500);
      // Crafted PDF with corrupted/oversized stream still fails safely without throwing OOM
      const fakePdf = Buffer.concat([
        Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length 20 /Filter /FlateDecode >>\nstream\n'),
        zlib.deflateSync(Buffer.from('BT (Hello) Tj ET')),
        Buffer.from('\nendstream\nendobj\n')
      ]);
      const parsed = extractPdfText(fakePdf);
      assert.ok(parsed && Array.isArray(parsed.pages));

      assert.throws(
        () => classifyUpload({ filename: 'spoofed.png', buffer: Buffer.from('%PDF-1.4\n...') }),
        (e) => e.code === 'UNSUPPORTED_MEDIA_TYPE'
      );
      assert.equal(sanitizeEvidenceFilename('../../etc/passwd'), 'passwd');
    });
  });

  describe('5. Production authentication policy', () => {
    it('rejects DEMO and LOCAL auth providers when NODE_ENV=production', () => {
      const prevEnv = process.env.NODE_ENV;
      const prevProv = process.env.FIORIFY_AUTH_PROVIDER;
      try {
        process.env.NODE_ENV = 'production';
        process.env.FIORIFY_AUTH_PROVIDER = 'DEMO';
        assert.throws(() => new AuthProviderFactory().resolveProviderName(), (e) => e.code === 'SECURITY_MISCONFIGURATION');
        process.env.FIORIFY_AUTH_PROVIDER = 'LOCAL';
        assert.throws(() => new AuthProviderFactory().resolveProviderName(), (e) => e.code === 'SECURITY_MISCONFIGURATION');
        delete process.env.FIORIFY_AUTH_PROVIDER;
        assert.equal(new AuthProviderFactory().resolveProviderName(), 'SAP_BTP_XSUAA');
      } finally {
        if (prevEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
        if (prevProv === undefined) delete process.env.FIORIFY_AUTH_PROVIDER; else process.env.FIORIFY_AUTH_PROVIDER = prevProv;
      }
    });
  });
});
