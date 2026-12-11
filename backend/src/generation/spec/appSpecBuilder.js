/**
 * Fiorify — Canonical App Spec Builder (Single Source of Truth)
 *
 * Unifies evidenceRegister, dataModelSpec, requirementsSpec, uiPreferences,
 * and architectureSpec into one normalized appSpec consumed by ABAP, BDEF,
 * Annotations, Mock Server, and Live Preview.
 */

import { resolveProjectRuleSpecs } from '../requirements/ruleSpecEngine.js';

export function buildAppSpec(project) {
  if (!project) return null;
  const tcode = String(project.sourceTransactionCode || 'CUSTOM').toUpperCase();
  const uiPrefs = project.requirementsSpec?.uiPreferences || {};
  const entities = project.dataModelSpec?.entities || [];
  const relationships = project.dataModelSpec?.relationships || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0] || null;
  const { rules, actionRules } = resolveProjectRuleSpecs(project);

  // Extract screenshot TAB / UI_SECTION findings for Object Page layout
  const evidenceItems = project.evidenceRegister?.items || [];
  const findings = evidenceItems.flatMap((it) => it?.extraction?.findings || []).filter((f) => f.reviewStatus !== 'REJECTED');
  const tabs = [];
  const seenTabs = new Set();
  for (const f of findings) {
    if (f.type === 'TAB' || f.type === 'UI_SECTION') {
      const label = String(f.value?.label || f.value?.title || '').trim();
      const key = label.toLowerCase();
      if (label && !seenTabs.has(key)) {
        seenTabs.add(key);
        tabs.push({ id: label.replace(/[^a-zA-Z0-9]/g, '') || `Sec${tabs.length + 1}`, title: label, type: f.type });
      }
    }
  }

  const sec = project.architectureSpec?.security || project.securitySpec || {};

  return {
    tcode,
    appTitle: uiPrefs.pageTitle || project.projectName || `${tcode} Application`,
    rootEntityName: rootEntity?.name || `Z_I_${tcode}Header`,
    entities: entities.map((e) => ({
      ...e,
      fields: (e.fields || []).map((f) => ({
        ...f,
        isCalculated: rules.some((r) => r.ruleType === 'CALCULATION' && String(r.targetField || '').toLowerCase() === String(f.name || '').toLowerCase())
      }))
    })),
    relationships,
    rules,
    actions: actionRules,
    sections: Array.isArray(uiPrefs.sections) && uiPrefs.sections.length > 0 ? uiPrefs.sections : tabs,
    roles: Array.isArray(sec.roles) ? sec.roles : [],
    authObject: sec.authObject || null,
    dclField: sec.dclField || sec.dclFilterField || null
  };
}
