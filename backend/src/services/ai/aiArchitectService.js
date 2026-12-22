/**
 * Fiorify — Enterprise AI Architect Service (Hybrid Gemini + Deterministic Guardrails)
 *
 * Uses Gemini 2.5 Flash (when GEMINI_API_KEY is configured or provided via BYOK)
 * to synthesize domain-accurate CDS entities, requirements, best-fit Fiori floorplans,
 * realistic mock data, and natural-language Copilot UI diffs for custom Z* T-Codes.
 *
 * Cost & Safety Design:
 * - Compact structured JSON output (thinkingBudget: 0)
 * - In-memory cache by (tcode + description + promptHash) to avoid duplicate calls
 * - Deterministic DDIC & ABAP type sanitization
 * - Zero-failure fallback (returns null if unconfigured/unreachable)
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
import { resolveRuntimeDataFile } from '../../infrastructure/config/dataPaths.js';
const __dirname = path.dirname(__filename);
const PERSISTENT_CACHE_PATH = resolveRuntimeDataFile('ai_blueprint_cache.json', { seedFromTracked: false });
const MAX_COPILOT_AI_CALLS = 5;

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

const ALLOWED_FLOORPLANS = new Set([
  'LIST_REPORT_OBJECT_PAGE',
  'WORKLIST',
  'ANALYTICAL_LIST_PAGE',
  'OVERVIEW_PAGE',
  'FREESTYLE_WIZARD'
]);

const ALLOWED_ABAP_TYPES = new Set([
  'sysuuid_x16',
  'abap.char',
  'abap.numc',
  'abap.int4',
  'abap.dec',
  'abap.curr',
  'abap.cuky',
  'abap.quan',
  'abap.unit',
  'abap.dats',
  'abap.tims',
  'abap.utclong',
  'abap.boolean'
]);

const blueprintCache = new Map();
const copilotCallCounts = new Map();
let cacheLoaded = false;

function loadPersistentCache() {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    if (fs.existsSync(PERSISTENT_CACHE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(PERSISTENT_CACHE_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          blueprintCache.set(k, v);
        }
      }
    }
  } catch {
    // non-fatal cache load
  }
}

function savePersistentCache() {
  try {
    const dir = path.dirname(PERSISTENT_CACHE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const obj = Object.fromEntries(blueprintCache.entries());
    fs.writeFileSync(PERSISTENT_CACHE_PATH, JSON.stringify(obj, null, 2), 'utf8');
  } catch {
    // non-fatal cache persist
  }
}

function sanitizeIdentifier(raw, fallback = 'Field') {
  const clean = String(raw || fallback).replace(/[^a-zA-Z0-9_]/g, '');
  if (!clean || /^[0-9]/.test(clean)) return `${fallback}${clean}`;
  return clean.slice(0, 30);
}

function sanitizeFields(rawFields = [], entityName = 'Header') {
  const fields = [];
  const seen = new Set();

  // Always ensure a technical UUID key exists first for RAP Managed Draft
  const uuidName = `${sanitizeIdentifier(entityName, 'Doc').replace(/^(Z_I_|ZI_|Z_)/i, '').slice(0, 14)}UUID`;
  fields.push({
    fieldId: `FLD-AI-${uuidName}`,
    name: uuidName,
    label: 'Technical Key',
    type: 'sysuuid_x16',
    length: 0,
    isKey: true,
    isMandatory: true,
    semanticRole: 'KEY'
  });
  seen.add(uuidName.toLowerCase());

  for (const f of Array.isArray(rawFields) ? rawFields : []) {
    const name = sanitizeIdentifier(f?.name, 'Field');
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());

    const rawType = String(f?.type || 'abap.char').toLowerCase();
    const type = ALLOWED_ABAP_TYPES.has(rawType) ? rawType : 'abap.char';
    const length = type === 'abap.cuky'
      ? 5
      : type === 'abap.unit'
        ? 3
        : type === 'abap.dats' || type === 'sysuuid_x16' || type === 'abap.utclong' || type === 'abap.boolean' || type === 'abap.int4'
          ? 0
          : Number(f?.length) > 0
            ? Math.min(255, Number(f.length))
            : type === 'abap.curr' || type === 'abap.quan' || type === 'abap.dec'
              ? 15
              : 40;

    fields.push({
      fieldId: `FLD-AI-${name}`,
      name,
      label: String(f?.label || name).slice(0, 40),
      type,
      length,
      isKey: false,
      isMandatory: Boolean(f?.isMandatory),
      semanticRole: String(f?.semanticRole || 'ATTRIBUTE').toUpperCase(),
      ...(type === 'abap.curr' ? { cukyField: f?.cukyField || 'Currency' } : {}),
      ...(type === 'abap.quan' ? { unitField: f?.unitField || 'UnitOfMeasure' } : {})
    });
  }

  // Ensure Currency exists if any abap.curr field is present
  if (fields.some((f) => f.type === 'abap.curr') && !seen.has('currency')) {
    fields.push({
      fieldId: 'FLD-AI-Currency',
      name: 'Currency',
      label: 'Currency',
      type: 'abap.cuky',
      length: 5,
      isKey: false,
      isMandatory: true,
      semanticRole: 'CURRENCY_CODE'
    });
  }

  // Ensure UnitOfMeasure exists if any abap.quan field is present
  if (fields.some((f) => f.type === 'abap.quan') && !seen.has('unitofmeasure')) {
    fields.push({
      fieldId: 'FLD-AI-UnitOfMeasure',
      name: 'UnitOfMeasure',
      label: 'Unit of Measure',
      type: 'abap.unit',
      length: 3,
      isKey: false,
      isMandatory: true,
      semanticRole: 'UNIT_OF_MEASURE'
    });
  }

  return fields.slice(0, 14);
}

export function buildBlueprintCacheKey({ tcode, description = '', businessArea = '', businessContextText = '', screenshotBase64 = null } = {}) {
  const cleanTcode = String(tcode || 'ZCUSTOM').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  const screenshotHash = screenshotBase64
    ? crypto.createHash('sha256').update(String(screenshotBase64)).digest('hex')
    : '';
  return crypto
    .createHash('sha256')
    .update(`${cleanTcode}|${description}|${businessArea}|${businessContextText}|${screenshotHash}`)
    .digest('hex');
}

export function hasExternalAiConsent(consent, env = process.env) {
  if (env.FIORIX_EXTERNAL_AI_ENABLED !== 'true') return false;
  if (!consent || consent.status !== 'GRANTED') return false;
  if (consent.expiresAt) {
    const exp = Date.parse(consent.expiresAt);
    if (Number.isFinite(exp) && exp <= Date.now()) return false;
  }
  return true;
}

export class AiArchitectService {
  resolveApiKey(overrideKey = null) {
    return overrideKey || process.env.GEMINI_API_KEY || null;
  }

  isConfigured(overrideKey = null) {
    return Boolean(this.resolveApiKey(overrideKey));
  }

  getCachedBlueprint({ tcode, description = '', businessArea = '', businessContextText = '', screenshotBase64 = null } = {}) {
    const cacheKey = buildBlueprintCacheKey({ tcode, description, businessArea, businessContextText, screenshotBase64 });
    loadPersistentCache();
    return blueprintCache.get(cacheKey) || null;
  }

  async _callGeminiJson({ parts, systemInstruction, apiKey, timeoutMs = 15000 }) {
    const key = this.resolveApiKey(apiKey);
    if (!key) return null;

    const candidateModels = Array.from(new Set([
      GEMINI_MODEL,
      'gemini-3.1-flash-lite',
      'gemini-flash-latest',
      'gemini-flash-lite-latest',
      'gemini-2.5-pro'
    ]));

    for (let attempt = 0; attempt < candidateModels.length; attempt++) {
      const model = candidateModels[attempt];
      const body = {
        ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
          maxOutputTokens: 4096,
          ...(model.startsWith('gemini-2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {})
        }
      };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const url = `${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal
        });
        if (!res.ok) {
          const errTxt = await res.text().catch(() => '');
          console.warn(`[AiArchitectService] Gemini (${model}) HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
          if (attempt < candidateModels.length - 1) {
            await new Promise((r) => setTimeout(r, 500));
            continue;
          }
          return null;
        }
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) return null;
        return JSON.parse(text);
      } catch (err) {
        console.warn(`[AiArchitectService] Gemini (${model}) call skipped/failed:`, err?.message || err);
        if (attempt < candidateModels.length - 1) {
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
        return null;
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }

  /**
   * Synthesizes a domain-tailored Clean Core RAP + Fiori blueprint for any custom Z* T-Code
   * using optional text context and/or SAP GUI screenshot.
   */
  async synthesizeCustomTCodeBlueprint({
    tcode,
    description = '',
    businessArea = '',
    businessContextText = '',
    screenshotBase64 = null,
    screenshotMimeType = 'image/png',
    ddicTables = [],
    apiKey = null,
    consent = null
  }) {
    if (!this.isConfigured(apiKey)) return null;
    if (!hasExternalAiConsent(consent)) return null;

    const cleanTcode = String(tcode || 'ZCUSTOM').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    const stem = cleanTcode.replace(/^Z_?/i, '') || 'CUSTOM';
    const cacheKey = buildBlueprintCacheKey({
      tcode: cleanTcode,
      description,
      businessArea,
      businessContextText,
      screenshotBase64
    });

    loadPersistentCache();
    if (blueprintCache.has(cacheKey)) {
      return blueprintCache.get(cacheKey);
    }

    const systemInstruction =
      'You are a Senior SAP S/4HANA 2023 Clean Core RAP & Fiori UI5 Architect. ' +
      'Given an SAP transaction code (Standard or Custom Z*/Y*, with optional description or SAP GUI screenshot), return ONLY valid JSON designing a production-grade SAP Fiori application. ' +
      'Use realistic SAP business field names in PascalCase (e.g., ProductionOrderNumber, OrderType, MaterialNumber, PlantCode, WorkCenter, TargetQuantity, UnitOfMeasure, OrderStatus, ScheduledStartDate, ResponsibleUser) and valid ABAP Cloud types (abap.char, abap.curr, abap.cuky, abap.quan, abap.unit, abap.dats, abap.int4). ' +
      'For Standard SAP T-Codes, mirror the authentic SAP domain fields, status values, validations, and business actions.';

    const ddicSummary = Array.isArray(ddicTables) && ddicTables.length > 0
      ? ` Verified S21 DDIC Tables (DO NOT invent Z*_HDR/_ITM tables; ground design in these): ${ddicTables.slice(0, 12).map((t) => (typeof t === 'string' ? t : t.tableName || t.name)).filter(Boolean).join(', ')}.`
      : '';
    const promptText = `Analyze SAP Transaction "${cleanTcode}" (Description: "${description || 'SAP Business Transaction'}", Area: "${businessArea || 'Enterprise Operations'}", User Context: "${businessContextText || 'Modernize to SAP Fiori Horizon'}").${ddicSummary}
Return JSON with this exact shape:
{
  "recommendedFloorplan": "LIST_REPORT_OBJECT_PAGE | WORKLIST | ANALYTICAL_LIST_PAGE | OVERVIEW_PAGE | FREESTYLE_WIZARD",
  "floorplanRationale": "1 concise sentence explaining why this floorplan fits ${cleanTcode}",
  "pageTitle": "Clean user-friendly Fiori app title (no duplicate T-code)",
  "customActions": [{ "label": "Short Button Label (2-3 words)" }],
  "rootEntity": {
    "name": "Z_I_${stem}Header",
    "businessName": "Human Business Object Name",
    "fields": [
      { "name": "PascalCaseField", "label": "Readable Label", "type": "abap.char|abap.curr|abap.cuky|abap.dats|abap.int4", "length": 10, "isMandatory": true, "semanticRole": "BUSINESS_KEY|STATUS|AMOUNT|CURRENCY_CODE|DATE|BUSINESS_PARTNER|TEXT" }
    ]
  },
  "childEntity": {
    "name": "Z_I_${stem}Item",
    "businessName": "Line Item Name",
    "fields": [
      { "name": "PascalCaseField", "label": "Readable Label", "type": "abap.char|abap.quan|abap.unit|abap.curr", "length": 10, "isMandatory": true, "semanticRole": "BUSINESS_KEY|TEXT|QUANTITY|AMOUNT" }
    ]
  },
  "requirements": [
    {
      "title": "Concise requirement title",
      "category": "FUNCTIONAL|ACTION|VALIDATION|AUTHORIZATION|UI",
      "priority": "MUST_HAVE|SHOULD_HAVE",
      "description": "Clear functional requirement description",
      "acceptanceCriteria": ["Verifiable check 1", "Verifiable check 2"]
    }
  ],
  "sampleMockRows": [
    { "FieldNameMatchingRoot": "realistic domain value (never MOCK-1001 or generic placeholders)" }
  ]
}
Provide 7-9 meaningful root fields (always include a business key, org/plant/company unit, status field, and relevant dates/quantities/amounts), 4-5 child fields, 8-10 comprehensive requirements covering FUNCTIONAL (list/filter/detail/CRUD), ACTION (business actions & status transitions), VALIDATION (field/quantity/date rules), AUTHORIZATION (PFCG/DCL/org-level), and UI (responsive sections/badges/export), 2-3 customActions, and 6 realistic sampleMockRows (with YYYY-MM-DD dates). Keep descriptions crisp.`;

    const parts = [{ text: promptText }];
    if (screenshotBase64) {
      parts.push({
        inlineData: {
          mimeType: screenshotMimeType || 'image/png',
          data: screenshotBase64.replace(/^data:[^;]+;base64,/, '')
        }
      });
    }

    const raw = await this._callGeminiJson({ parts, systemInstruction, apiKey });
    if (!raw || !raw.rootEntity || !Array.isArray(raw.rootEntity.fields)) {
      return null;
    }

    const recommendedFloorplan = ALLOWED_FLOORPLANS.has(String(raw.recommendedFloorplan || '').toUpperCase())
      ? String(raw.recommendedFloorplan).toUpperCase()
      : 'LIST_REPORT_OBJECT_PAGE';

    const rootName = sanitizeIdentifier(raw.rootEntity.name || `Z_I_${stem}Header`, `Z_I_${stem}Header`);
    const rootFields = sanitizeFields(raw.rootEntity.fields, rootName);
    const childName = sanitizeIdentifier(raw.childEntity?.name || `Z_I_${stem}Item`, `Z_I_${stem}Item`);
    const childFields = raw.childEntity?.fields?.length
      ? sanitizeFields(raw.childEntity.fields, childName)
      : null;

    const visibleColumns = rootFields
      .filter((f) => f.type !== 'sysuuid_x16' && !/^(ADMIN_|KEY$)/i.test(String(f.semanticRole || '')))
      .slice(0, 6)
      .map((f) => f.name);

    const customActions = (Array.isArray(raw.customActions) ? raw.customActions : [])
      .map((a) => ({ label: String(a?.label || a || '').trim().slice(0, 32) }))
      .filter((a) => a.label)
      .slice(0, 3);

    const sampleMockRows = Array.isArray(raw.sampleMockRows)
      ? raw.sampleMockRows.slice(0, 8).map((row, idx) => {
          const normalized = {};
          for (const f of rootFields) {
            if (f.type === 'sysuuid_x16') {
              normalized[f.name] = `00000000-0000-0000-0000-${String(idx + 1).padStart(12, '0')}`;
            } else if (row && row[f.name] !== undefined) {
              normalized[f.name] = row[f.name];
            } else if (f.semanticRole === 'STATUS') {
              normalized[f.name] = ['APPROVED', 'PENDING_REVIEW', 'IN_PROCESS', 'DRAFT'][idx % 4];
            } else if (f.type === 'abap.cuky') {
              normalized[f.name] = 'USD';
            } else if (f.type === 'abap.curr' || f.type === 'abap.dec' || f.type === 'abap.quan') {
              normalized[f.name] = Number(((idx + 1) * 1450.5).toFixed(2));
            } else {
              normalized[f.name] = `${f.label} ${idx + 1}`;
            }
          }
          return normalized;
        })
      : [];

    const result = {
      aiPowered: true,
      model: GEMINI_MODEL,
      recommendedFloorplan,
      floorplanRationale: String(raw.floorplanRationale || `Selected ${recommendedFloorplan.replace(/_/g, ' ')} based on ${cleanTcode} workflow.`),
      pageTitle: String(raw.pageTitle || `Manage ${cleanTcode}`).slice(0, 60),
      customActions,
      visibleColumns,
      rootEntity: {
        entityId: `ENT-${cleanTcode}-ROOT`,
        name: rootName,
        businessName: String(raw.rootEntity.businessName || `${cleanTcode} Header`),
        entityType: 'ROOT',
        isRoot: true,
        tableName: `Z${stem.slice(0, 10)}_HDR`,
        fields: rootFields
      },
      childEntity: childFields
        ? {
            entityId: `ENT-${cleanTcode}-ITEM`,
            name: childName,
            businessName: String(raw.childEntity?.businessName || `${cleanTcode} Items`),
            entityType: 'CHILD',
            isRoot: false,
            tableName: `Z${stem.slice(0, 8)}_ITM`,
            fields: childFields
          }
        : null,
      requirements: (Array.isArray(raw.requirements) ? raw.requirements : []).slice(0, 12).map((r, idx) => ({
        requirementId: `REQ-${cleanTcode}-AI-${idx + 1}`,
        title: String(r?.title || `Requirement ${idx + 1}`).slice(0, 90),
        category: ['FUNCTIONAL', 'ACTION', 'VALIDATION', 'AUTHORIZATION', 'UI'].includes(String(r?.category || '').toUpperCase())
          ? String(r.category).toUpperCase()
          : 'FUNCTIONAL',
        priority: String(r?.priority || '').toUpperCase() === 'SHOULD_HAVE' ? 'SHOULD_HAVE' : 'MUST_HAVE',
        status: 'DRAFT',
        sourceType: 'AI_ARCHITECT',
        description: String(r?.description || r?.title || ''),
        acceptanceCriteria: Array.isArray(r?.acceptanceCriteria) && r.acceptanceCriteria.length > 0
          ? r.acceptanceCriteria.map(String).slice(0, 4)
          : ['Verify requirement behavior in Fiori UI and OData V4 service.'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })),
      sampleMockRows
    };

    if (blueprintCache.size > 200) {
      const firstKey = blueprintCache.keys().next().value;
      blueprintCache.delete(firstKey);
    }
    blueprintCache.set(cacheKey, result);
    savePersistentCache();
    return result;
  }

  /**
   * Interprets natural-language UI Copilot requests for Step 5 Live Preview.
   */
  async interpretCopilotRequest({ prompt, project, apiKey = null }) {
    if (!this.isConfigured(apiKey) || !prompt) return null;

    const pid = project?.projectId || 'GLOBAL';
    const used = copilotCallCounts.get(pid) || 0;
    if (used >= MAX_COPILOT_AI_CALLS) {
      return null;
    }
    copilotCallCounts.set(pid, used + 1);

    const currentPrefs = project?.requirementsSpec?.uiPreferences || {};
    const rootEnt = project?.dataModelSpec?.entities?.find((e) => e.entityType === 'ROOT' || e.isRoot) || project?.dataModelSpec?.entities?.[0];
    const fieldNames = (rootEnt?.fields || []).map((f) => ({ name: f.name, label: f.label }));

    const systemInstruction =
      'You are an SAP Fiori UI5 Copilot. Convert the user request into a compact JSON patch for uiPreferences. Return ONLY valid JSON.';

    const promptText = `User request: "${prompt}"
Current uiPreferences: ${JSON.stringify(currentPrefs)}
Available fields: ${JSON.stringify(fieldNames)}

Return JSON:
{
  "summary": "1-line description of what changed",
  "uiPreferencesPatch": {
    "floorplan": "optional: LIST_REPORT_OBJECT_PAGE | WORKLIST | ANALYTICAL_LIST_PAGE | OVERVIEW_PAGE | FREESTYLE_WIZARD",
    "kpiHeader": "optional boolean",
    "statusBadge": "optional boolean",
    "bulkActions": "optional boolean",
    "pageTitle": "optional string",
    "addCustomActions": ["optional array of new button labels"],
    "renamedLabels": { "FieldName": "New Label" },
    "visibleColumns": ["optional array of field names to show"]
  }
}`;

    const raw = await this._callGeminiJson({
      parts: [{ text: promptText }],
      systemInstruction,
      apiKey,
      timeoutMs: 10000
    });
    if (!raw || !raw.uiPreferencesPatch) return null;

    const p = raw.uiPreferencesPatch;
    const patch = {};
    if (p.floorplan && ALLOWED_FLOORPLANS.has(String(p.floorplan).toUpperCase())) {
      patch.floorplan = String(p.floorplan).toUpperCase();
    }
    if (typeof p.kpiHeader === 'boolean') patch.kpiHeader = p.kpiHeader;
    if (typeof p.statusBadge === 'boolean') patch.statusBadge = p.statusBadge;
    if (typeof p.bulkActions === 'boolean') patch.bulkActions = p.bulkActions;
    if (typeof p.pageTitle === 'string' && p.pageTitle.trim()) patch.pageTitle = p.pageTitle.trim();
    if (p.renamedLabels && typeof p.renamedLabels === 'object' && !Array.isArray(p.renamedLabels)) {
      patch.renamedLabels = { ...(currentPrefs.renamedLabels || {}), ...p.renamedLabels };
    }
    if (Array.isArray(p.visibleColumns) && p.visibleColumns.length > 0) {
      patch.visibleColumns = p.visibleColumns;
    }
    if (Array.isArray(p.addCustomActions) && p.addCustomActions.length > 0) {
      const existing = Array.isArray(currentPrefs.customActions) ? currentPrefs.customActions : [];
      const added = p.addCustomActions.map((lbl) => ({ label: String(lbl).trim() })).filter((a) => a.label);
      patch.customActions = [...existing, ...added];
    }

    if (Object.keys(patch).length === 0) return null;
    return {
      summary: String(raw.summary || 'Applied AI UI customization'),
      uiPreferencesPatch: patch
    };
  }

  /**
   * Synthesizes a Clean Core ABAP Cloud EML method body for a RAP behavior method
   * (validation, determination, or action). Returns null if unconfigured or unsafe.
   */
  async synthesizeBehaviorMethodBody({
    rootInterfaceName,
    entityName,
    methodType,
    methodName,
    requirement,
    fields = [],
    apiKey = null
  }) {
    const resolvedKey = apiKey || process.env.GEMINI_API_KEY || null;
    if (!resolvedKey || !requirement) return null;

    const fieldSummary = fields.map((f) => `${f.name}:${f.type}${f.isKey ? '(KEY)' : ''}`).join(', ');
    const systemInstruction = [
      'You are an SAP S/4HANA 2023 Clean Core ABAP Cloud RAP expert.',
      'Return ONLY valid JSON: {"abapBody": "<ABAP statements>", "notes": "<short summary>"}.',
      'Rules: Emit ONLY statements inside METHOD..ENDMETHOD (no METHOD/ENDMETHOD lines).',
      'Use ONLY released ABAP Cloud EML (READ ENTITIES OF ... IN LOCAL MODE, MODIFY ENTITIES OF ... IN LOCAL MODE, failed-..., reported-..., cl_abap_context_info).',
      'NEVER use CALL FUNCTION, COMMIT WORK, ROLLBACK WORK, EXEC SQL, or SELECT * FROM non-released tables.',
      'Use ONLY field names from the provided field list.'
    ].join(' ');

    const promptText = `Entity: ${entityName} (Root Interface: ${rootInterfaceName})
Method Type: ${methodType} (${methodName})
Fields: ${fieldSummary}
Requirement: ${requirement.requirementId} - ${requirement.title}
Description: ${requirement.description || requirement.title}
RuleSpec: ${JSON.stringify(requirement.ruleSpec || {})}`;

    const raw = await this._callGeminiJson({
      parts: [{ text: promptText }],
      systemInstruction,
      apiKey: resolvedKey,
      timeoutMs: 12000
    });

    if (!raw || typeof raw.abapBody !== 'string') return null;
    const body = raw.abapBody.trim();
    if (!body || body.length > 6000) return null;
    if (/\b(CALL\s+FUNCTION|COMMIT\s+WORK|ROLLBACK\s+WORK|EXEC\s+SQL)\b/i.test(body)) {
      return null;
    }
    return {
      abapBody: body,
      notes: String(raw.notes || 'Synthesized via Gemini ABAP Cloud EML')
    };
  }
}

export const defaultAiArchitectService = new AiArchitectService();
