import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInteractiveFioriPreviewHtml } from '../src/generation/preview/fioriHorizonTemplate.js';
import { generateFreestyleUi5Artifacts } from '../src/generation/fiori/freestyleUi5Generator.js';
import { defaultAiArchitectService } from '../src/services/ai/aiArchitectService.js';
import { synthesizeTransactionTitle, inferLineOfBusiness } from '../src/services/standardTransactionKnowledge.js';
import { semanticArchetypeEngine, DOMAIN_ARCHETYPES } from '../src/generation/datamodel/semanticArchetypeEngine.js';
import { defaultPreviewManager } from '../src/generation/preview/previewManager.js';
import { generateBehaviorImplementationClass } from '../src/generation/abap/behaviorClassGenerator.js';
import { generateCdsEntities } from '../src/generation/abap/cdsViewEntityGenerator.js';

function makeSampleProject(tcode, floorplan) {
  return {
    projectId: `GEN-${tcode}-TEST`,
    projectName: `${tcode} — Custom Modernization`,
    sourceTransactionCode: tcode,
    requirementsSpec: {
      uiPreferences: {
        floorplan,
        kpiHeader: true,
        statusBadge: true
      }
    },
    dataModelSpec: {
      entities: [
        {
          entityId: 'ENT-ROOT',
          name: `Z_I_${tcode}`,
          businessName: `${tcode} Document`,
          entityType: 'ROOT',
          isRoot: true,
          fields: [
            { name: 'DocUUID', label: 'Technical Key', type: 'sysuuid_x16', isKey: true },
            { name: 'DocumentNumber', label: 'Document No', type: 'abap.char', length: 16, semanticRole: 'BUSINESS_KEY' },
            { name: 'VendorName', label: 'Vendor', type: 'abap.char', length: 40, semanticRole: 'BUSINESS_PARTNER' },
            { name: 'NetAmount', label: 'Amount', type: 'abap.curr', length: 15, semanticRole: 'AMOUNT' },
            { name: 'Currency', label: 'Currency', type: 'abap.cuky', length: 5, semanticRole: 'CURRENCY_CODE' },
            { name: 'ApprovalStatus', label: 'Status', type: 'abap.char', length: 20, semanticRole: 'STATUS' }
          ]
        }
      ],
      relationships: []
    }
  };
}

test('Multi-Floorplan UI Differentiation: 5 floorplans render genuinely distinct HTML layouts with valid JS', () => {
  const listReportHtml = buildInteractiveFioriPreviewHtml(makeSampleProject('ZPBBELD', 'LIST_REPORT_OBJECT_PAGE'));
  const worklistHtml = buildInteractiveFioriPreviewHtml(makeSampleProject('ZAPPROVE', 'WORKLIST'));
  const alpHtml = buildInteractiveFioriPreviewHtml(makeSampleProject('ZSPEND_REP', 'ANALYTICAL_LIST_PAGE'));
  const ovpHtml = buildInteractiveFioriPreviewHtml(makeSampleProject('ZCOCKPIT', 'OVERVIEW_PAGE'));
  const wizardHtml = buildInteractiveFioriPreviewHtml(makeSampleProject('ZCREATE_REQ', 'FREESTYLE_WIZARD'));

  // 1. List Report: SmartFilterBar + visible table
  assert.match(listReportHtml, /id="searchFilter"/);
  assert.doesNotMatch(listReportHtml, /id="worklistQueueBar"/);

  // 2. Worklist: Queue IconTabBar + inline Approve/Reject actions (no SmartFilterBar)
  assert.match(worklistHtml, /id="worklistQueueBar"/);
  assert.match(worklistHtml, /handleInlineRowAction/);
  assert.doesNotMatch(worklistHtml, /class="fiori-filter-bar"/);

  // 3. Analytical List Page: Interactive Visual Filter Bar
  assert.match(alpHtml, /id="alpVisualFilterBar"/);
  assert.match(alpHtml, /id="alpChartBars"/);

  // 4. Overview Page: OVP Card Grid with hidden flat table by default
  assert.match(ovpHtml, /id="ovpDashboardGrid"/);
  assert.match(ovpHtml, /id="ovpKpiBody"/);
  assert.match(ovpHtml, /id="mainTableCard" class="fiori-card" style="display: none;"/);

  // 5. Freestyle Wizard: 3-Step Guided Wizard with hidden flat table by default
  assert.match(wizardHtml, /id="freestyleWizardCard"/);
  assert.match(wizardHtml, /wizardStep1/);
  assert.match(wizardHtml, /wizardStep3/);
  assert.match(wizardHtml, /id="mainTableCard" class="fiori-card" style="display: none;"/);

  // Verify embedded <script> has valid JS syntax across all 5 floorplans
  for (const html of [listReportHtml, worklistHtml, alpHtml, ovpHtml, wizardHtml]) {
    const m = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(m && m[1], 'Preview HTML must contain a <script> block');
    assert.doesNotThrow(() => new Function(m[1]), 'Preview <script> must parse cleanly with 0 JS syntax errors');
  }
});

test('Freestyle UI5 Generator produces distinct XML views per floorplan', () => {
  const worklistArts = generateFreestyleUi5Artifacts(makeSampleProject('ZAPPROVE', 'WORKLIST'), {});
  const ovpArts = generateFreestyleUi5Artifacts(makeSampleProject('ZCOCKPIT', 'OVERVIEW_PAGE'), {});
  const wizardArts = generateFreestyleUi5Artifacts(makeSampleProject('ZCREATE_REQ', 'FREESTYLE_WIZARD'), {});

  const wlView = worklistArts.find((a) => a.filePath.endsWith('Main.view.xml'))?.content || '';
  const ovpView = ovpArts.find((a) => a.filePath.endsWith('Main.view.xml'))?.content || '';
  const wizView = wizardArts.find((a) => a.filePath.endsWith('Main.view.xml'))?.content || '';

  assert.match(wlView, /IconTabBar/);
  assert.match(ovpView, /Overview Cockpit|GenericTile|NumericContent/i);
  assert.match(wizView, /Wizard|SimpleForm/i);
});

test('AI Architect Service caps Copilot calls per project to control cost', async () => {
  const project = makeSampleProject('ZCOSTCAP', 'LIST_REPORT_OBJECT_PAGE');
  project.projectId = `GEN-CAP-${Date.now()}`;
  const res = await defaultAiArchitectService.interpretCopilotRequest({
    prompt: 'Make status green',
    project,
    apiKey: ''
  });
  assert.equal(res, null);
});

test('Case 3 Z*/Y* title and line-of-business inference avoids generic Custom Application suffix', () => {
  assert.equal(synthesizeTransactionTitle('ZQM_DEFECT'), 'Quality Management Defect');
  assert.equal(inferLineOfBusiness('ZQM_DEFECT'), 'Quality Management');
  assert.equal(synthesizeTransactionTitle('ZQM_INSPECTION'), 'Quality Management Inspection');
  assert.equal(inferLineOfBusiness('ZPURCHASE'), 'Supply Chain / Procurement');
});

test('Domain-aware Z* classification and aligned mock rows prevent blank -- cells', () => {
  assert.equal(semanticArchetypeEngine.classifyDomain('ZMM_VENDOR'), DOMAIN_ARCHETYPES.MM);
  assert.equal(semanticArchetypeEngine.classifyDomain('ZQM_DEFECT'), DOMAIN_ARCHETYPES.QM);

  const proj = makeSampleProject('ZMM_VENDOR', 'ANALYTICAL_LIST_PAGE');
  proj.dataModelSpec.sampleMockRows = [
    { UnrelatedAiField: 'foo', ApprovalStatus: 'APPROVED' },
    { UnrelatedAiField: 'bar' }
  ];
  const store = defaultPreviewManager.generateSyntheticRecords(proj);
  const rows = store['Z_I_ZMM_VENDOR'] || [];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].ApprovalStatus, 'APPROVED');
  assert.ok(rows[0].DocumentNumber, 'Missing fields in sampleMockRows must be filled deterministically');
  assert.ok(rows[1].VendorName, 'Every column in rootEntity.fields must have a non-empty value');
});

test('Executable Requirement ruleSpec compiles into real ABAP EML and CDS Value Help (no TODO stubs)', () => {
  const proj = makeSampleProject('ZEXEC_RULE', 'WORKLIST');
  proj.requirementsSpec.items = [
    {
      requirementId: 'REQ-VAL-1',
      title: 'Validate NetAmount (> 0)',
      category: 'VALIDATION',
      status: 'CONFIRMED',
      ruleSpec: { ruleType: 'FIELD_VALIDATION', targetField: 'NetAmount', operator: 'POSITIVE', threshold: 0, errorMessage: 'Amount must be positive.' }
    },
    {
      requirementId: 'REQ-ACT-1',
      title: 'Action: Approve',
      category: 'ACTION',
      status: 'CONFIRMED',
      ruleSpec: { ruleType: 'WORKFLOW_ACTION', targetField: 'ApprovalStatus', targetValue: 'APPROVED' }
    },
    {
      requirementId: 'REQ-VH-1',
      title: 'Value Help: VendorName -> I_SupplierStdVH',
      category: 'UI_INTERACTION',
      status: 'CONFIRMED',
      ruleSpec: { ruleType: 'VALUE_HELP_BINDING', targetField: 'VendorName', valueHelpEntity: 'I_SupplierStdVH', valueHelpElement: 'Supplier' }
    }
  ];
  const arch = { selectedProfile: 'MANAGED_RAP_DRAFT', draftDecision: { enabled: true } };
  const bpArts = generateBehaviorImplementationClass(proj, arch);
  const bpCode = bpArts[0]?.content || '';
  assert.match(bpCode, /IF <ls_entity>-NetAmount <= 0\./);
  assert.match(bpCode, /%element-NetAmount = if_abap_behv=>mk-on/);
  assert.match(bpCode, /UPDATE FIELDS \( ApprovalStatus LastChangedAt \)/);
  assert.doesNotMatch(bpCode, /TODO: Read entity buffer/);

  const cdsArts = generateCdsEntities(proj, arch);
  const projCds = cdsArts.find((a) => a.objectName.startsWith('ZC_'))?.content || '';
  assert.match(projCds, /@Consumption\.valueHelpDefinition: \[\{ entity: \{ name: 'I_SupplierStdVH', element: 'Supplier' \} \}\]/);
});
