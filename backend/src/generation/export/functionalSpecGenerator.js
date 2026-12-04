/**
 * FioriX — SAP Functional Specification (FS) & UAT Matrix Generator
 *
 * Produces a deterministic, consultant-ready Markdown Functional Specification
 * from an approved or draft ApplicationSpec + project metadata.
 */

export function renderFunctionalSpecMarkdown(project, specOverride = null) {
  const spec = specOverride || project?.applicationSpec?.current || null;
  const tcode = project?.sourceTransactionCode || spec?.identity?.transactionCode || 'N/A';
  const title = project?.projectName || spec?.identity?.title || 'SAP Custom Application';
  const entities = spec?.entities || project?.dataModelSpec?.entities || [];
  const validations = spec?.validations || [];
  const actions = spec?.actions || [];
  const statusModels = spec?.statusModels || [];
  const authorizations = spec?.authorizations || [];
  const workflowSpec = spec?.workflowSpec || null;
  const cdsSpec = spec?.cdsConsumptionSpec || null;

  const lines = [];
  lines.push(`# SAP Functional Specification (FS): ${title}`);
  lines.push('');
  lines.push(`- **Project ID:** \`${project?.projectId || 'N/A'}\``);
  lines.push(`- **Source Transaction:** \`${tcode}\``);
  lines.push(`- **Specification Version:** v${spec?.version || 1} (${spec?.status || 'DRAFT'})`);
  lines.push(`- **Target Architecture:** ${spec?.identity?.targetStack || 'CAP_NODEJS_CDS_ODATA_V4_SAPUI5'}`);
  lines.push('');

  lines.push('## 1. Business Purpose');
  lines.push(spec?.purpose?.summary || project?.description || 'Custom SAP Fiori / CAP application specification.');
  lines.push('');

  lines.push('## 2. Standard Fit-Gap & CDS Consumption Routing');
  if (cdsSpec) {
    lines.push(`- **Consumption Path:** \`${cdsSpec.consumptionPath}\``);
    lines.push(`- **Extensibility Route:** \`${cdsSpec.extensibilityRoute}\``);
    lines.push(`- **All Matched Standard Views C1-Released:** ${cdsSpec.allC1Released ? 'Yes' : 'No (Review Required)'}`);
    if (cdsSpec.standardCdsViews?.length) {
      lines.push('- **Referenced Standard SAP CDS Views:**');
      for (const v of cdsSpec.standardCdsViews) {
        lines.push(`  - \`${v.technicalName}\` (${v.category}, Release Contract: \`${v.releaseContract}\`)`);
      }
    }
    if (cdsSpec.cdsWarnings?.length) {
      lines.push('- **Clean Core / Fit-Gap Warnings:**');
      for (const w of cdsSpec.cdsWarnings) lines.push(`  - ${w}`);
    }
    if (cdsSpec.dclRestrictions?.length) {
      lines.push('- **Row-Level Authorization (DCL) Restrictions:**');
      for (const d of cdsSpec.dclRestrictions) {
        lines.push(`  - \`${d.entity}.${d.field}\` (Auth Objects: ${d.authObjects?.join(', ') || 'TBD'})`);
      }
    }
  } else {
    lines.push('- Standard CDS consumption routing not yet evaluated.');
  }
  lines.push('');

  lines.push('## 3. Data Model & Field Mapping');
  if (entities.length) {
    lines.push('| Entity | Field | Type | Key | Mandatory | Label |');
    lines.push('|---|---|---|---|---|---|');
    for (const ent of entities) {
      for (const f of ent.fields || []) {
        const typeStr = f.type === 'Decimal' && f.precision ? `Decimal(${f.precision},${f.scale ?? 0})` : (f.length ? `${f.type}(${f.length})` : f.type);
        lines.push(`| ${ent.name} | ${f.name} | ${typeStr} | ${f.isKey ? 'Yes' : 'No'} | ${f.mandatory ? 'Yes' : 'No'} | ${f.label || f.name} |`);
      }
    }
  } else {
    lines.push('No entities defined.');
  }
  lines.push('');

  lines.push('## 4. Validations, Status Lifecycle & Actions');
  if (validations.length) {
    lines.push('### Validations');
    for (const v of validations) {
      lines.push(`- \`${v.entity}.${v.field}\`: **${v.operator}** ${v.threshold ?? (v.values ? v.values.join(', ') : '')}`);
    }
  }
  if (statusModels.length) {
    lines.push('### Status Models');
    for (const s of statusModels) {
      lines.push(`- \`${s.entity}.${s.field}\` (Initial: \`${s.initial || 'N/A'}\`): ${(s.values || []).map((v) => v.code).join(' -> ')}`);
    }
  }
  if (actions.length) {
    lines.push('### Actions');
    for (const a of actions) {
      lines.push(`- \`${a.entity}.${a.name}\`: ${(a.fromStatuses || ['*']).join(', ')} -> \`${a.toStatus || 'UNCHANGED'}\``);
    }
  }
  if (!validations.length && !statusModels.length && !actions.length) {
    lines.push('No custom validations, status models, or actions defined.');
  }
  lines.push('');

  lines.push('## 5. Workflow & Approval Matrix');
  if (workflowSpec?.enabled) {
    lines.push(`- **Workflow Scenario Type:** \`${workflowSpec.scenarioType}\``);
    if (workflowSpec.standardScenarios?.length) {
      lines.push('- **Standard Flexible Workflow Scenarios:**');
      for (const s of workflowSpec.standardScenarios) {
        lines.push(`  - \`${s.scenarioId}\` — ${s.name} (App: *${s.appName}*)`);
      }
    }
    if (workflowSpec.startConditions?.length) {
      lines.push('- **Start Conditions:**');
      for (const c of workflowSpec.startConditions) lines.push(`  - ${c.condition} (\`${c.requirementId}\`)`);
    }
    if (workflowSpec.approvalLevels?.length) {
      lines.push('');
      lines.push('| Level | Role / Approver | Agent Determination | Mode |');
      lines.push('|---|---|---|---|');
      for (const lvl of workflowSpec.approvalLevels) {
        lines.push(`| ${lvl.level} | ${lvl.role || 'Approver'} | ${lvl.agentType} | ${lvl.mode || 'ANY_ONE'} |`);
      }
    }
    if (workflowSpec.exceptions) {
      lines.push('');
      lines.push(`- **On Reject:** \`${workflowSpec.exceptions.onReject}\``);
      lines.push(`- **Escalation (Days):** ${workflowSpec.exceptions.escalationDays ?? 'Not specified'}`);
    }
  } else {
    lines.push('No approval workflow required for this application.');
  }
  lines.push('');

  lines.push('## 6. Authorization & UAT Test Cases');
  if (authorizations.length) {
    lines.push('| Role | Entity | Grants |');
    lines.push('|---|---|---|');
    for (const g of authorizations) {
      lines.push(`| ${g.role} | ${g.entity} | ${(g.grants || []).join(', ')} |`);
    }
    lines.push('');
  }
  lines.push('### Standard UAT Checklist');
  lines.push('- [ ] Positive flow: Create/Read/Update record with valid mandatory fields and verify persistence.');
  lines.push('- [ ] Negative validation: Verify mandatory and threshold rules reject invalid payloads.');
  if (workflowSpec?.enabled) {
    lines.push('- [ ] Approval Matrix: Verify each condition routes to the expected approver / My Inbox task.');
    lines.push(`- [ ] Reject & Exception: Verify reject action follows \`${workflowSpec.exceptions?.onReject || 'BLOCK'}\` behaviour.`);
  }
  lines.push('- [ ] Authorization & DCL: Verify users only view/edit records within their authorized org unit.');
  lines.push('');

  return `${lines.join('\n')}\n`;
}
