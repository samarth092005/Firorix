/**
 * Fiorify — Security Middleware & Request Sanitation Utilities (SEC-004)
 *
 * Enforces rejection or sanitization of client-controlled security fields:
 * - createdBy, creatorId, creatorRole
 * - tenantId (must strictly be inferred from verified token/context)
 * - approvedBy, approvalStatus, approvalSignature, architectApproved, leadArchitectApproval
 * - auditEvents, auditHistory
 * - isAdmin, roles, permissions, scopes
 * - trustedScore, verifiedEvidence, isProductionReady
 */

export const PROTECTED_SECURITY_FIELDS = Object.freeze([
  'createdBy',
  'creatorId',
  'creatorRole',
  'tenantId',
  'approvedBy',
  'approverId',
  'approverName',
  'approvalStatus',
  'approvalSignature',
  'architectApproved',
  'leadArchitectApproval',
  'lifecycleStatus',
  'lifecycleState',
  'auditEvents',
  'auditHistory',
  'auditMetadata',
  'trustedTimestamps',
  'createdAt',
  'updatedAt',
  'approvedAt',
  'handoffAuthorization',
  'generationAuthorization',
  'isAdmin',
  'roles',
  'permissions',
  'scopes',
  'trustedScore',
  'verifiedEvidence',
  'isProductionReady',
  'isEngineOperation',
  'isOverride',
  'overrideReason',
  'author',
  'actorId',
  'actorRole',
  'approvalProvenance'
]);

const PROTECTED_SET = new Set(PROTECTED_SECURITY_FIELDS);
const MAX_SANITIZE_DEPTH = 12;

function sanitizeRecursive(node, currentPath, allowedSet, detectedViolations, depth) {
  if (depth > MAX_SANITIZE_DEPTH || node === null || typeof node !== 'object') {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => sanitizeRecursive(item, currentPath, allowedSet, detectedViolations, depth + 1));
  }
  const clone = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      detectedViolations.push(currentPath ? `${currentPath}.${key}` : key);
      continue;
    }
    const fieldPath = currentPath ? `${currentPath}.${key}` : key;
    const isProtected = PROTECTED_SET.has(key);
    const isAllowed = allowedSet.has(fieldPath) || (depth === 0 && allowedSet.has(key));
    if (isProtected && !isAllowed) {
      detectedViolations.push(fieldPath);
      continue;
    }
    clone[key] = sanitizeRecursive(value, fieldPath, allowedSet, detectedViolations, depth + 1);
  }
  return clone;
}

/**
 * Sanitizes an object recursively by stripping or detecting client-supplied protected security fields.
 * Preserves legitimate nested business payloads while blocking nested lifecycle/approval/engine injections.
 *
 * @param {Record<string, any>} payload - Client request body
 * @param {object} options
 * @param {boolean} [options.strict=false] - If true, throws Error on finding protected fields
 * @param {string[]} [options.allowedFields=[]] - Specific fields or dot-paths permitted in this context
 * @returns {Record<string, any>} Sanitized payload clone
 */
export function sanitizeProtectedFields(payload, options = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return payload;
  }

  const { strict = false, allowedFields = [] } = options;
  const allowedSet = new Set(allowedFields);
  const detectedViolations = [];
  const sanitized = sanitizeRecursive(payload, '', allowedSet, detectedViolations, 0);

  if (typeof options.onViolation === 'function' && detectedViolations.length > 0) {
    options.onViolation(detectedViolations);
  }

  if (strict && detectedViolations.length > 0) {
    const error = new Error(
      `Security Violation: Request contains unauthorized protected security field(s): ${detectedViolations.join(', ')}`
    );
    error.code = 'SECURITY_FIELD_INJECTION';
    error.detectedFields = detectedViolations;
    throw error;
  }

  return sanitized;
}

/**
 * Middleware/helper to sanitize incoming payload for controllers.
 * Strips client-forged security attributes and attaches server-authoritative tenant/user context.
 *
 * @param {Record<string, any>} payload
 * @param {object} userContext
 * @returns {Record<string, any>}
 */
export function enforceAuthoritativeContext(payload, userContext = null) {
  const clean = sanitizeProtectedFields(payload, { strict: false });

  if (userContext && !userContext.isUnauthenticated) {
    clean.tenantId = userContext.tenantId || 'DEFAULT-TENANT-S21';
    clean.authorId = userContext.id || userContext.userId || 'system';
    clean.author = userContext.name || userContext.email || userContext.id || 'system';
    clean.actorRole = userContext.role || 'VIEWER';
  }

  return clean;
}
