/**
 * Fiorify — GEN-05: RAP Service Definition Generator
 *
 * Synthesizes the ABAP RAP Service Definition (SRVD) exposing only projection views (ZC_*).
 */

import { createAbapArtifact, ABAP_ARTIFACT_TYPES } from './abapArtifactContract.js';
import { formatCdsViewName, formatChildCdsViewName } from './cdsViewEntityGenerator.js';

export function generateServiceDefinition(project, architecture) {
  const artifacts = [];
  const entities = project.dataModelSpec?.entities || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  if (!rootEntity) return artifacts;

  const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const bpResolved = architecture?.blueprint?.naming?.resolved || project.blueprintSpec?.naming?.resolved || null;
  const rootProjectionName =
    bpResolved?.entity?.[rootEntity.name]?.projectionCds ||
    bpResolved?.entities?.[rootEntity.name]?.projectionCds ||
    formatCdsViewName('ZC_', prefix);
  const serviceName = String(
    bpResolved?.app?.serviceDefinition ||
    bpResolved?.service?.definition ||
    formatCdsViewName('ZUI_', prefix)
  ).toUpperCase();

  const bpEntitySets = architecture?.blueprint?.entities || project.blueprintSpec?.entities || [];
  const entitySetFor = (ent) => {
    const clean = String(ent.name || '').replace(/[^A-Za-z0-9]/g, '');
    const hit = bpEntitySets.find((be) => String(be.name || '').toLowerCase() === clean.toLowerCase());
    return hit?.entitySet || ent.name;
  };
  let srvd = `@EndUserText.label: '${rootEntity.businessName || rootEntity.name} Service Definition'\n`;
  srvd += `define service ${serviceName} {\n`;
  srvd += `  expose ${rootProjectionName} as ${entitySetFor(rootEntity)};\n`;

  const childEntities = entities.filter((e) => e.entityId !== rootEntity.entityId && e.entityType !== 'REFERENCE');
  const childProjNames = [];
  for (const child of childEntities) {
    const childProjName =
      bpResolved?.entity?.[child.name]?.projectionCds ||
      formatChildCdsViewName('ZC_', prefix, child.name);
    childProjNames.push(childProjName);
    srvd += `  expose ${childProjName} as ${entitySetFor(child)};\n`;
  }

  srvd += `}\n`;

  artifacts.push(createAbapArtifact({
    projectId: project.projectId,
    artifactType: ABAP_ARTIFACT_TYPES.RAP_SERVICE_DEFINITION,
    objectName: serviceName,
    filePath: `src/srvd/${serviceName.toLowerCase()}.srvd.srvdsrv`,
    content: srvd,
    sourceEntityIds: entities.map((e) => e.entityId),
    dependencies: [rootProjectionName, ...childProjNames]
  }));

  return artifacts;
}
