/**
 * AppBlueprint v2 — Orchestrator Fiori Elements V4 Compiler.
 * Combines:
 *   - deriveMetadataXml(bp)   -> contract/metadata.xml (+ byte-identical app copy)
 *   - emitManifestJson(bp)    -> 4 floorplans + FCL + views + tableSettings
 *   - emitAnnotationXml(bp)   -> single-owner UI.*, full OData V4 action namespace, F4, Chart
 *   - emitMockFiles(bp)       -> domain-neutral mock JSON (INR default) + FE contributor
 *   - emitScaffoldFiles(bp)   -> package.json, ui5*.yaml, flpSandbox, index, VERIFY_ON_S21, TODO
 *   - validateEmittedPackage  -> 0 unresolved paths check
 */
import { createHash } from 'node:crypto';
import { emitManifestJson } from './emitters/manifestEmitter.js';
import { emitAnnotationXml } from './emitters/annotationEmitter.js';
import { emitMockFiles } from './emitters/mockEmitter.js';
import { emitScaffoldFiles } from './emitters/scaffoldEmitter.js';
import { validateEmittedPackage } from './blueprintValidator.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export function deriveMetadataXml(bp) {
  const ns = bp.exportContract.service.metadataNamespace;
  const T = (set) => `${ns}.${set}Type`;
  const hasDraft = Boolean(bp.ux?.draft?.enabled);
  const rootEnt = bp.entities.find((e) => e.role === 'root') || bp.entities[0];
  const entByName = new Map(bp.entities.map((e) => [e.name, e]));

  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">',
    '<edmx:Reference Uri="https://sap.github.io/odata-vocabularies/vocabularies/Common.xml"><edmx:Include Namespace="com.sap.vocabularies.Common.v1" Alias="Common"/></edmx:Reference>',
    '<edmx:Reference Uri="https://oasis-tcs.github.io/odata-vocabularies/vocabularies/Org.OData.Core.V1.xml"><edmx:Include Namespace="Org.OData.Core.V1" Alias="Core"/></edmx:Reference>',
    '<edmx:Reference Uri="https://oasis-tcs.github.io/odata-vocabularies/vocabularies/Org.OData.Capabilities.V1.xml"><edmx:Include Namespace="Org.OData.Capabilities.V1" Alias="Capabilities"/></edmx:Reference>',
    '<edmx:Reference Uri="https://oasis-tcs.github.io/odata-vocabularies/vocabularies/Org.OData.Measures.V1.xml"><edmx:Include Namespace="Org.OData.Measures.V1" Alias="Measures"/></edmx:Reference>',
    '<edmx:DataServices>',
    `<Schema Namespace="${ns}" Alias="SELF" xmlns="http://docs.oasis-open.org/odata/ns/edm">`,
  ];

  const propXml = (f, nullable = true) => {
    const attrs = [
      `Name="${f.name}"`,
      `Type="${f.edmType}"`,
      f.maxLength ? `MaxLength="${f.maxLength}"` : '',
      f.precision ? `Precision="${f.precision}" Scale="${f.scale}"` : f.edmType === 'Edm.DateTimeOffset' ? 'Precision="7"' : '',
      nullable ? '' : 'Nullable="false"',
    ].filter(Boolean);
    return `<Property ${attrs.join(' ')}/>`;
  };

  for (const e of bp.entities) {
    const key = e.fields.find((f) => f.key);
    lines.push(`<EntityType Name="${e.entitySet}Type">`);
    lines.push(
      hasDraft
        ? `<Key><PropertyRef Name="${key.name}"/><PropertyRef Name="IsActiveEntity"/></Key>`
        : `<Key><PropertyRef Name="${key.name}"/></Key>`
    );
    for (const f of e.fields) lines.push(propXml(f, !f.key));
    if (hasDraft) {
      lines.push(
        '<Property Name="IsActiveEntity" Type="Edm.Boolean" Nullable="false"/>',
        '<Property Name="HasDraftEntity" Type="Edm.Boolean" Nullable="false"/>',
        '<Property Name="HasActiveEntity" Type="Edm.Boolean" Nullable="false"/>'
      );
      if (e === rootEnt) {
        lines.push(`<Property Name="__EntityControl" Type="${ns}.EntityControl"/>`);
        if (bp.actions?.length) {
          lines.push(`<Property Name="__OperationControl" Type="${ns}.${rootEnt.entitySet}OperationControl"/>`);
        }
      }
      if (e.fields.some((f) => f.readonlyWhen)) {
        lines.push(`<Property Name="__FieldControl" Type="${ns}.${e.entitySet}FieldControl"/>`);
      }
    }
    if (e.parent) {
      const parentEnt = entByName.get(e.parent.entity);
      const partner = parentEnt.compositions.find((c) => c.entity === e.name)?.navigation || `_${e.name}`;
      lines.push(
        `<NavigationProperty Name="${e.parent.navigation}" Type="${T(parentEnt.entitySet)}" Partner="${partner}"><ReferentialConstraint Property="${e.parent.foreignKey}" ReferencedProperty="${parentEnt.fields.find((f) => f.key).name}"/></NavigationProperty>`
      );
    }
    for (const c of e.compositions || []) {
      const childEnt = entByName.get(c.entity);
      lines.push(
        `<NavigationProperty Name="${c.navigation}" Type="Collection(${T(childEnt.entitySet)})" Partner="${childEnt.parent.navigation}"><OnDelete Action="Cascade"/></NavigationProperty>`
      );
    }
    if (hasDraft) {
      lines.push(`<NavigationProperty Name="SiblingEntity" Type="${T(e.entitySet)}"/>`);
    }
    lines.push('</EntityType>');
    if (hasDraft && e.fields.some((f) => f.readonlyWhen)) {
      lines.push(`<ComplexType Name="${e.entitySet}FieldControl">${e.fields.filter((f) => f.readonlyWhen).map((f) => `<Property Name="${f.name}" Type="Edm.Byte"/>`).join('')}</ComplexType>`);
    }
  }

  for (const vh of bp.valueHelps || []) {
    lines.push(`<EntityType Name="${vh.entitySet}Type"><Key><PropertyRef Name="${vh.keyField}"/></Key>${vh.fields.map((f) => propXml(f, f.name !== vh.keyField)).join('')}</EntityType>`);
  }

  if (hasDraft) {
    lines.push('<ComplexType Name="EntityControl"><Property Name="Updatable" Type="Edm.Boolean"/><Property Name="Deletable" Type="Edm.Boolean"/></ComplexType>');
    if (bp.actions?.length) {
      lines.push(`<ComplexType Name="${rootEnt.entitySet}OperationControl">${bp.actions.map((a) => `<Property Name="${a.name}" Type="Edm.Boolean"/>`).join('')}</ComplexType>`);
    }
  }

  const bound = (n, set, params = '', ret = true) =>
    `<Action Name="${n}" IsBound="true" EntitySetPath="_it"><Parameter Name="_it" Type="${T(set)}" Nullable="false"/>${params}${ret ? `<ReturnType Type="${T(set)}" Nullable="false"/>` : ''}</Action>`;

  for (const a of bp.actions || []) {
    const ent = entByName.get(a.entity) || rootEnt;
    const pXml = (a.parameters || [])
      .map((p) => `<Parameter Name="${p.name}" Type="${p.edmType}"${p.maxLength ? ` MaxLength="${p.maxLength}"` : ''} Nullable="${!p.mandatory}"/>`)
      .join('');
    lines.push(bound(a.name, ent.entitySet, pXml));
  }
  if (hasDraft) {
    lines.push(
      bound('Edit', rootEnt.entitySet, '<Parameter Name="PreserveChanges" Type="Edm.Boolean"/>'),
      bound('Activate', rootEnt.entitySet),
      bound('Prepare', rootEnt.entitySet, '<Parameter Name="SideEffectsQualifier" Type="Edm.String"/>'),
      bound('Resume', rootEnt.entitySet),
      bound('Discard', rootEnt.entitySet, '', false).replace(' EntitySetPath="_it"', '')
    );
  }

  lines.push('<EntityContainer Name="Container">');
  for (const e of bp.entities) {
    lines.push(`<EntitySet Name="${e.entitySet}" EntityType="${T(e.entitySet)}">`);
    if (hasDraft) lines.push(`<NavigationPropertyBinding Path="SiblingEntity" Target="${e.entitySet}"/>`);
    if (e.parent) lines.push(`<NavigationPropertyBinding Path="${e.parent.navigation}" Target="${entByName.get(e.parent.entity).entitySet}"/>`);
    for (const c of e.compositions || []) lines.push(`<NavigationPropertyBinding Path="${c.navigation}" Target="${entByName.get(c.entity).entitySet}"/>`);
    lines.push('</EntitySet>');
  }
  for (const vh of bp.valueHelps || []) {
    lines.push(`<EntitySet Name="${vh.entitySet}" EntityType="${T(vh.entitySet)}"/>`);
  }
  lines.push('</EntityContainer>');

  // Backend-owned annotations
  for (const e of bp.entities) {
    for (const f of e.fields) {
      const anns = [`<Annotation Term="Common.Label" String="${esc(f.label)}"/>`];
      if (f.control === 'readonly') anns.push('<Annotation Term="Core.Computed" Bool="true"/>');
      if (f.control === 'createonly') anns.push('<Annotation Term="Core.Immutable" Bool="true"/>');
      if (f.readonlyWhen) anns.push(`<Annotation Term="Common.FieldControl" Path="__FieldControl/${f.name}"/>`);
      else if (f.mandatory) anns.push('<Annotation Term="Common.FieldControl" EnumMember="Common.FieldControlType/Mandatory"/>');
      if (f.currencyField) anns.push(`<Annotation Term="Measures.ISOCurrency" Path="${f.currencyField}"/>`);
      if (f.unitField) anns.push(`<Annotation Term="Measures.Unit" Path="${f.unitField}"/>`);
      lines.push(`<Annotations Target="${T(e.entitySet)}/${f.name}">${anns.join('')}</Annotations>`);
    }
    const o = e.operations || { create: true, update: true, delete: true };
    const ctl = (p) => (e === rootEnt && hasDraft ? `Path="__EntityControl/${p}"` : `Bool="${o[p === 'Updatable' ? 'update' : 'delete']}"`);
    const draftAnn = hasDraft
      ? e === rootEnt
        ? `<Annotation Term="Common.DraftRoot"><Record Type="Common.DraftRootType">${[['ActivationAction', 'Activate'], ['EditAction', 'Edit'], ['PreparationAction', 'Prepare'], ['DiscardAction', 'Discard']].map(([p, n]) => `<PropertyValue Property="${p}" String="${ns}.${n}"/>`).join('')}</Record></Annotation>`
        : '<Annotation Term="Common.DraftNode"><Record Type="Common.DraftNodeType"/></Annotation>'
      : '';
    lines.push(
      `<Annotations Target="${ns}.Container/${e.entitySet}">${draftAnn}` +
        `<Annotation Term="Capabilities.InsertRestrictions"><Record><PropertyValue Property="Insertable" Bool="${e === rootEnt && o.create}"/></Record></Annotation>` +
        `<Annotation Term="Capabilities.UpdateRestrictions"><Record><PropertyValue Property="Updatable" ${ctl('Updatable')}/></Record></Annotation>` +
        `<Annotation Term="Capabilities.DeleteRestrictions"><Record><PropertyValue Property="Deletable" ${ctl('Deletable')}/></Record></Annotation>` +
        '</Annotations>'
    );
  }

  for (const a of bp.actions || []) {
    const ent = entByName.get(a.entity) || rootEnt;
    const sig = `${ns}.${a.name}(${T(ent.entitySet)})`;
    lines.push(
      `<Annotations Target="${sig}"><Annotation Term="Common.Label" String="${esc(a.label)}"/>` +
        (hasDraft ? `<Annotation Term="Core.OperationAvailable" Path="_it/__OperationControl/${a.name}"/>` : '') +
        '</Annotations>'
    );
    for (const p of a.parameters || []) {
      lines.push(
        `<Annotations Target="${sig}/${p.name}"><Annotation Term="Common.Label" String="${esc(p.label)}"/>` +
          (p.mandatory ? '<Annotation Term="Common.FieldControl" EnumMember="Common.FieldControlType/Mandatory"/>' : '') +
          '</Annotations>'
      );
    }
  }

  lines.push('</Schema>', '</edmx:DataServices>', '</edmx:Edmx>', '');
  return lines.join('\n');
}

export function emitFioriAppFiles(bp) {
  const metadataXml = deriveMetadataXml(bp);
  const manifestJson = emitManifestJson(bp);
  const annotationXml = emitAnnotationXml(bp);
  const mockFiles = emitMockFiles(bp);
  const scaffoldFiles = emitScaffoldFiles(bp);
  const manifestObj = JSON.parse(manifestJson);

  const files = {
    'contract/blueprint.json': JSON.stringify(bp, null, 2) + '\n',
    'contract/metadata.xml': metadataXml,
    'contract/lock.json':
      JSON.stringify(
        {
          blueprintVersion: bp.blueprintVersion,
          appId: bp.app.id,
          floorplan: bp.target.floorplan,
          defaultCurrency: bp.app.defaultCurrency,
          metadataSha256: sha256(metadataXml),
          namingResolved: bp.naming.resolved,
        },
        null,
        2
      ) + '\n',
    'app/webapp/manifest.json': manifestJson,
    'app/webapp/annotations/annotation.xml': annotationXml,
    'app/webapp/localService/mainService/metadata.xml': metadataXml,
    ...mockFiles,
    ...scaffoldFiles,
  };

  const validation = validateEmittedPackage(files);

  return {
    files,
    metadataXml,
    defaultCurrency: bp.app.defaultCurrency,
    floorplan: bp.target.floorplan,
    routeCount: manifestObj['sap.ui5'].routing.routes.length,
    validation,
  };
}
