/**
 * Fiorify — GEN-05: RAP Service Definition Generator
 *
 * Synthesizes the ABAP RAP Service Definition (SRVD) exposing only projection views (ZC_*).
 */

import { createAbapArtifact, ABAP_ARTIFACT_TYPES } from './abapArtifactContract.js';
import { resolveBlueprintEntityNames } from './cdsViewEntityGenerator.js';

export function generateServiceDefinition(project, architecture) {
  const artifacts = [];
  const entities = project.dataModelSpec?.entities || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  if (!rootEntity) return artifacts;

  const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const bp = architecture?.blueprint || project.blueprintSpec || null;
  const rootResolved = resolveBlueprintEntityNames(rootEntity, true, prefix, bp);
  const serviceName = rootResolved.serviceDefinition;

  let srvd = `@EndUserText.label: '${rootEntity.businessName || rootEntity.name} Service Definition'\n`;
  srvd += `define service ${serviceName} {\n`;
  srvd += `  expose ${rootResolved.projectionName} as ${rootResolved.entitySet};\n`;

  const childEntities = entities.filter((e) => e.entityId !== rootEntity.entityId && e.entityType !== 'REFERENCE');
  const childProjNames = [];
  for (const child of childEntities) {
    const childResolved = resolveBlueprintEntityNames(child, false, prefix, bp);
    childProjNames.push(childResolved.projectionName);
    srvd += `  expose ${childResolved.projectionName} as ${childResolved.entitySet};\n`;
  }

  srvd += `}\n`;

  artifacts.push(createAbapArtifact({
    projectId: project.projectId,
    artifactType: ABAP_ARTIFACT_TYPES.RAP_SERVICE_DEFINITION,
    objectName: serviceName,
    filePath: `src/srvd/${serviceName.toLowerCase()}.srvd.srvdsrv`,
    content: srvd,
    sourceEntityIds: entities.map((e) => e.entityId),
    dependencies: [rootResolved.projectionName, ...childProjNames]
  }));

  return artifacts;
}
