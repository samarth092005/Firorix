/**
 * Fiorify — GEN-05: Service Binding Proposal Generator (Sprint 13.3 / REM-GEN-02)
 *
 * Generates the Service Binding planning configuration (.srvb.json).
 *
 * ARCHITECTURAL CLARIFICATION:
 * This is a deployment planning artifact, NOT a TADIR binary object.
 * In SAP ABAP RAP, Service Bindings (R3TR SRVB) are binary repository objects
 * created and activated natively inside Eclipse ADT or published via Gateway.
 * This JSON manifest provides the authoritative blueprint and manual activation guide.
 */

import { createAbapArtifact, ABAP_ARTIFACT_TYPES } from './abapArtifactContract.js';
import { formatCdsViewName, formatChildCdsViewName } from './cdsViewEntityGenerator.js';

export function generateServiceBindingProposal(project, architecture) {
  const entities = project.dataModelSpec?.entities || [];
  const rootEntity = entities.find((e) => e.entityType === 'ROOT' || e.isRoot) || entities[0];
  if (!rootEntity) return [];

  const prefix = (rootEntity.name || 'CUSTOM').replace(/[^a-zA-Z0-9_]/g, '');
  const bpResolved = architecture?.blueprint?.naming?.resolved || project.blueprintSpec?.naming?.resolved || null;
  const bpEntitySets = architecture?.blueprint?.entities || project.blueprintSpec?.entities || [];
  const entitySetFor = (ent) => {
    const clean = String(ent.name || '').replace(/[^A-Za-z0-9]/g, '');
    const hit = bpEntitySets.find((be) => String(be.name || '').toLowerCase() === clean.toLowerCase());
    return hit?.entitySet || ent.name;
  };
  const serviceDefinitionName = String(
    bpResolved?.app?.serviceDefinition || formatCdsViewName('ZUI_', prefix)
  ).toUpperCase();
  const bindingName = String(
    bpResolved?.app?.serviceBinding || `${serviceDefinitionName}_O4`
  ).toUpperCase();
  const sapNamespace = project.targetPackage || 'ZCUSTOM_CORE';
  const targetRelease = project.targetRelease || 'SAP S/4HANA 2023 On-Premise';
  const expectedUrl = `/sap/opu/odata4/sap/${bindingName.toLowerCase()}/srvd/sap/${serviceDefinitionName.toLowerCase()}/0001/`;

  const proposal = {
    schemaVersion: '1.1.0',
    nature: 'Fiorify_PLANNING_ARTIFACT_ONLY',
    classification: 'DEPLOYMENT_BLUEPRINT',
    warning: 'IMPORTANT ARCHITECTURAL NOTICE: This .srvb.json file is a planning and deployment proposal. It is NOT a TADIR-activatable binary object (R3TR SRVB). Service Binding registration and OData V4 service group publication must be performed via Eclipse ADT or transaction /IWFND/V4_ADMIN.',
    bindingName,
    bindingType: 'ODATA_V4_UI',
    serviceDefinition: serviceDefinitionName,
    package: sapNamespace,
    targetRelease,
    expectedServiceUrlPattern: expectedUrl,
    bindingSpecification: {
      bindingName,
      bindingType: 'ODATA_V4_UI',
      bindingCategory: 'WEB_API',
      serviceDefinitionName,
      serviceName: serviceDefinitionName,
      version: '0001',
      package: sapNamespace,
      targetRelease,
      expectedServiceUrlPattern: expectedUrl
    },
    entitySets: [
      {
        entitySetName: entitySetFor(rootEntity),
        cdsView: bpResolved?.entity?.[rootEntity.name]?.projectionCds || formatCdsViewName('ZC_', prefix)
      },
      ...entities
        .filter((e) => e.entityId !== rootEntity.entityId && e.entityType !== 'REFERENCE')
        .map((c) => ({
          entitySetName: entitySetFor(c),
          cdsView: bpResolved?.entity?.[c.name]?.projectionCds || formatChildCdsViewName('ZC_', prefix, c.name)
        }))
    ],
    odataV2Fallback: {
      bindingName: `${serviceDefinitionName}_O2`.toUpperCase(),
      bindingType: 'ODATA_V2_UI',
      serviceDefinitionName,
      expectedServiceUrlPattern: `/sap/opu/odata/sap/${serviceDefinitionName.toLowerCase()}_o2/`,
      note: 'Use OData V2 UI binding only when targeting S/4HANA releases prior to 2021 or legacy SAPUI5 libraries.'
    },
    manualActivationGuide: {
      adtMethod: [
        `1. Open Eclipse with ABAP Development Tools (ADT) connected to SAP system (e.g. S21).`,
        `2. Right-click on Target Package "${sapNamespace}" -> New -> ABAP Repository Object -> Business Services -> Service Binding.`,
        `3. Enter Name: "${bindingName}" and Description: "${rootEntity.businessName || rootEntity.name} OData V4 UI Service".`,
        `4. Set Binding Type: "OData V4 - UI" and Referenced Service Definition: "${serviceDefinitionName}".`,
        `5. Click Finish, then activate the Service Binding (Ctrl+F3).`,
        `6. In the Service Binding editor, click the "Publish" button to register the local OData V4 service endpoint.`
      ],
      sapGatewayMethod: [
        `1. Log into SAP GUI on target system (e.g. S21, Client 200).`,
        `2. Execute transaction /IWFND/V4_ADMIN (SAP Gateway Service Administration for OData V4).`,
        `3. Verify that service group "${serviceDefinitionName}" or "${bindingName}" is listed.`,
        `4. If unlisted, click "Add Service", select System Alias "LOCAL", and add the technical service.`,
        `5. Click "Call Browser" to verify HTTP 200 / $metadata response.`
      ]
    },
    activationStatus: 'NOT_ACTIVATED_LOCAL_PLANNING_ONLY'
  };

  return [
    createAbapArtifact({
      projectId: project.projectId,
      artifactType: ABAP_ARTIFACT_TYPES.RAP_SERVICE_BINDING_PROPOSAL,
      objectName: bindingName,
      filePath: `src/srvb/${bindingName.toLowerCase()}.srvb.json`,
      content: JSON.stringify(proposal, null, 2),
      language: 'JSON',
      sourceEntityIds: entities.map((e) => e.entityId),
      dependencies: [serviceDefinitionName],
      limitations: [
        'Planning blueprint only; R3TR SRVB binary object must be activated in Eclipse ADT on S21.'
      ],
      isPlanningArtifact: true,
      tadirObjectType: null,
      requiresManualAdtActivation: true
    })
  ];
}
