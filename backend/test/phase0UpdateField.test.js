import test from 'node:test';
import assert from 'node:assert/strict';
import { DataModelService } from '../src/generation/datamodel/dataModelService.js';

function createMockProjectStore(initialProject) {
  let state = structuredClone(initialProject);
  return {
    async getProject() {
      return structuredClone(state);
    },
    async updateProject(_id, patch) {
      state = { ...state, ...patch };
      return structuredClone(state);
    },
    getState() {
      return state;
    }
  };
}

test('updateField does not crash when editing label or reserved field names (#31)', async () => {
  const store = createMockProjectStore({
    projectId: 'PRJ_P0_TEST',
    createdBy: 'test-user',
    requirementsSpec: {
      specVersion: 1,
      approval: { approved: true, specVersion: 1, approvedAt: '2026-12-22T00:00:00Z' },
      items: [{ id: 'REQ-1', status: 'CONFIRMED', statement: 'Create and edit adjustment header.' }]
    },
    dataModelSpec: {
      specVersion: 1,
      entities: [
        {
          entityId: 'ENT_1',
          name: 'Header',
          fields: [
            { fieldId: 'FLD_1', name: 'DocumentNo', label: 'Doc No', type: 'abap.char', length: 10, isKey: true },
            { fieldId: 'FLD_2', name: 'PostDate', label: 'Posting Date', type: 'abap.dats' }
          ]
        }
      ]
    }
  });

  const service = new DataModelService({ projectStore: store });

  // Edit without changing name (previously threw ReferenceError: name is not defined)
  const edited = await service.updateField('PRJ_P0_TEST', 'ENT_1', 'FLD_1', { label: 'Adjustment No' }, { id: 'test-user' });
  assert.equal(edited.label, 'Adjustment No');
  assert.equal(edited.name, 'DocumentNo');
  assert.equal(edited.fieldId, 'FLD_1');

  // Rename to reserved word 'date' -> maps safely to 'RecordDate' (not 'FlightDate')
  const renamed = await service.updateField('PRJ_P0_TEST', 'ENT_1', 'FLD_2', { name: 'date' }, { id: 'test-user' });
  assert.equal(renamed.name, 'RecordDate');
});
