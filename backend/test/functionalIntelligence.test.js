import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultCdsReuseRegistry } from '../src/generation/datamodel/cdsReuseRegistry.js';
import { defaultDomainKnowledgeRegistry } from '../src/generation/domain/domainKnowledgeRegistry.js';
import { defaultArchitectureDecisionEngine } from '../src/generation/architecture/architectureDecisionEngine.js';
import { ApplicationSpecService } from '../src/generation/specification/applicationSpecService.js';
import { validateApplicationSpec } from '../src/generation/specification/applicationSpecContract.js';
import { renderFunctionalSpecMarkdown } from '../src/generation/export/functionalSpecGenerator.js';

test('CdsReuseRegistry.evaluateReuseFit flags P_ views and C_*Q* queries while passing C1 views', () => {
  const ok = defaultCdsReuseRegistry.evaluateReuseFit(['I_SalesOrder', 'I_JournalEntry', 'I_Product']);
  assert.equal(ok.allC1Released, true);
  assert.equal(ok.warnings.length, 0);

  const bad = defaultCdsReuseRegistry.evaluateReuseFit(['P_InternalSecret', 'C_SalesOrderItemQry']);
  assert.equal(bad.allC1Released, false);
  assert.equal(bad.keyUserAllowed, false);
  assert.ok(bad.warnings.some((w) => w.includes('Private (P_)')));
});

test('DomainKnowledgeRegistry resolves FI and PM packs with workflow scenarios and auth objects', () => {
  const fi = defaultDomainKnowledgeRegistry.resolveDomainPack({ tcode: 'FB50' });
  assert.equal(fi.domainKey, 'FINANCIAL_ACCOUNTING');
  assert.ok(fi.standardCdsViews.includes('I_JournalEntry'));
  assert.ok(fi.standardWorkflowScenarios.length > 0);
  assert.ok(fi.standardAuthObjects.includes('F_BKPF_BUK'));

  const pm = defaultDomainKnowledgeRegistry.resolveDomainPack({ tcode: 'IW31' });
  assert.equal(pm.domainKey, 'PLANT_MAINTENANCE');
});

test('ArchitectureDecisionEngine includes functionalRouting for reporting and workflow', () => {
  const result = defaultArchitectureDecisionEngine.evaluate({
    projectId: 'PRJ-TEST-1',
    projectName: 'PO Approval Report',
    sourceTransactionCode: 'ZPO_RPT',
    requirementsSpec: {
      items: [
        { requirementId: 'REQ-1', status: 'CONFIRMED', category: 'REPORTING', title: 'Monthly PO KPI dashboard' },
        { requirementId: 'REQ-2', status: 'CONFIRMED', category: 'WORKFLOW', title: 'Multi-level matrix approval with BAdI' }
      ]
    },
    dataModelSpec: {
      entities: [{ entityId: 'E1', name: 'PurchaseOrder', isRoot: true, fields: [{ name: 'PurchaseOrder', type: 'String', isKey: true }] }]
    }
  });
  assert.equal(result.functionalRouting.consumptionPath, 'ANALYTICAL_KPI');
  assert.equal(result.functionalRouting.workflowRoute, 'FLEXIBLE_WORKFLOW_WITH_BADI');
});

test('ApplicationSpecService builds valid workflowSpec and cdsConsumptionSpec and renders FS markdown', () => {
  const svc = new ApplicationSpecService();
  const project = {
    projectId: 'PRJ-FS-1',
    projectName: 'ZPO_APPROVAL',
    sourceTransactionCode: 'ZPO_APP',
    businessDomain: 'PROCUREMENT',
    requirementsSpec: {
      specVersion: 1,
      items: [
        {
          requirementId: 'REQ-WF-1',
          status: 'CONFIRMED',
          category: 'WORKFLOW',
          title: 'PO Approval above 100k with rework on reject',
          structuredSpec: {
            condition: 'TotalNetOrderAmount > 100000',
            approvalLevels: [{ level: 1, role: 'Plant Head', agentType: 'TEAM_RESPONSIBILITY', mode: 'ANY_ONE' }]
          }
        },
        {
          requirementId: 'REQ-ENT-1',
          status: 'CONFIRMED',
          category: 'FIELD',
          title: 'PurchaseOrder',
          fieldSpec: { entity: 'PurchaseOrder', name: 'PurchaseOrder', type: 'String', length: 10, isKey: true, mandatory: true }
        },
        {
          requirementId: 'REQ-ENT-2',
          status: 'CONFIRMED',
          category: 'FIELD',
          title: 'CompanyCode',
          fieldSpec: { entity: 'PurchaseOrder', name: 'CompanyCode', type: 'String', length: 4, mandatory: true }
        }
      ]
    }
  };
  const spec = svc.buildSpec(project);
  assert.equal(spec.workflowSpec.enabled, true);
  assert.equal(spec.workflowSpec.exceptions.onReject, 'REWORK');
  assert.ok(spec.cdsConsumptionSpec.dclRestrictions.some((d) => d.field === 'CompanyCode'));
  assert.equal(validateApplicationSpec(spec).valid, true);

  const md = renderFunctionalSpecMarkdown(project, spec);
  assert.ok(md.includes('# SAP Functional Specification (FS): ZPO_APPROVAL'));
  assert.ok(md.includes('## 5. Workflow & Approval Matrix'));
  assert.ok(md.includes('Plant Head'));
});
