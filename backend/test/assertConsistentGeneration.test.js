import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { assertConsistentGeneration } from '../src/generation/runtime/applicationReleaseService.js';

const sha256 = (s) => crypto.createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');

function makeProject({ schemaContent = 'entity A { key ID: UUID; }', schemaDomVer = 2, svcSchemaHash, svcDomVer = 2 } = {}) {
  const hash = sha256(schemaContent);
  return {
    fioriConfig: { sourceSpec: { version: 1, contentHash: 'spec-hash-1' } },
    artifactRegistry: {
      artifacts: {
        pkg: {
          filePath: 'package.json',
          content: JSON.stringify({ fiorix: { sourceSpec: { version: 1, contentHash: 'spec-hash-1' } } })
        },
        schema: {
          filePath: 'db/schema.cds',
          content: schemaContent,
          checksum: hash,
          upstreamHashes: { domainModelSpecVersion: schemaDomVer }
        },
        service: {
          filePath: 'srv/service.cds',
          content: 'service AService { entity A as projection on db.A; }',
          upstreamHashes: {
            cdsSchemaHash: svcSchemaHash ?? hash,
            domainModelSpecVersion: svcDomVer
          }
        }
      }
    }
  };
}

describe('assertConsistentGeneration', () => {
  it('passes when db/schema.cds, srv/service.cds, and UI spec are in sync', () => {
    const project = makeProject();
    const res = assertConsistentGeneration(project);
    assert.equal(res.capSpec.version, 1);
  });

  it('throws INCONSISTENT_GENERATION when srv/service.cds has a stale cdsSchemaHash', () => {
    const project = makeProject({ svcSchemaHash: 'old-schema-hash', svcDomVer: 2 });
    assert.throws(
      () => assertConsistentGeneration(project),
      (err) => err.code === 'INCONSISTENT_GENERATION' && /srv\/service\.cds.*out of sync with db\/schema\.cds/.test(err.message)
    );
  });

  it('throws INCONSISTENT_GENERATION when srv/service.cds has a stale domainModelSpecVersion', () => {
    const project = makeProject({ schemaDomVer: 2, svcDomVer: 1 });
    assert.throws(
      () => assertConsistentGeneration(project),
      (err) => err.code === 'INCONSISTENT_GENERATION' && /domain model v1.*v2/.test(err.message)
    );
  });
});
