/**
 * FioriX — evidence interpretation providers (Sprint 6).
 *
 * Provider-independent interfaces:
 *   Vision: analyzeImage({ buffer, mimeType }) → structured screen description
 *   OCR:    recognize({ buffer, detectedType, pages? }) → [{ page, lines[] }]
 *
 * Data-protection rules
 *  - EXTERNAL providers (customer data leaves FioriX) run only when BOTH:
 *      1. the platform enables them: FIORIX_EXTERNAL_AI_ENABLED=true, and
 *      2. the project has a recorded, unrevoked consent for that provider.
 *    Default: nothing is sent anywhere.
 *  - LOCAL providers (e.g. Tesseract on the FioriX host) keep data on the
 *    server; they are opt-in through configuration but need no consent.
 *  - MOCK providers exist only for automated tests and are disabled unless
 *    FIORIX_ALLOW_MOCK_PROVIDERS=true. Their output is labelled MOCK.
 *
 * Configuration:
 *   FIORIX_VISION_PROVIDER = none | gemini | fixture      (default none)
 *   FIORIX_OCR_PROVIDER    = none | tesseract             (default none)
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultAiArchitectService } from '../../services/ai/aiArchitectService.js';

export const PROVIDER_LOCALITY = Object.freeze({ EXTERNAL: 'EXTERNAL', LOCAL: 'LOCAL', MOCK: 'MOCK' });

const VISION_SYSTEM_PROMPT = [
  'You describe one SAP GUI or SAP Fiori application screenshot as structured JSON.',
  'Report what is visible and infer obvious UI control types (e.g. date picker -> Date, amount/quantity -> Decimal, checkbox -> Boolean, mandatory orange corner, checkmark/tick inside input box, or "?"/"*" -> mandatory: true).',
  'Group radio buttons belonging to the same group/section into ONE field with controlType "radio" and list their choices in "options" instead of separate fields.',
  'Mark greyed-out or non-editable fields as controlType "display" and readonly: true. Set f4Help: true if an F4 search icon is visible. Include the tab or group box name in "section".',
  'Do NOT capture read-only description texts next to a field (e.g. "Pune Plant" next to 1100, "Raw Material - Incoming", or "/ 10") as separate fields.',
  'Do NOT include generic SAP GUI chrome buttons (More, Back, Exit, Enter, Continue, System, Help) in "buttons" — only business toolbar actions.',
  'Return JSON: {"screenType": "SAP_GUI"|"SAP_FIORI"|"OTHER", "transactionCode": string|null, "screenTitle": string, "titleConfidence": 0..1,',
  '"hasSapTitleBar": boolean, "hasOkCodeField": boolean, "hasStatusBar": boolean, "imageQuality": "GOOD"|"CROPPED"|"BLURRY"|"POOR", "handwrittenNotes": boolean,',
  '"tabs": [{"label": string, "active": boolean, "bbox": [x,y,w,h], "confidence": 0..1}],',
  '"sections": [{"title": string, "bbox": [x,y,w,h], "confidence": 0..1}],',
  '"fields": [{"label": string, "value": string|null, "controlType": "input"|"dropdown"|"checkbox"|"radio"|"display"|"date", "options": [string], "readonly": boolean, "mandatory": boolean, "f4Help": boolean, "section": string|null, "inferredType": "String"|"Decimal"|"Integer"|"Date"|"Boolean", "bbox": [x,y,w,h], "confidence": 0..1}],',
  '"buttons": [{"label": string, "bbox": [x,y,w,h], "confidence": 0..1}],',
  '"tables": [{"title": string|null, "columns": [string], "bbox": [x,y,w,h], "confidence": 0..1}],',
  '"statusIndicators": [{"label": string, "value": string|null, "status": string|null, "bbox": [x,y,w,h], "confidence": 0..1}],',
  '"validationMessages": [{"text": string, "severity": "ERROR"|"WARNING"|"INFO", "targetField": string|null, "bbox": [x,y,w,h], "confidence": 0..1}],',
  '"navigationHints": [{"trigger": string, "toScreen": string, "confidence": 0..1}]}.',
  'Coordinates are pixels from the top-left corner. Use empty arrays when nothing is visible.'
].join(' ');

const visionProviders = {
  gemini: {
    id: 'gemini',
    locality: PROVIDER_LOCALITY.EXTERNAL,
    description: 'Google Gemini multimodal API (customer images leave FioriX).',
    isAvailable: () => defaultAiArchitectService.isConfigured(),
    async analyzeImage({ buffer, mimeType }) {
      const result = await defaultAiArchitectService._callGeminiJson({
        systemInstruction: VISION_SYSTEM_PROMPT,
        parts: [
          { text: 'Describe this screen.' },
          { inlineData: { mimeType, data: buffer.toString('base64') } }
        ],
        timeoutMs: 30000
      });
      if (!result) throw Object.assign(new Error('Vision provider returned no usable response.'), { code: 'PROVIDER_FAILED' });
      return result;
    }
  },
  fixture: {
    id: 'fixture',
    locality: PROVIDER_LOCALITY.MOCK,
    description: 'Test-only provider returning pre-recorded screen descriptions keyed by SHA-256.',
    isAvailable: () => process.env.FIORIX_ALLOW_MOCK_PROVIDERS === 'true' && Boolean(process.env.FIORIX_VISION_FIXTURE_DIR),
    async analyzeImage({ buffer }) {
      const hash = crypto.createHash('sha256').update(buffer).digest('hex');
      const file = path.join(process.env.FIORIX_VISION_FIXTURE_DIR, `${hash}.json`);
      if (!fs.existsSync(file)) throw Object.assign(new Error('No recorded fixture for this image.'), { code: 'PROVIDER_FAILED' });
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  }
};

function commandExists(cmd) {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8' });
  return r.status === 0;
}

const ocrProviders = {
  tesseract: {
    id: 'tesseract',
    locality: PROVIDER_LOCALITY.LOCAL,
    description: 'Tesseract OCR executed on the FioriX host (data stays on the server).',
    isAvailable: () => commandExists('tesseract'),
    async recognize({ buffer, detectedType, pages = [] }) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fiorix-ocr-'));
      try {
        const images = [];
        if (detectedType === 'PDF') {
          if (!commandExists('pdftoppm')) throw Object.assign(new Error('pdftoppm is required to OCR PDF pages.'), { code: 'PROVIDER_UNAVAILABLE' });
          const pdf = path.join(tmp, 'in.pdf');
          fs.writeFileSync(pdf, buffer);
          for (const p of pages) {
            const prefix = path.join(tmp, `page-${p}`);
            const r = spawnSync('pdftoppm', ['-r', '200', '-f', String(p), '-l', String(p), '-png', '-singlefile', pdf, prefix], { timeout: 60000 });
            if (r.status === 0) images.push({ page: p, file: `${prefix}.png` });
          }
        } else {
          const ext = detectedType === 'JPEG' ? 'jpg' : detectedType.toLowerCase();
          const file = path.join(tmp, `in.${ext}`);
          fs.writeFileSync(file, buffer);
          images.push({ page: 1, file });
        }
        return images.map(({ page, file }) => {
          const r = spawnSync('tesseract', [file, 'stdout'], { encoding: 'utf8', timeout: 120000 });
          if (r.status !== 0) throw Object.assign(new Error(`tesseract failed on page ${page}.`), { code: 'PROVIDER_FAILED' });
          return { page, lines: r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) };
        });
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    }
  }
};

export function getConfiguredVisionProvider(env = process.env) {
  const id = String(env.FIORIX_VISION_PROVIDER || 'none').toLowerCase();
  return visionProviders[id] || null;
}

export function getConfiguredOcrProvider(env = process.env) {
  const id = String(env.FIORIX_OCR_PROVIDER || 'none').toLowerCase();
  return ocrProviders[id] || null;
}

/**
 * Decides whether a provider may process this project's evidence.
 * Returns { allowed, reason }.
 */
export function evaluateProviderPermission(provider, consent, env = process.env, requiredScope = null) {
  if (!provider) return { allowed: false, reason: 'NO_PROVIDER_CONFIGURED' };
  if (!provider.isAvailable()) return { allowed: false, reason: 'PROVIDER_UNAVAILABLE' };
  if (provider.locality === PROVIDER_LOCALITY.LOCAL || provider.locality === PROVIDER_LOCALITY.MOCK) {
    return { allowed: true, reason: provider.locality };
  }
  if (env.FIORIX_EXTERNAL_AI_ENABLED !== 'true') return { allowed: false, reason: 'EXTERNAL_PROCESSING_DISABLED_BY_PLATFORM' };
  if (consent?.status === 'REVOKED') return { allowed: false, reason: 'CUSTOMER_CONSENT_REVOKED' };
  if (!consent || consent.status === 'NOT_GRANTED' || consent.status !== 'GRANTED') {
    return { allowed: false, reason: 'CUSTOMER_CONSENT_NOT_RECORDED' };
  }
  if (consent.expiresAt) {
    const exp = Date.parse(consent.expiresAt);
    if (Number.isFinite(exp) && exp <= Date.now()) {
      return { allowed: false, reason: 'CUSTOMER_CONSENT_EXPIRED' };
    }
  }
  if (!Array.isArray(consent.providers) || !consent.providers.includes(provider.id)) {
    return { allowed: false, reason: 'CONSENT_DOES_NOT_COVER_PROVIDER' };
  }
  if (requiredScope && (!Array.isArray(consent.scopes) || !consent.scopes.includes(requiredScope))) {
    return { allowed: false, reason: 'CONSENT_DOES_NOT_COVER_SCOPE' };
  }
  return { allowed: true, reason: 'CUSTOMER_CONSENT_GRANTED' };
}

export function describeProviders(env = process.env) {
  const describe = (p) => p && { id: p.id, locality: p.locality, description: p.description, available: p.isAvailable() };
  return {
    vision: describe(getConfiguredVisionProvider(env)),
    ocr: describe(getConfiguredOcrProvider(env)),
    externalProcessingEnabledByPlatform: env.FIORIX_EXTERNAL_AI_ENABLED === 'true'
  };
}
