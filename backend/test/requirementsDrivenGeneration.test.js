import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { parseGenericRules, resolveRequirementRules } from '../src/generation/requirements/ruleSpecEngine.js';
import { EvidenceIntelligenceService } from '../src/generation/evidence/evidenceIntelligenceService.js';
import { generatePersistenceTables } from '../src/generation/abap/persistenceTableGenerator.js';
import { generateBehaviorImplementationClass } from '../src/generation/abap/behaviorClassGenerator.js';
import { buildProjectMockDataMap } from '../src/generation/preview/domainMockDataBuilder.js';

describe('Requirements-driven generation (Changes 1-7)', () => {
  const flightFields = [
    { name: 'Airline', label: 'Airline', type: 'abap.char', length: 3, isKey: true, isMandatory: true },
    { name: 'FlightNumber', label: 'Flight Number', type: 'abap.char', length: 4, isKey: true, isMandatory: true },
    { name: 'FlightDate', label: 'Flight Date', type: 'abap.dats', isKey: true, isMandatory: true },
    { name: 'MaxCapacity', label: 'Max Capacity', type: 'abap.int4' },
    { name: 'OccupiedSeats', label: 'Occupied Seats', type: 'abap.int4' },
    { name: 'FreeSeats', label: 'Free Seats', type: 'abap.int4' },
    { name: 'OccupancyPct', label: 'Occupancy %', type: 'abap.dec', precision: 5, scale: 2 },
    { name: 'Airfare', label: 'Airfare', type: 'abap.curr', precision: 15, scale: 2 },
    { name: 'CurrencyCode', label: 'Currency', type: 'abap.cuky', length: 5 }
  ];

  it('1. parseGenericRules parses SUBTRACT, PERCENT_RATIO, and CROSS_FIELD_COMPARE', () => {
    const r1 = parseGenericRules({ requirementId: 'REQ-1', title: 'Free Seats = Max Capacity - Occupied' }, flightFields);
    assert.equal(r1.length, 1);
    assert.equal(r1[0].ruleType, 'CALCULATION');
    assert.equal(r1[0].formula, 'SUBTRACT');
    assert.equal(r1[0].leftField, 'MaxCapacity');
    assert.equal(r1[0].rightField, 'OccupiedSeats');
    assert.equal(r1[0].targetField, 'FreeSeats');

    const r2 = parseGenericRules({ requirementId: 'REQ-2', title: 'Occupancy % = Occupied / Max Capacity * 100' }, flightFields);
    assert.equal(r2.length, 1);
    assert.equal(r2[0].ruleType, 'CALCULATION');
    assert.equal(r2[0].formula, 'PERCENT_RATIO');
    assert.equal(r2[0].leftField, 'OccupiedSeats');
    assert.equal(r2[0].rightField, 'MaxCapacity');
    assert.equal(r2[0].targetField, 'OccupancyPct');

    const r3 = parseGenericRules({ requirementId: 'REQ-3', title: 'Occupied must not exceed Max Capacity' }, flightFields);
    assert.equal(r3.length, 1);
    assert.equal(r3[0].ruleType, 'CROSS_FIELD_COMPARE');
    assert.equal(r3[0].leftField, 'OccupiedSeats');
    assert.equal(r3[0].operator, '<=');
    assert.equal(r3[0].rightField, 'MaxCapacity');

    const resolved = resolveRequirementRules({ requirementId: 'REQ-1', title: 'Free Seats = Max Capacity - Occupied', category: 'DETERMINATION' }, flightFields);
    assert.equal(resolved[0].formula, 'SUBTRACT');
    assert.equal(resolved[0].targetField, 'FreeSeats');
  });

  it('2. Evidence rebuild replaces ARCHETYPE_STARTER dataModelSpec from screenshot findings', async () => {
    let savedProject = {
      projectId: 'PRJ-EVID-1',
      sourceTransactionCode: 'Z_MODULE_POOL_RADIO',
      dataModelSpec: {
        specVersion: 1,
        seedSource: 'ARCHETYPE_STARTER',
        rootEntity: 'Z_I_CustomHeader',
        entities: [
          {
            entityId: 'ENT-OLD',
            name: 'Z_I_CustomHeader',
            entityType: 'ROOT',
            fields: [
              { name: 'DocumentNumber', label: 'Document Number', type: 'abap.char', isKey: true },
              { name: 'Requester', label: 'Requester', type: 'abap.char' }
            ]
          }
        ]
      },
      requirementsSpec: {
        items: [],
        uiPreferences: {
          floorplan: 'LIST_REPORT_OBJECT_PAGE',
          visibleColumns: ['DocumentNumber', 'Requester'],
          columnsSeedSource: 'ARCHETYPE_STARTER'
        }
      },
      evidenceRegister: {
        items: [
          {
            evidenceId: 'EV-1',
            fileName: 'flight_screen.png',
            processingStatus: 'COMPLETED',
            extraction: {
              findings: [
                { findingId: 'F1', type: 'SCREEN_FIELD', value: { label: 'Airline' } },
                { findingId: 'F2', type: 'SCREEN_FIELD', value: { label: 'Flight Number' } },
                { findingId: 'F3', type: 'SCREEN_FIELD', value: { label: 'Flight Date' } },
                { findingId: 'F4', type: 'SCREEN_FIELD', value: { label: 'Airfare' } }
              ]
            }
          }
        ]
      }
    };

    const mockEvidenceRepo = {
      projectStore: {
        async updateProject(_id, patch) {
          savedProject = { ...savedProject, ...patch };
          return savedProject;
        }
      },
      async _getProject() {
        return savedProject;
      },
      _register(proj) {
        return proj.evidenceRegister || { items: [] };
      },
      async listEvidence() {
        return { items: savedProject.evidenceRegister.items };
      }
    };

    const svc = new EvidenceIntelligenceService({ evidenceService: mockEvidenceRepo });
    svc.processEvidence = async () => ({
      processingStatus: 'COMPLETED',
      extraction: savedProject.evidenceRegister.items[0].extraction
    });
    await svc.processAll('PRJ-EVID-1', { id: 'USR-1', name: 'Test User' });

    const fieldNames = (savedProject.dataModelSpec?.entities?.[0]?.fields || []).map((f) => f.name);
    assert.ok(!fieldNames.includes('DocumentNumber'), 'DocumentNumber should be removed');
    assert.ok(!fieldNames.includes('Requester'), 'Requester should be removed');
    assert.equal(savedProject.dataModelSpec.seedSource, undefined, 'seedSource should be removed');
    assert.equal(savedProject.requirementsSpec.uiPreferences.columnsSeedSource, undefined, 'columnsSeedSource should be removed');
    assert.ok(fieldNames.some((n) => /airline/i.test(n)), 'Airline field should be present');
    assert.ok(fieldNames.some((n) => /flight/i.test(n)), 'Flight field should be present');
    assert.ok(fieldNames.some((n) => /airfare/i.test(n)), 'Airfare field should be present');
  });

  it('3. Table DDL places all key lines before non-key lines', () => {
    const project = {
      projectId: 'PRJ-TBL-1',
      sourceTransactionCode: 'ZFLIGHT',
      dataModelSpec: {
        entities: [
          {
            entityId: 'ENT-FLIGHT',
            name: 'Z_I_Flight',
            entityType: 'ROOT',
            isRoot: true,
            tableName: 'ZFLIGHT_HDR',
            fields: [
              { name: 'MaxCapacity', type: 'abap.int4', isKey: false },
              { name: 'FlightUUID', type: 'sysuuid_x16', length: 16, isKey: true },
              { name: 'Airline', type: 'abap.char', length: 3, isKey: true },
              { name: 'Airfare', type: 'abap.curr', precision: 15, scale: 2, isKey: false }
            ]
          }
        ]
      }
    };
    const artifacts = generatePersistenceTables(project, { rapProfile: 'MANAGED_WITH_DRAFT', isDraftEnabled: true });
    const ddlArtifact = artifacts.find((a) => a.filePath.endsWith('.tabl.sql'));
    assert.ok(ddlArtifact, 'Table DDL artifact should be generated');
    const body = ddlArtifact.content.split('{')[1]?.split('}')[0] || '';
    const lines = body.split('\n').filter((l) => l.includes(':') && !l.trim().startsWith('@'));
    let seenNonKey = false;
    for (const line of lines) {
      const isKeyLine = /^\s*key\s+/i.test(line);
      if (!isKeyLine) seenNonKey = true;
      if (isKeyLine && seenNonKey) {
        assert.fail(`Key line appeared after non-key line: ${line}`);
      }
    }
    assert.ok(!ddlArtifact.content.includes('flight_uuid'), 'Technical UUID key should not be added when business key exists');
  });

  it('4. Behavior class generates MaxCapacity - OccupiedSeats and no ApprovalStatus = DRAFT', () => {
    const project = {
      projectId: 'PRJ-BDEF-1',
      sourceTransactionCode: 'ZFLIGHT',
      dataModelSpec: {
        entities: [
          {
            entityId: 'ENT-FLIGHT',
            name: 'Z_I_Flight',
            entityType: 'ROOT',
            isRoot: true,
            tableName: 'ZFLIGHT_HDR',
            fields: flightFields
          }
        ],
        relationships: []
      },
      requirementsSpec: {
        items: [
          {
            requirementId: 'REQ-CALC-1',
            title: 'Free Seats = Max Capacity - Occupied',
            category: 'DETERMINATION',
            status: 'CONFIRMED'
          },
          {
            requirementId: 'REQ-VAL-1',
            title: 'Occupied must not exceed Max Capacity',
            category: 'VALIDATION',
            status: 'CONFIRMED'
          }
        ]
      }
    };
    const clsResult = generateBehaviorImplementationClass(project, { rapProfile: 'MANAGED_WITH_DRAFT', isDraftEnabled: true });
    const clsArtifact = Array.isArray(clsResult) ? clsResult[0] : clsResult;
    assert.ok(clsArtifact.content.includes('<ls_ent>-MaxCapacity - <ls_ent>-OccupiedSeats'), 'Should compute FreeSeats = MaxCapacity - OccupiedSeats');
    assert.ok(!clsArtifact.content.includes("ApprovalStatus = 'DRAFT'"), 'Should not emit template ApprovalStatus = DRAFT');
  });

  it('5. Mock data generates 4 child rows per root with matching parent keys', () => {
    const project = {
      projectId: 'PRJ-MOCK-1',
      sourceTcode: 'ZFLIGHT',
      dataModelSpec: {
        entities: [
          {
            entityId: 'ENT-FLIGHT',
            name: 'Z_I_Flight',
            entityType: 'ROOT',
            isRoot: true,
            fields: flightFields
          },
          {
            entityId: 'ENT-BOOKING',
            name: 'Z_I_Booking',
            entityType: 'CHILD',
            fields: [
              { name: 'Airline', type: 'abap.char', length: 3, isKey: true },
              { name: 'FlightNumber', type: 'abap.char', length: 4, isKey: true },
              { name: 'FlightDate', type: 'abap.dats', isKey: true },
              { name: 'BookingId', type: 'abap.char', length: 10, isKey: true },
              { name: 'PassengerName', label: 'Passenger Name', type: 'abap.char', length: 40 }
            ]
          }
        ],
        relationships: [
          {
            relationshipId: 'REL-1',
            name: '_Booking',
            sourceEntityId: 'ENT-FLIGHT',
            targetEntityId: 'ENT-BOOKING',
            relationshipType: 'COMPOSITION',
            mapping: [{ sourceField: 'Airline', targetField: 'Airline' }]
          }
        ]
      },
      requirementsSpec: {
        items: [
          {
            requirementId: 'REQ-1',
            title: 'Free Seats = Max Capacity - Occupied',
            category: 'DETERMINATION',
            status: 'CONFIRMED'
          }
        ]
      }
    };

    const mockMap = buildProjectMockDataMap(project, 5);
    const roots = mockMap.Z_I_Flight;
    const children = mockMap.Z_I_Booking;
    assert.equal(roots.length, 5);
    assert.equal(children.length, 20, 'Each of 5 roots should have 4 child rows');

    for (const r of roots) {
      assert.equal(r.FreeSeats, r.MaxCapacity - r.OccupiedSeats, 'Calculated FreeSeats should match MaxCapacity - OccupiedSeats');
      const matching = children.filter(
        (c) => c.Airline === r.Airline && c.FlightNumber === r.FlightNumber && c.FlightDate === r.FlightDate
      );
      assert.equal(matching.length, 4, 'Each root should have 4 matching child rows');
    }
  });
});
