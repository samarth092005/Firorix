/**
 * Fiorify — Automated ABAP / CDS / BDEF / Preview Syntax Sanity Suite
 *
 * Regression guard for:
 * 1. ABAP Behavior Implementation Class: no C-style /* *\/ comments, no get_system_time() into utclong.
 * 2. RAP BDEF (ZI_* & ZC_*): no [object Object], projection BDEF emits use action for customActions.
 * 3. CDS Views & MDE: valid composition/parent ON clause, balanced braces/commas, #FOR_ACTION in MDE & annotations.xml.
 * 4. Fiori Horizon Live Preview: declares currentDetailKey, sets/resets on Object Page, enforces status lifecycle.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateCdsEntities } from '../src/generation/abap/cdsViewEntityGenerator.js';
import { generateBehaviorDefinition } from '../src/generation/abap/rapBehaviorGenerator.js';
import { generateBehaviorImplementationClass } from '../src/generation/abap/behaviorClassGenerator.js';
import { generateFioriAnnotationsXml } from '../src/generation/fiori/fioriAnnotationGenerator.js';
import { buildInteractiveFioriPreviewHtml } from '../src/generation/preview/fioriHorizonTemplate.js';
import { StaticValidationEngine } from '../src/generation/validation/staticValidationEngine.js';
import { findingsFromVision } from '../src/generation/evidence/extraction/findingRules.js';
import { buildEvidenceModelFromRegister } from '../src/generation/datamodel/dataModelService.js';
import { GenerationReadinessEngine } from '../src/generation/projects/generationReadinessEngine.js';
import { buildAppSpec } from '../src/generation/spec/appSpecBuilder.js';
import { synthesizeAsIsRequirements, resolveRequirementRules } from '../src/generation/requirements/ruleSpecEngine.js';
import { generateFioriProjectScaffolding } from '../src/generation/fiori/fioriProjectStructureGenerator.js';
import { buildProjectMockDataMap } from '../src/generation/preview/domainMockDataBuilder.js';
import { validateScreenshotMatch } from '../src/generation/evidence/evidenceIntelligenceService.js';
import { SapTransactionDiscoveryAdapter } from '../src/adapters/sapTransactionDiscoveryAdapter.js';

function createZgatepassProject() {
  return {
    projectId: 'GEN-ZGATEPASS-SYNTAX',
    sourceTransactionCode: 'ZGATEPASS',
    generationMode: 'CUSTOM_EVIDENCE',
    dataModelSpec: {
      entities: [
        {
          entityId: 'ent-hdr',
          name: 'ZGATEPASSHeader',
          businessName: 'Gate Pass Header',
          entityType: 'ROOT',
          isRoot: true,
          tableName: 'ZGATEPASSHE_HDR',
          fields: [
            { name: 'GatePassUuid', type: 'sysuuid_x16', isKey: true, isMandatory: true },
            { name: 'GatePassNo', type: 'abap.numc', length: 10, isMandatory: true },
            { name: 'Plant', type: 'abap.char', length: 4, isMandatory: true },
            { name: 'Status', type: 'abap.char', length: 20, semanticRole: 'STATUS' },
            { name: 'TotalValue', type: 'abap.curr', length: 15, decimals: 2, cukyField: 'Currency' },
            { name: 'Currency', type: 'abap.cuky', length: 5 },
            { name: 'LastChangedAt', type: 'utclong' }
          ]
        },
        {
          entityId: 'ent-itm',
          name: 'ZGATEPASSItem',
          businessName: 'Gate Pass Item',
          entityType: 'CHILD',
          isRoot: false,
          tableName: 'ZGATEPASS_ITM',
          fields: [
            { name: 'ItemUuid', type: 'sysuuid_x16', isKey: true, isMandatory: true },
            { name: 'ParentUuid', type: 'sysuuid_x16', isMandatory: true },
            { name: 'Material', type: 'abap.char', length: 40 },
            { name: 'QtyOut', type: 'abap.quan', length: 13, decimals: 3, unitField: 'UoM' },
            { name: 'UoM', type: 'abap.unit', length: 3 }
          ]
        }
      ],
      relationships: [
        {
          relationshipId: 'rel-1',
          name: '_ZGATEPASSItems',
          sourceEntityId: 'ent-hdr',
          targetEntityId: 'ent-itm',
          relationshipType: 'COMPOSITION',
          targetCardinality: '0..*'
        }
      ]
    },
    requirementsSpec: {
      items: [
        { requirementId: 'REQ-1', title: 'RGP Validation', category: 'VALIDATION', status: 'CONFIRMED' }
      ],
      uiPreferences: {
        pageTitle: 'Manage Gate Passes',
        visibleColumns: ['GatePassNo', 'Plant', 'Status'],
        customActions: ['Submit for Approval', { label: 'Close Pass' }]
      }
    }
  };
}

const ARCH_DRAFT = {
  selectedProfile: 'MANAGED_RAP_DRAFT',
  draftDecision: { enabled: true },
  security: { authObject: 'Z_GATEPASS', roles: ['Z_GATE_USER'] }
};

describe('ABAP / CDS / BDEF / Preview Syntax Sanity', () => {
  it('ABAP Behavior Implementation Class has no C-style /* */ comments and does not misuse get_system_time or readonly LastChangedAt', () => {
    const project = createZgatepassProject();
    const clsArtifacts = generateBehaviorImplementationClass(project, ARCH_DRAFT);
    const clsArtifact = Array.isArray(clsArtifacts) ? clsArtifacts[0] : clsArtifacts;
    assert.ok(clsArtifact?.content, 'Behavior implementation class should be generated');
    assert.equal(clsArtifact.content.includes('/*'), false, 'ABAP must not contain C-style /* comments');
    assert.equal(clsArtifact.content.includes('*/'), false, 'ABAP must not contain C-style */ comments');
    assert.equal(clsArtifact.content.includes('get_system_time('), false, 'Must not use get_system_time() for utclong');
    assert.equal(/UPDATE\s+FIELDS\s*\([^)]*\bLastChangedAt\b[^)]*\)/i.test(clsArtifact.content), false, 'Must not update readonly LastChangedAt in EML');
  });

  it('Unmanaged ABAP Behavior Class also has zero C-style /* */ comments and no EML // typos', () => {
    const project = createZgatepassProject();
    const hdr = project.dataModelSpec.entities[0];
    hdr.fields = hdr.fields.map((f) => (f.name === 'LastChangedAt' ? { ...f, type: 'timestampl' } : f));
    const clsArtifacts = generateBehaviorImplementationClass(project, {
      ...ARCH_DRAFT,
      selectedProfile: 'UNMANAGED_RAP',
      draftDecision: { enabled: false }
    });
    const clsArtifact = Array.isArray(clsArtifacts) ? clsArtifacts[0] : clsArtifacts;
    assert.ok(clsArtifact?.content, 'Unmanaged behavior implementation class should be generated');
    assert.equal(clsArtifact.content.includes('/*'), false, 'Unmanaged ABAP must not contain /*');
    assert.equal(clsArtifact.content.includes('*/'), false, 'Unmanaged ABAP must not contain */');
    assert.equal(clsArtifact.content.includes('zi_zgatepassheader//'), false, 'Must not contain // EML separator');
  });

  it('Projection BDEF emits use action for customActions and never emits [object Object]', () => {
    const project = createZgatepassProject();
    const bdefs = generateBehaviorDefinition(project, ARCH_DRAFT);
    assert.equal(bdefs.length, 2, 'Should generate root and projection BDEF');

    const rootBdef = bdefs[0].content;
    const projBdef = bdefs[1].content;
    assert.equal(rootBdef.includes('[object Object]'), false);
    assert.equal(projBdef.includes('[object Object]'), false);
    assert.equal(rootBdef.includes('executeobjectObject'), false);
    assert.equal(projBdef.includes('executeobjectObject'), false);

    assert.ok(projBdef.includes('use action executeSubmitforApproval;'), 'Projection BDEF must expose Submit for Approval');
    assert.ok(projBdef.includes('use action executeClosePass;'), 'Projection BDEF must expose Close Pass');
  });

  it('CDS views have valid associations, balanced braces, and #FOR_ACTION in MDE & annotations.xml', () => {
    const project = createZgatepassProject();
    const cdsArtifacts = generateCdsEntities(project, ARCH_DRAFT);
    const ziHdr = cdsArtifacts.find((a) => a.objectName === 'ZI_ZGATEPASSHeader');
    const ziItm = cdsArtifacts.find((a) => a.objectName === 'ZI_ZGATEPASSItem');
    const zcMde = cdsArtifacts.find((a) => a.objectName === 'ZC_ZGATEPASSHeader_MDE');

    assert.ok(ziHdr?.content.includes('composition [0..*] of ZI_ZGATEPASSItem as _ZGATEPASSItems'));
    assert.ok(ziItm?.content.includes('on $projection.ParentUuid = _ZGATEPASSHeader.GatePassUuid'));

    for (const art of cdsArtifacts) {
      const openBraces = (art.content.match(/\{/g) || []).length;
      const closeBraces = (art.content.match(/\}/g) || []).length;
      assert.equal(openBraces, closeBraces, `${art.objectName} must have balanced braces`);
    }

    assert.ok(zcMde?.content.includes("type: #FOR_ACTION, dataAction: 'executeSubmitforApproval'"));
    assert.ok(zcMde?.content.includes("type: #FOR_ACTION, dataAction: 'executeClosePass'"));

    const ann = generateFioriAnnotationsXml(project, 'ZUI_ZGATEPASS_O4');
    assert.ok(ann.content.includes('<Annotation Term="UI.LineItem">'));
    assert.ok(ann.content.includes('<Annotation Term="UI.Identification">'));
    assert.ok(ann.content.includes('Type="UI.DataFieldForAction"'));
  });

  it('Fiori Horizon Live Preview declares currentDetailKey and guards lifecycle transitions', () => {
    const project = createZgatepassProject();
    const html = buildInteractiveFioriPreviewHtml(
      project,
      '/sap/opu/odata4/sap/zui_zgatepass_o4/srvd/sap/zui_zgatepass/0001'
    );
    assert.ok(html.includes('let currentDetailKey = null;'), 'Preview must declare currentDetailKey');
    assert.ok(html.includes('currentDetailKey = keyVal || null;'), 'openObjectPage must set currentDetailKey');
    assert.ok(html.includes('currentDetailKey = null;'), 'backToList must reset currentDetailKey');
    assert.ok(html.includes('Cannot Close Pass from Draft ('), 'Preview must block Close Pass on Draft');
  });

  it('1-entity CDS view has valid commas and passes StaticValidationEngine + @abaplint/core gate', () => {
    const project = {
      projectId: 'GEN-ZWEIGHBRIDGE-UNIT',
      sourceTransactionCode: 'ZWEIGHBRIDGE',
      generationMode: 'CUSTOM_EVIDENCE',
      dataModelSpec: {
        entities: [
          {
            entityId: 'ent-wb',
            name: 'ZWEIGHBRIDGEHeader',
            businessName: 'Weighment Header',
            entityType: 'ROOT',
            isRoot: true,
            tableName: 'ZWEIGHBRIDG_HDR',
            fields: [
              { name: 'WbUuid', type: 'sysuuid_x16', isKey: true, isMandatory: true },
              { name: 'WeighmentNo', type: 'abap.numc', length: 10, isMandatory: true },
              { name: 'VehicleNo', type: 'abap.char', length: 15, isMandatory: true },
              { name: 'GrossKg', type: 'abap.quan', length: 13, decimals: 3, unitField: 'UoM' },
              { name: 'TareKg', type: 'abap.quan', length: 13, decimals: 3, unitField: 'UoM' },
              { name: 'NetKg', type: 'abap.quan', length: 13, decimals: 3, unitField: 'UoM' },
              { name: 'ChallanQty', type: 'abap.quan', length: 13, decimals: 3, unitField: 'UoM' },
              { name: 'Diff', type: 'abap.dec', length: 7, decimals: 2 },
              { name: 'UoM', type: 'abap.unit', length: 3 },
              { name: 'Status', type: 'abap.char', length: 20, semanticRole: 'STATUS' }
            ]
          }
        ],
        relationships: []
      },
      requirementsSpec: {
        items: [
          { requirementId: 'R2', title: 'Weight values (Gross > 0, Tare > 0, Gross > Tare)', category: 'VALIDATION', status: 'CONFIRMED' },
          { requirementId: 'R3', title: 'Net weight calculated (Net = Gross - Tare, read-only)', category: 'DETERMINATION', status: 'CONFIRMED' },
          { requirementId: 'R5', title: 'Tolerance check (+/- 0.50%) & Exception', category: 'VALIDATION', status: 'CONFIRMED' },
          { requirementId: 'R7', title: 'Duplicate vehicle check', category: 'VALIDATION', status: 'CONFIRMED' }
        ],
        uiPreferences: {
          pageTitle: 'Manage Weighments',
          visibleColumns: ['WeighmentNo', 'VehicleNo', 'GrossKg', 'TareKg', 'NetKg', 'Diff', 'Status'],
          customActions: ['Capture First Weight', 'Capture Second Weight', 'Post Goods Receipt', 'Override Tolerance', 'Cancel Weighment']
        }
      },
      architectureSpec: ARCH_DRAFT
    };

    const cds = generateCdsEntities(project, ARCH_DRAFT);
    const zi = cds.find((a) => a.objectName === 'ZI_ZWEIGHBRIDGEHeader');
    assert.ok(zi.content.includes('status               as Status,'), 'Last user field before audit fields must keep comma');
    assert.ok(!/LocalLastChangedAt,\s*\}/.test(zi.content), 'Last audit field before } must not have trailing comma');

    const bdefs = generateBehaviorDefinition(project, ARCH_DRAFT);
    assert.ok(bdefs[0].content.includes('NetKg'), 'BDEF must include NetKg');
    assert.ok(bdefs[0].content.includes('( features : instance )'), 'BDEF actions must include features : instance');

    const cls = generateBehaviorImplementationClass(project, ARCH_DRAFT)[0];
    assert.ok(cls.content.includes('get_instance_features'), 'Behavior class must implement get_instance_features');
    assert.ok(cls.content.includes('<ls_ent>-GrossKg - <ls_ent>-TareKg'), 'Determination must compute Net = Gross - Tare');
    assert.ok(!cls.content.includes('zi_zweighbridgeheader//'), 'Must use \\\\ instead of // in EML derived type');
    assert.ok(cls.content.includes('SELECT SINGLE FROM zweighbridg_hdr'), 'Duplicate vehicle validation must query active table');

    const html = buildInteractiveFioriPreviewHtml(project, '/sap/opu/odata4/sap/zui_zweighbridge_o4/srvd/sap/zui_zweighbridge/0001');
    assert.ok(html.includes('recomputePreviewCalcs'), 'Live preview must include auto-calculation engine');
    assert.ok(html.includes('"ruleType":"CROSS_FIELD_COMPARE"'), 'Live preview must embed CROSS_FIELD_COMPARE rule');
    assert.ok(html.includes('"targetStatus":"First Weighed"'), 'Live preview must embed Capture First Weight -> First Weighed');

    const engine = new StaticValidationEngine();
    project.artifactRegistry = {
      artifacts: Object.fromEntries([...cds, ...bdefs, cls].map((a) => [a.artifactId, a]))
    };
    const report = engine.validateProject(project);
    const syntaxErrors = report.findings.filter((f) => f.severity === 'ERROR' && (f.category === 'ABAP_SYNTAX' || f.category === 'ABAP_CDS'));
    assert.equal(syntaxErrors.length, 0, `Expected 0 ABAP/CDS syntax errors, got: ${JSON.stringify(syntaxErrors)}`);
  });

  it('StaticValidationEngine + @abaplint/core blocks CDS comma errors and ABAP // typos', () => {
    const engine = new StaticValidationEngine();
    const report = engine.validateProject({
      projectId: 'GEN-BAD-SYNTAX',
      dataModelSpec: { entities: [{ entityId: 'e1', name: 'ZBADHeader', isRoot: true, fields: [{ name: 'Id', isKey: true }] }] },
      artifactRegistry: {
        artifacts: {
          a1: {
            artifactId: 'a1',
            artifactType: 'CDS_INTERFACE_VIEW',
            objectName: 'ZI_ZBADHeader',
            filePath: 'src/cds/zi_zbadheader.ddls.asddls',
            content: 'define root view entity ZI_ZBADHeader as select from zbad {\n  key id as Id\n  status as Status,\n}'
          },
          a2: {
            artifactId: 'a2',
            artifactType: 'RAP_BEHAVIOR_IMPLEMENTATION',
            objectName: 'ZBP_I_ZBADHEADER',
            filePath: 'src/classes/zbp_i_zbadheader.clas.abap',
            content: 'CLASS zbp_i_zbadheader IMPLEMENTATION.\n  METHOD m1.\n    DATA lt_u TYPE TABLE FOR UPDATE zi_zbadheader//zbadheader.\n  ENDMETHOD.\nENDCLASS.'
          }
        }
      }
    });
    const ruleIds = new Set(report.findings.map((f) => f.ruleId));
    assert.ok(ruleIds.has('RULE_GEN05_CDS_MISSING_COMMA'), 'Must catch missing CDS comma');
    assert.ok(ruleIds.has('RULE_GEN05_CDS_TRAILING_COMMA'), 'Must catch trailing CDS comma');
    assert.ok(ruleIds.has('RULE_GEN05_ABAP_EML_SEPARATOR'), 'Must catch // instead of \\\\ in EML');
  });

  it('Vision findings preserve radio options, mandatory/readonly/f4Help flags, drop GUI chrome & desc tokens, and build Data Model from SCREEN_FIELD', () => {
    const res = findingsFromVision({
      evidenceId: 'EV-1',
      providerId: 'gemini',
      sourceFilename: '01_initial.png',
      screen: {
        screenTitle: 'ZQM_MTC: Header',
        fields: [
          { label: 'Plant', controlType: 'input', mandatory: true, f4Help: true, section: 'Header' },
          { label: '/ 10', controlType: 'display', isDescriptionText: true },
          { label: 'Movement Type', controlType: 'radio', options: ['Inward', 'Outward', 'STO', 'Job Work'] },
          { label: 'Net Weight (kg)', controlType: 'display', readonly: true },
          { label: 'Lower Limit %', controlType: 'input' },
          { label: 'Vehicle No.', controlType: 'input', mandatory: true }
        ],
        buttons: [
          { label: 'More' },
          { label: 'Back' },
          { label: 'Usage Decision' }
        ],
        tables: [
          { title: 'Test Results', columns: ['', 'Char No.', '  ', 'Result'] }
        ]
      }
    });
    const plant = res.findings.find((f) => f.value?.label === 'Plant');
    const radio = res.findings.find((f) => f.value?.label === 'Movement Type');
    const net = res.findings.find((f) => f.value?.label === 'Net Weight (kg)');
    const tbl = res.findings.find((f) => f.type === 'TABLE_COLUMNS');
    const actions = res.findings.filter((f) => f.type === 'ACTION_CANDIDATE').map((f) => f.value?.label);

    assert.equal(plant?.value?.mandatory, true);
    assert.equal(plant?.value?.f4Help, true);
    assert.equal(plant?.value?.section, 'Header');
    assert.equal(res.findings.some((f) => f.value?.label === '/ 10'), false, 'Description token / 10 must be dropped');
    assert.deepEqual(actions, ['Usage Decision'], 'GUI chrome More/Back must be filtered');
    assert.deepEqual(radio?.value?.options, ['Inward', 'Outward', 'STO', 'Job Work']);
    assert.equal(net?.value?.readonly, true);
    assert.deepEqual(tbl?.value?.columns, ['Char No.', 'Result']);

    const suggested = buildEvidenceModelFromRegister(
      { items: [{ evidenceId: 'EV-1', extraction: { findings: res.findings } }] },
      'ZQM_MTC',
      [],
      []
    );
    const hdrFields = suggested.entities[0].fields;
    const fPlant = hdrFields.find((f) => f.name === 'Plant');
    const fNet = hdrFields.find((f) => f.name === 'NetWeightKg');
    const fLim = hdrFields.find((f) => f.name === 'LowerLimit');
    const fVeh = hdrFields.find((f) => f.name === 'VehicleNo');
    assert.equal(fPlant?.length, 4);
    assert.equal(fPlant?.isMandatory, true);
    assert.equal(fNet?.type, 'abap.quan');
    assert.equal(fLim?.type, 'abap.dec');
    assert.equal(fVeh?.type, 'abap.char');
    assert.equal(fVeh?.length, 15);
  });

  it('Preview uses readable appTitle in <h1> and Gate 10 carries location + autoFix', () => {
    const proj = createZgatepassProject();
    const html = buildInteractiveFioriPreviewHtml(proj, '/sap/opu/odata4/sap/zui_zgatepass_o4/srvd/sap/zui_zgatepass/0001');
    assert.ok(html.includes('<h1>\n            <span>Manage Gate Passes</span>'), 'Preview <h1> must show business title');

    const readiness = new GenerationReadinessEngine().evaluateReadiness({
      projectId: 'GEN-GATE-TEST',
      dataModelSpec: proj.dataModelSpec,
      requirementsSpec: { items: [{ requirementId: 'R1', status: 'CONFIRMED', priority: 'MUST_HAVE', acceptanceCriteria: ['ok'] }], uiPreferences: { floorplan: 'LIST_REPORT_OBJECT_PAGE' } },
      architectureSpec: { selectedProfile: 'MANAGED_RAP_DRAFT', security: {} }
    });
    const gate10 = readiness.checks.find((c) => c.id === 'GATE_10_SECURITY_ARCHITECTURE');
    assert.equal(gate10?.passed, false);
    assert.equal(gate10?.location?.view, 'architecture');
    assert.equal(gate10?.autoFix?.action, 'APPLY_RECOMMENDED_ROLES');
  });

  it('Phase 2: buildAppSpec, synthesizeAsIsRequirements, RANGE/AGGREGATE rules, and RAP action parameter abstract entities', () => {
    const proj = createZgatepassProject();
    proj.requirementsSpec.items.push({
      requirementId: 'REQ-ACT-OVERRIDE',
      title: 'Override Tolerance',
      description: 'Supervisor override requires reason',
      category: 'ACTION',
      status: 'CONFIRMED'
    });
    proj.requirementsSpec.uiPreferences.customActions.push({ label: 'Override Tolerance' });
    const appSpec = buildAppSpec(proj);
    assert.equal(appSpec.tcode, 'ZGATEPASS');
    assert.ok(appSpec.entities.length >= 1);
    assert.ok(appSpec.actions.length >= 1);

    const rangeRules = resolveRequirementRules({
      requirementId: 'REQ-RNG',
      title: 'LabValue outside LowerLimit and UpperLimit',
      description: 'Flag NOK when LabValue is outside LowerLimit and UpperLimit'
    }, [
      { name: 'LowerLimit', label: 'Lower Limit' },
      { name: 'UpperLimit', label: 'Upper Limit' },
      { name: 'LabValue', label: 'Lab Value' }
    ]);
    assert.equal(rangeRules[0]?.ruleType, 'RANGE');
    assert.equal(rangeRules[0]?.lowerField, 'LowerLimit');
    assert.equal(rangeRules[0]?.upperField, 'UpperLimit');

    const synth = synthesizeAsIsRequirements([
      {
        findingId: 'F1',
        type: 'VALIDATION_MESSAGE',
        value: { text: 'Net Weight cannot exceed Gross Weight' },
        evidenceFilename: '02_weighment.png'
      },
      {
        findingId: 'F2',
        type: 'SCREEN_FIELD',
        value: { label: 'Closure Reason', mandatory: true },
        evidenceFilename: '05_report.png'
      },
      {
        findingId: 'F3',
        type: 'STATUS_INDICATOR',
        value: { status: 'Pending Approval' },
        evidenceFilename: '05_report.png'
      }
    ], [{ name: 'NetWeight', label: 'Net Weight' }, { name: 'GrossWeight', label: 'Gross Weight' }], []);
    assert.ok(synth.newRequirements.length >= 1, 'Should auto-promote As-Is requirements');
    assert.ok(synth.openQuestions.length >= 1, 'Should generate Open Questions for mandatory/validation review');

    const bdefArtifacts = generateBehaviorDefinition(proj, {
      selectedProfile: 'MANAGED_RAP_DRAFT',
      rootEntity: { viewName: 'ZI_ZGATEPASSHeader', tableName: 'zzgatepash', draftTableName: 'zzgatepas_d' },
      childEntities: []
    });
    const baseBdef = bdefArtifacts.find((a) => a.objectName === 'ZI_ZGATEPASSHeader')?.content || '';
    const paramEntity = bdefArtifacts.find((a) => /^ZA_.*Param$/.test(a.objectName));
    assert.ok(baseBdef.includes('parameter ZA_'), 'Action with parameters must emit parameter ZA_*Param in BDEF');
    assert.ok(paramEntity?.content.includes('define abstract entity ZA_'), 'Must emit abstract CDS entity for action parameters');

    const implArtifacts = generateBehaviorImplementationClass(proj, {
      selectedProfile: 'MANAGED_RAP_DRAFT',
      rootEntity: { viewName: 'ZI_ZGATEPASSHeader', tableName: 'zzgatepash', draftTableName: 'zzgatepas_d' },
      childEntities: []
    });
    const impl = Array.isArray(implArtifacts) ? implArtifacts[0] : implArtifacts;
    assert.ok(impl.content.includes('-%param-'), 'Action implementation must validate %param fields');
  });

  it('Phase 3 & 4: Export mockserver parity, realistic mock data, screenshot validation gate, and S21 PROG/DDLS search', async () => {
    const proj = createZgatepassProject();
    proj.dataModelSpec.entities[0].fields.push({ name: 'DiffPct', label: 'Diff %', type: 'abap.char', length: 10 });
    const mockMap = buildProjectMockDataMap(proj, 2, 1);
    const diffVal = mockMap.ZGATEPASSHeader[0].DiffPct;
    assert.ok(!String(diffVal).startsWith('Diff % '), `Expected realistic DiffPct, got ${diffVal}`);

    const fioriArtifacts = generateFioriProjectScaffolding(proj, {
      selectedProfile: 'MANAGED_RAP_DRAFT',
      rootEntity: { viewName: 'ZI_ZGATEPASSHeader', serviceBinding: 'ZUI_ZGATEPASS_O4' }
    });
    const mockServerArt = fioriArtifacts.find((a) => a.filePath === 'mockserver.js');
    const specDocArt = fioriArtifacts.find((a) => a.filePath === 'docs/FUNCTIONAL_TECHNICAL_SPEC.md');
    assert.ok(mockServerArt?.content.includes('RULE_SPECS'), 'Export mockserver.js must embed RULE_SPECS');
    assert.ok(mockServerArt?.content.includes('ACTION_RULES'), 'Export mockserver.js must embed ACTION_RULES');
    assert.ok(specDocArt?.content.includes('Functional & Technical Specification'), 'Export must include docs/FUNCTIONAL_TECHNICAL_SPEC.md');

    const rejected = validateScreenshotMatch({ screenType: 'OTHER', hasSapTitleBar: false, hasOkCodeField: false, hasStatusBar: false }, proj);
    assert.equal(rejected.verdict, 'REJECTED');
    const mismatched = validateScreenshotMatch({ screenType: 'SAP_GUI', transactionCode: 'VA01', hasSapTitleBar: true, imageQuality: 'GOOD' }, proj);
    assert.equal(mismatched.verdict, 'REJECTED');
    const accepted = validateScreenshotMatch({ screenType: 'SAP_GUI', transactionCode: 'ZGATEPASS', hasSapTitleBar: true, imageQuality: 'GOOD' }, proj);
    assert.equal(accepted.verdict, 'ACCEPTED');

    const mockBtp = {
      async executeRequest({ path }) {
        if (path.includes('objectType=TRAN')) {
          return { success: true, httpStatus: 200, data: '<adtcore:objectReference adtcore:name="ZQM_MTC" adtcore:type="TRAN/T" adtcore:packageName="ZPKG_SARVESHP"/>' };
        }
        if (path.includes('objectType=PROG') && path.includes('packageName=ZPKG_SARVESHP')) {
          return { success: true, httpStatus: 200, data: '<adtcore:objectReference adtcore:name="ZQM_MTC_MAIN" adtcore:type="PROG/P" adtcore:packageName="ZPKG_SARVESHP"/>' };
        }
        if (path.includes('objectType=DDLS')) {
          return { success: true, httpStatus: 200, data: '<adtcore:objectReference adtcore:name="I_INSPECTIONLOT" adtcore:type="DDLS/DF" adtcore:description="Inspection Lot"/>' };
        }
        return { success: false, httpStatus: 404, data: '' };
      }
    };
    const adapter = new SapTransactionDiscoveryAdapter({ btpAdapter: mockBtp });
    const tranRes = await adapter.searchAdtTransaction('ZQM_MTC');
    assert.equal(tranRes.found, true);
    assert.equal(tranRes.program, 'ZQM_MTC_MAIN');
    const cdsList = await adapter.searchCdsViews('Inspection');
    assert.equal(cdsList[0]?.name, 'I_INSPECTIONLOT');
  });
});
