import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Database,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Search,
  Layers,
  Key,
  ChevronDown,
  Sparkles,
  Eye,
  EyeOff,
  MoreHorizontal,
  Link2,
  Calendar,
  Clock
} from 'lucide-react';
import {
  GenerationProject,
  GenerationEntity,
  GenerationField,
  GenerationRelationship,
  DataModelSpec,
  DataModelValidationReport,
  CdsRegistryEntry,
  StudioInternalView
} from '../types';
import { defaultFrontendGenerationProjectService, authFetch } from '../services/generationProjectService';
import { ABAP_TYPES, ABAP_TYPE_LABELS, SEMANTIC_ROLES } from './dataModelConstants';

interface DataModelDesignerProps {
  project: GenerationProject;
  onProjectUpdated: (updatedProject: GenerationProject) => void;
  onNavigateView: (view: StudioInternalView) => void;
}

const SYSTEM_AUDIT_FIELD_RE =
  /^(client|mandt|.*_?uuid|created_?by|created_?at|last_?changed_?by|last_?changed_?at|local_?last_?changed_?at)$/i;

function isSystemOrAuditField(f: GenerationField): boolean {
  if (f.type === 'sysuuid_x16' && !f.isKey) return true;
  if (f.semanticRole === 'AUDIT') return true;
  return SYSTEM_AUDIT_FIELD_RE.test((f.name || '').trim());
}

const FRIENDLY_TYPE_OPTIONS: Array<{ value: string; label: string; badge: string; color: string; bg: string }> = [
  { value: 'abap.char', label: 'Text', badge: 'Aa', color: '#0369A1', bg: '#E0F2FE' },
  { value: 'abap.int4', label: 'Number', badge: '#', color: '#4338CA', bg: '#EEF2FF' },
  { value: 'abap.dats', label: 'Date', badge: '📅', color: '#0F766E', bg: '#CCFBF1' },
  { value: 'abap.tims', label: 'Time', badge: '⏱', color: '#0F766E', bg: '#CCFBF1' },
  { value: 'abap.curr', label: 'Amount', badge: '₹', color: '#B45309', bg: '#FEF3C7' },
  { value: 'abap.quan', label: 'Quantity', badge: '📦', color: '#7C3AED', bg: '#F3E8FF' },
  { value: 'abap.boolean', label: 'Yes / No', badge: '☑', color: '#15803D', bg: '#DCFCE7' }
];

function getFriendlyTypeMeta(type?: string): { label: string; badge: string; color: string; bg: string } {
  const t = String(type || 'abap.char').toLowerCase();
  if (t === 'abap.numc' || t === 'abap.int4' || t === 'abap.int8' || t === 'abap.dec') {
    return { label: 'Number', badge: '#', color: '#4338CA', bg: '#EEF2FF' };
  }
  if (t === 'abap.dats') return { label: 'Date', badge: '📅', color: '#0F766E', bg: '#CCFBF1' };
  if (t === 'abap.tims' || t === 'abap.utclong') return { label: 'Time', badge: '⏱', color: '#0F766E', bg: '#CCFBF1' };
  if (t === 'abap.curr') return { label: 'Amount', badge: '₹', color: '#B45309', bg: '#FEF3C7' };
  if (t === 'abap.quan') return { label: 'Quantity', badge: '📦', color: '#7C3AED', bg: '#F3E8FF' };
  if (t === 'abap.boolean' || t === 'abap_bool') return { label: 'Yes / No', badge: '☑', color: '#15803D', bg: '#DCFCE7' };
  if (t === 'abap.cuky') return { label: 'Currency', badge: '¤', color: '#475569', bg: '#F1F5F9' };
  if (t === 'abap.unit') return { label: 'Unit (UoM)', badge: 'U', color: '#475569', bg: '#F1F5F9' };
  if (t === 'sysuuid_x16') return { label: 'System ID', badge: 'ID', color: '#475569', bg: '#F1F5F9' };
  return { label: 'Text', badge: 'Aa', color: '#0369A1', bg: '#E0F2FE' };
}

function inferStandardSapLength(nameOrLabel: string, type: string): number {
  const lower = (nameOrLabel || '').toLowerCase();
  if (/plant|werks/.test(lower)) return 4;
  if (/sloc|lgort|storage.?loc/.test(lower)) return 4;
  if (/company.?code|bukrs/.test(lower)) return 4;
  if (/currency|waers|cuky/.test(lower) || type === 'abap.cuky') return 5;
  if (/unit|uom|meins/.test(lower) || type === 'abap.unit') return 3;
  if (/material|matnr/.test(lower)) return 18;
  if (/vendor|lifnr|customer|kunnr/.test(lower)) return 10;
  if (type === 'abap.dats') return 8;
  if (type === 'abap.tims') return 6;
  if (type === 'abap.curr' || type === 'abap.quan' || type === 'abap.dec') return 15;
  if (type === 'abap.int4') return 10;
  if (type === 'abap.boolean' || type === 'abap_bool') return 1;
  if (type === 'sysuuid_x16') return 16;
  return 40;
}

function toHumanLabel(name: string): string {
  return (name || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toCapCdsType(ddicType?: string, length?: number): string {
  const t = String(ddicType || '').toLowerCase();
  if (!t) return 'String';
  if (t.includes('uuid')) return 'UUID';
  if (t.includes('dats') || t === 'date') return 'Date';
  if (t.includes('tims') || t === 'time') return 'Time';
  if (t.includes('utclong') || t === 'timestamp') return 'Timestamp';
  if (t.includes('curr') || t.includes('dec') || t.includes('quan')) return 'Decimal(15,2)';
  if (t.includes('int')) return 'Integer';
  if (t.includes('bool') || t === 'abap_bool') return 'Boolean';
  if (t.includes('cuky')) return 'String(5)';
  if (t.includes('char') || t.includes('string')) return length ? `String(${length})` : 'String';
  return ddicType || 'String';
}

export const DataModelDesigner: React.FC<DataModelDesignerProps> = ({
  project,
  onProjectUpdated,
  onNavigateView
}) => {
  const isCapProject =
    (project as any).targetArchitecture === 'CAP' || (project as any).targetArchitecture === 'SAP_CAP';

  const [dataModel, setDataModel] = useState<DataModelSpec>({
    specVersion: 1,
    entities: [],
    relationships: [],
    status: 'EMPTY'
  });
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [validationReport, setValidationReport] = useState<DataModelValidationReport | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isValidating, setIsValidating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Guided UI toggles
  const [showTechnicalDetails, setShowTechnicalDetails] = useState<boolean>(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState<boolean>(false);
  const autoSuggestedRef = useRef<string | null>(null);

  // Live S21 OData $metadata import state
  const deriveS21Keywords = () => {
    const stopWords = new Set([
      'create', 'change', 'display', 'maintain', 'list', 'overview', 'process',
      'processing', 'manage', 'transaction', 'tcode', 'standard', 'sap',
      'current', 'for', 'and', 'the', 'with', 'in', 'of', 'to'
    ]);
    const rawText = `${project.description || ''} ${project.projectName || ''}`.replace(/[^a-zA-Z0-9\s]/g, ' ');
    const words = rawText
      .split(/\s+/)
      .map((w) => w.trim().toUpperCase())
      .filter((w) => w.length >= 3 && !stopWords.has(w.toLowerCase()) && w !== String(project.sourceTransactionCode || '').toUpperCase());
    const combined = words.length >= 2 ? [`${words[0]}${words[1]}`, ...words] : words;
    return Array.from(new Set(combined));
  };

  const [s21ImportOpen, setS21ImportOpen] = useState<boolean>(false);
  const [s21Search, setS21Search] = useState<string>(() => deriveS21Keywords()[0] || 'API_');
  const [s21Services, setS21Services] = useState<any[]>([]);
  const [s21Loading, setS21Loading] = useState<boolean>(false);
  const [s21Importing, setS21Importing] = useState<boolean>(false);
  const [s21MatchNote, setS21MatchNote] = useState<string>('');

  // Modal dialog states
  const [entityModalOpen, setEntityModalOpen] = useState<boolean>(false);
  const [fieldModalOpen, setFieldModalOpen] = useState<boolean>(false);
  const [relModalOpen, setRelModalOpen] = useState<boolean>(false);
  const [cdsModalOpen, setCdsModalOpen] = useState<boolean>(false);
  const [suggestModalOpen, setSuggestModalOpen] = useState<boolean>(false);
  const [isSuggesting, setIsSuggesting] = useState<boolean>(false);
  const [suggestedModel, setSuggestedModel] = useState<any>(null);
  const [selectedArchetypePattern, setSelectedArchetypePattern] = useState<'MASTER_DETAIL' | 'FLAT_OBJECT' | 'ANALYTICAL'>('MASTER_DETAIL');
  const [se11ModalOpen, setSe11ModalOpen] = useState<boolean>(false);
  const [se11Text, setSe11Text] = useState<string>('');
  const [se11Importing, setSe11Importing] = useState<boolean>(false);

  // CDS search state
  const [cdsSearch, setCdsSearch] = useState('');
  const [cdsResults, setCdsResults] = useState<CdsRegistryEntry[]>([]);

  // Entity Modal form state
  const [newEntity, setNewEntity] = useState({
    name: '',
    businessName: '',
    entityType: 'CHILD' as 'ROOT' | 'CHILD' | 'REFERENCE',
    tableName: '',
    cdsViewName: '',
    parentEntity: ''
  });

  // Field Modal form state
  const [newField, setNewField] = useState<Partial<GenerationField> & { valueHelp?: string }>({
    name: '',
    label: '',
    type: 'abap.char',
    length: 40,
    precision: null,
    scale: null,
    isKey: false,
    isMandatory: false,
    semanticRole: 'GENERAL',
    cukyField: '',
    unitField: '',
    valueHelp: ''
  });

  // Relationship Modal form state
  const [newRel, setNewRel] = useState({
    name: '_Item',
    relationshipType: 'COMPOSITION' as 'COMPOSITION' | 'ASSOCIATION',
    sourceEntityId: '',
    targetEntityId: '',
    cardinality: '[0..*]' as '[0..1]' | '[1..1]' | '[0..*]' | '[1..*]',
    sourceField: '',
    targetField: ''
  });

  const [isDerivingCap, setIsDerivingCap] = useState<boolean>(false);

  // Load Data Model on mount (+ auto-suggest & auto-apply if empty)
  useEffect(() => {
    loadDataModel(true);
  }, [project.projectId]);

  const loadDataModel = async (allowAutoSuggest: boolean = false) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await defaultFrontendGenerationProjectService.getDataModel(project.projectId);
      const raw = res.dataModel || {};
      let entities: GenerationEntity[] = Array.isArray(raw.entities) ? raw.entities : [];
      let relationships: GenerationRelationship[] = Array.isArray(raw.relationships) ? raw.relationships : [];
      let report = raw.validationReport || null;
      let status = raw.status || 'EMPTY';

      // Auto-suggest & auto-apply when entering Data Model with an empty model
      if (allowAutoSuggest && entities.length === 0 && autoSuggestedRef.current !== project.projectId) {
        autoSuggestedRef.current = project.projectId;
        try {
          const suggestRes = await defaultFrontendGenerationProjectService.suggestDataModel(project.projectId);
          const suggested = suggestRes?.suggestedDataModel as any;
          const candidate = suggested?.variants?.MASTER_DETAIL || suggested;
          if (candidate && Array.isArray(candidate.entities) && candidate.entities.length > 0) {
            const saved = await defaultFrontendGenerationProjectService.saveDataModel(project.projectId, {
              entities: candidate.entities,
              relationships: candidate.relationships || []
            });
            entities = saved?.dataModel?.entities || candidate.entities;
            relationships = saved?.dataModel?.relationships || candidate.relationships || [];
            status = saved?.dataModel?.status || 'DRAFT';
            const valRes = await defaultFrontendGenerationProjectService.validateDataModel(project.projectId).catch(() => null);
            if (valRes?.validationReport) {
              report = valRes.validationReport;
            }
          }
        } catch {
          // Non-fatal if auto-suggest has no discovery context yet
        }
      }

      const safeDataModel: DataModelSpec = {
        specVersion: raw.specVersion || 1,
        rootEntity: raw.rootEntity || null,
        entities,
        relationships,
        validationReport: report,
        status
      };
      setDataModel(safeDataModel);
      if (report) {
        setValidationReport(report);
      }
      if (entities.length > 0) {
        setSelectedEntityId((prev) => (prev && entities.some((e) => e.entityId === prev) ? prev : entities[0].entityId));
      } else {
        setSelectedEntityId(null);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load data model');
    } finally {
      setIsLoading(false);
    }
  };

  const selectedEntity = useMemo(() => {
    return (dataModel.entities || []).find((e) => e.entityId === selectedEntityId) || null;
  }, [dataModel.entities, selectedEntityId]);

  const rootEntity = useMemo(() => {
    return (dataModel.entities || []).find((e) => e.entityType === 'ROOT' || e.isRoot) || dataModel.entities?.[0] || null;
  }, [dataModel.entities]);

  // Ensure Currency / UoM companion field exists and return its name
  const ensureUnitCompanionField = async (
    entity: GenerationEntity,
    targetType: 'abap.curr' | 'abap.quan'
  ): Promise<string> => {
    const isCurrency = targetType === 'abap.curr';
    const unitType = isCurrency ? 'abap.cuky' : 'abap.unit';
    const existing = (entity.fields || []).find((f) => String(f.type || '').toLowerCase() === unitType);
    if (existing) return existing.name;

    const companionName = isCurrency ? 'Currency' : 'UnitOfMeasure';
    const companionLabel = isCurrency ? 'Currency' : 'Unit (UoM)';
    await defaultFrontendGenerationProjectService.addField(project.projectId, entity.entityId, {
      name: companionName,
      label: companionLabel,
      type: unitType,
      length: isCurrency ? 5 : 3,
      isKey: false,
      isMandatory: false,
      semanticRole: isCurrency ? 'CURRENCY_CODE' : 'UNIT_CODE'
    });
    return companionName;
  };

  // 1-Click Add Line Items (Child Entity + Composition Relationship)
  const handleQuickAddLineItems = async () => {
    if (!rootEntity) {
      setEntityModalOpen(true);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const base = (rootEntity.name || 'Order').replace(/[^A-Za-z0-9_]/g, '');
      const childCount = (dataModel.entities || []).filter((e) => e.entityType === 'CHILD').length;
      const suffix = childCount === 0 ? 'Item' : `Item${childCount + 1}`;
      const childName = `${base}${suffix}`.slice(0, 26);
      const rootKey = (rootEntity.fields || []).find((f) => f.isKey)?.name || 'ID';

      const created = await defaultFrontendGenerationProjectService.addEntity(project.projectId, {
        name: childName,
        businessName: `${rootEntity.businessName || rootEntity.name} Items`,
        entityType: 'CHILD',
        isRoot: false,
        tableName: `Z${childName.toUpperCase().slice(0, 14)}`,
        cdsViewName: `ZR_${childName}`,
        parentEntity: rootEntity.name,
        fields: [
          {
            fieldId: `F-${Date.now()}-KEY`,
            name: `${suffix}No`,
            label: `${suffix} No.`,
            type: 'abap.numc',
            length: 6,
            isKey: true,
            isMandatory: true,
            semanticRole: 'ITEM_NUMBER'
          },
          {
            fieldId: `F-${Date.now()}-DESC`,
            name: 'Description',
            label: 'Description',
            type: 'abap.char',
            length: 40,
            isKey: false,
            isMandatory: false,
            semanticRole: 'DESCRIPTION'
          }
        ]
      });

      await defaultFrontendGenerationProjectService.addRelationship(project.projectId, {
        name: `_${suffix}`,
        relationshipType: 'COMPOSITION',
        sourceEntityId: rootEntity.entityId,
        targetEntityId: created.entity.entityId,
        cardinality: '[0..*]',
        mapping: [{ sourceField: rootKey, targetField: `${suffix}No` }]
      });

      await loadDataModel(false);
      setSelectedEntityId(created.entity.entityId);
      setSuccessMsg(`Added Line Items table "${created.entity.name}" linked to ${rootEntity.name}.`);
    } catch (err: any) {
      setError(err.message || 'Failed to add line items table');
    } finally {
      setIsLoading(false);
    }
  };

  // Inline Field Updates
  const handleToggleMandatory = async (field: GenerationField) => {
    if (!selectedEntity) return;
    try {
      await defaultFrontendGenerationProjectService.updateField(
        project.projectId,
        selectedEntity.entityId,
        field.fieldId,
        { isMandatory: !field.isMandatory }
      );
      setDataModel((prev) => ({
        ...prev,
        entities: (prev.entities || []).map((ent) =>
          ent.entityId === selectedEntity.entityId
            ? {
                ...ent,
                fields: (ent.fields || []).map((f) =>
                  f.fieldId === field.fieldId ? { ...f, isMandatory: !f.isMandatory } : f
                )
              }
            : ent
        )
      }));
    } catch (err: any) {
      setError(err.message || 'Failed to update field');
    }
  };

  const handleInlineTypeChange = async (field: GenerationField, newType: string) => {
    if (!selectedEntity) return;
    setError(null);
    try {
      const nextLen = inferStandardSapLength(field.label || field.name, newType);
      const patch: Partial<GenerationField> = {
        type: newType,
        length: nextLen
      };
      if (newType === 'abap.curr') {
        patch.cukyField = await ensureUnitCompanionField(selectedEntity, 'abap.curr');
        patch.semanticRole = 'AMOUNT';
      } else if (newType === 'abap.quan') {
        patch.unitField = await ensureUnitCompanionField(selectedEntity, 'abap.quan');
        patch.semanticRole = 'QUANTITY';
      }
      await defaultFrontendGenerationProjectService.updateField(
        project.projectId,
        selectedEntity.entityId,
        field.fieldId,
        patch
      );
      await loadDataModel(false);
    } catch (err: any) {
      setError(err.message || 'Failed to update field type');
    }
  };

  const handleInlineLengthChange = async (field: GenerationField, lengthValue: number) => {
    if (!selectedEntity || !lengthValue || lengthValue < 1) return;
    try {
      await defaultFrontendGenerationProjectService.updateField(
        project.projectId,
        selectedEntity.entityId,
        field.fieldId,
        { length: lengthValue }
      );
      setDataModel((prev) => ({
        ...prev,
        entities: (prev.entities || []).map((ent) =>
          ent.entityId === selectedEntity.entityId
            ? {
                ...ent,
                fields: (ent.fields || []).map((f) =>
                  f.fieldId === field.fieldId ? { ...f, length: lengthValue } : f
                )
              }
            : ent
        )
      }));
    } catch (err: any) {
      setError(err.message || 'Failed to update field length');
    }
  };

  const handleImportSe11Fields = async () => {
    if (!selectedEntityId || !se11Text.trim()) return;
    setSe11Importing(true);
    setError(null);
    try {
      const lines = se11Text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !/^fieldname[,|\t]/i.test(l));
      let added = 0;
      for (const line of lines) {
        const parts = line.split(/[,\t|]+/).map((p) => p.trim()).filter(Boolean);
        if (parts.length === 0) continue;
        const name = parts[0].replace(/[^A-Za-z0-9_]/g, '');
        if (!name) continue;
        const label = parts[1] || name;
        const rawType = (parts[2] || 'abap.char').toLowerCase();
        const type =
          rawType.startsWith('abap.') || rawType === 'sysuuid_x16'
            ? rawType
            : rawType.includes('uuid') || rawType.includes('raw')
              ? 'sysuuid_x16'
              : rawType.includes('numc')
                ? 'abap.numc'
                : rawType.includes('curr')
                  ? 'abap.curr'
                  : rawType.includes('cuky')
                    ? 'abap.cuky'
                    : rawType.includes('quan')
                      ? 'abap.quan'
                      : rawType.includes('unit')
                        ? 'abap.unit'
                        : rawType.includes('dats') || rawType.includes('date')
                          ? 'abap.dats'
                          : rawType.includes('int')
                            ? 'abap.int4'
                            : rawType.includes('dec')
                              ? 'abap.dec'
                              : 'abap.char';
        const length = Number(parts[3]) || inferStandardSapLength(name, type);
        const flag = (parts[4] || '').toUpperCase();
        const isKey = flag === 'KEY' || flag === 'X';
        const isMandatory = isKey || flag === 'REQ' || flag === 'MANDATORY';
        const semanticRole = isKey
          ? 'KEY'
          : type === 'abap.dats'
            ? 'DATE'
            : type === 'abap.curr'
              ? 'AMOUNT'
              : type === 'abap.quan'
                ? 'QUANTITY'
                : /(id|code|number)$/i.test(name)
                  ? 'BUSINESS_KEY'
                  : 'GENERAL';
        await defaultFrontendGenerationProjectService.addField(project.projectId, selectedEntityId, {
          name,
          label,
          type,
          length,
          semanticRole,
          isKey,
          isMandatory
        });
        added++;
      }
      const [updated, refreshedModel] = await Promise.all([
        defaultFrontendGenerationProjectService.getProject(project.projectId),
        defaultFrontendGenerationProjectService.getDataModel(project.projectId)
      ]);
      if (refreshedModel?.dataModel) {
        setDataModel(refreshedModel.dataModel);
      }
      onProjectUpdated(updated);
      setSuccessMsg(`Imported ${added} field(s) into ${selectedEntity?.name || 'entity'}.`);
      setSe11ModalOpen(false);
    } catch (err: any) {
      setError(err.message || 'Failed to import fields');
    } finally {
      setSe11Importing(false);
    }
  };

  // Add Entity
  const handleCreateEntity = async () => {
    if (!newEntity.name.trim()) {
      setError('Entity name is required.');
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const rawEntName = newEntity.name.trim().replace(/[^A-Za-z0-9_]/g, '');
      const requiresCustomerNamespace =
        project.generationMode === 'CUSTOM_EVIDENCE' ||
        project.generationMode === 'STANDARD_NO_APP' ||
        /^[ZY]/i.test(String(project.sourceTransactionCode || ''));
      const safeEntName =
        requiresCustomerNamespace && rawEntName && !/^(Z|Y|I_|C_)/i.test(rawEntName)
          ? `Z_${rawEntName}`.slice(0, 30)
          : rawEntName;
      const payload: Partial<GenerationEntity> = {
        name: safeEntName,
        businessName: newEntity.businessName.trim() || newEntity.name.trim(),
        entityType: newEntity.entityType,
        isRoot: newEntity.entityType === 'ROOT',
        tableName: newEntity.tableName.trim() || `Z${newEntity.name.toUpperCase()}`,
        cdsViewName: newEntity.cdsViewName.trim() || `ZR_${newEntity.name}`,
        parentEntity: newEntity.parentEntity.trim() || undefined,
        fields: [
          {
            fieldId: `F-${Date.now()}-KEY`,
            name: `${newEntity.name}ID`,
            label: `${newEntity.name} ID`,
            type: 'abap.char',
            length: 10,
            isKey: true,
            isMandatory: true,
            semanticRole: 'DOCUMENT_NUMBER'
          }
        ]
      };

      const res = await defaultFrontendGenerationProjectService.addEntity(project.projectId, payload);
      setEntityModalOpen(false);
      setNewEntity({ name: '', businessName: '', entityType: 'CHILD', tableName: '', cdsViewName: '', parentEntity: '' });
      await loadDataModel(false);
      setSelectedEntityId(res.entity.entityId);
      setSuccessMsg(`Entity "${res.entity.name}" created!`);
    } catch (err: any) {
      setError(err.message || 'Failed to create entity');
    } finally {
      setIsLoading(false);
    }
  };

  // Add Standard SAP CDS View from Registry
  const handleAddCdsView = async (view: CdsRegistryEntry) => {
    setIsLoading(true);
    setError(null);
    try {
      const payload: Partial<GenerationEntity> = {
        name: view.technicalName,
        businessName: view.businessDescription,
        entityType: 'REFERENCE',
        isRoot: false,
        cdsViewName: view.technicalName,
        sourceProvenance: 'OFFICIAL_SAP_DOCUMENTATION',
        fields: view.keyFields.map((k) => ({
          fieldId: `F-${Date.now()}-${k}`,
          name: k,
          label: k,
          type: 'abap.char',
          length: 10,
          isKey: true,
          isMandatory: true,
          semanticRole: 'KEY'
        }))
      };

      const res = await defaultFrontendGenerationProjectService.addEntity(project.projectId, payload);
      setCdsModalOpen(false);
      await loadDataModel(false);
      setSelectedEntityId(res.entity.entityId);
      setSuccessMsg(`Added standard SAP CDS view "${view.technicalName}"!`);
    } catch (err: any) {
      setError(err.message || 'Failed to add CDS view');
    } finally {
      setIsLoading(false);
    }
  };

  // Delete Entity
  const handleDeleteEntity = async (entityId: string) => {
    if (!window.confirm('Are you sure you want to delete this table and its relationships?')) return;
    setIsLoading(true);
    setError(null);
    try {
      await defaultFrontendGenerationProjectService.deleteEntity(project.projectId, entityId);
      await loadDataModel(false);
      setSelectedEntityId(null);
      setSuccessMsg('Table deleted.');
    } catch (err: any) {
      setError(err.message || 'Failed to delete entity');
    } finally {
      setIsLoading(false);
    }
  };

  // Add Field (with auto-link Currency / UoM + standard lengths)
  const handleAddField = async () => {
    if (!selectedEntity) return;
    const rawLabelOrName = (newField.label || newField.name || '').trim();
    if (!rawLabelOrName) {
      setError('Field label or name is required.');
      return;
    }

    const sanitizedName =
      (newField.name || '').trim().replace(/[^A-Za-z0-9_]/g, '') ||
      rawLabelOrName
        .replace(/[^A-Za-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join('')
        .slice(0, 30);

    setIsLoading(true);
    setError(null);
    try {
      const fType = newField.type || 'abap.char';
      const fieldPayload: any = {
        ...newField,
        name: sanitizedName,
        label: newField.label?.trim() || toHumanLabel(sanitizedName),
        type: fType,
        length: newField.length || inferStandardSapLength(sanitizedName, fType)
      };

      if (fType === 'abap.curr' && !fieldPayload.cukyField) {
        fieldPayload.cukyField = await ensureUnitCompanionField(selectedEntity, 'abap.curr');
        fieldPayload.semanticRole = 'AMOUNT';
      } else if (fType === 'abap.quan' && !fieldPayload.unitField) {
        fieldPayload.unitField = await ensureUnitCompanionField(selectedEntity, 'abap.quan');
        fieldPayload.semanticRole = 'QUANTITY';
      }

      if (newField.valueHelp?.trim()) {
        fieldPayload.valueHelp = newField.valueHelp.trim();
      }

      await defaultFrontendGenerationProjectService.addField(project.projectId, selectedEntity.entityId, fieldPayload);
      setFieldModalOpen(false);
      setNewField({
        name: '',
        label: '',
        type: 'abap.char',
        length: 40,
        precision: null,
        scale: null,
        isKey: false,
        isMandatory: false,
        semanticRole: 'GENERAL',
        cukyField: '',
        unitField: '',
        valueHelp: ''
      });
      await loadDataModel(false);
      setSuccessMsg('Field added successfully!');
    } catch (err: any) {
      setError(err.message || 'Failed to add field');
    } finally {
      setIsLoading(false);
    }
  };

  // Delete Field
  const handleDeleteField = async (fieldId: string) => {
    if (!selectedEntityId) return;
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      if (!window.confirm('Remove this field?')) return;
    }
    setIsLoading(true);
    setError(null);
    try {
      await defaultFrontendGenerationProjectService.deleteField(project.projectId, selectedEntityId, fieldId);
      await loadDataModel(false);
      setSuccessMsg('Field removed.');
    } catch (err: any) {
      setError(err.message || 'Failed to remove field');
    } finally {
      setIsLoading(false);
    }
  };

  // Add Relationship
  const handleAddRelationship = async () => {
    if (!newRel.name.trim() || !newRel.sourceEntityId || !newRel.targetEntityId) {
      setError('Relationship name, source, and target are required.');
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const payload: Partial<GenerationRelationship> = {
        name: newRel.name.trim(),
        relationshipType: newRel.relationshipType,
        sourceEntityId: newRel.sourceEntityId,
        targetEntityId: newRel.targetEntityId,
        cardinality: newRel.cardinality,
        mapping:
          newRel.sourceField && newRel.targetField
            ? [{ sourceField: newRel.sourceField, targetField: newRel.targetField }]
            : []
      };

      await defaultFrontendGenerationProjectService.addRelationship(project.projectId, payload);
      setRelModalOpen(false);
      await loadDataModel(false);
      setSuccessMsg('Relationship established!');
    } catch (err: any) {
      setError(err.message || 'Failed to add relationship');
    } finally {
      setIsLoading(false);
    }
  };

  // Run Validation
  const handleValidate = async (): Promise<DataModelValidationReport | null> => {
    setIsValidating(true);
    setError(null);
    try {
      const res = await defaultFrontendGenerationProjectService.validateDataModel(project.projectId);
      setValidationReport(res.validationReport);
      const updated = await defaultFrontendGenerationProjectService.getProject(project.projectId);
      onProjectUpdated(updated);
      return res.validationReport;
    } catch (err: any) {
      setError(err.message || 'Validation failed');
      return null;
    } finally {
      setIsValidating(false);
    }
  };

  const handleValidateAndNext = async () => {
    const report = await handleValidate();
    const errCount = report?.errorCount ?? 0;
    if (errCount > 0) {
      setError(`Fix ${errCount} issue(s) highlighted below before proceeding to Architecture.`);
      return;
    }
    onNavigateView('architecture');
  };

  // Search CDS views
  const handleSearchCds = async () => {
    try {
      const res = await defaultFrontendGenerationProjectService.searchCdsRegistry(cdsSearch);
      setCdsResults(res.views);
    } catch (err: any) {
      setError(err.message || 'Failed to search CDS registry');
    }
  };

  // Suggest Data Model from Discovery Evidence
  const handleSuggestDataModel = async () => {
    setIsSuggesting(true);
    setError(null);
    try {
      const res = await defaultFrontendGenerationProjectService.suggestDataModel(project.projectId);
      setSuggestedModel(res.suggestedDataModel);
      setSuggestModalOpen(true);
    } catch (err: any) {
      setError(err.message || 'Failed to generate data model suggestion.');
    } finally {
      setIsSuggesting(false);
    }
  };

  const getActiveModelForPattern = () => {
    if (!suggestedModel) return null;
    if (suggestedModel.variants && suggestedModel.variants[selectedArchetypePattern]) {
      return suggestedModel.variants[selectedArchetypePattern];
    }
    return suggestedModel;
  };

  const handleApplySuggestion = async () => {
    const activeModel = getActiveModelForPattern();
    if (!activeModel) return;
    try {
      setIsLoading(true);
      await defaultFrontendGenerationProjectService.saveDataModel(project.projectId, {
        entities: activeModel.entities,
        relationships: activeModel.relationships
      });
      setSuggestModalOpen(false);
      await loadDataModel(false);
      await handleValidate();
      setSuccessMsg(`Suggested data model (${selectedArchetypePattern}) applied!`);
    } catch (err: any) {
      setError(err.message || 'Failed to apply suggested data model.');
    } finally {
      setIsLoading(false);
    }
  };

  // Search live S21 OData Gateway Catalog
  const handleSearchS21Services = async (queryText?: string, autoMode: boolean = false) => {
    setS21Loading(true);
    setError(null);
    setS21MatchNote('');
    try {
      const fetchSvc = async (q: string) => {
        const res = await authFetch(`/api/v1/gateway/services?search=${encodeURIComponent(q)}&limit=15`);
        const data = await res.json();
        return Array.isArray(data.services) ? data.services : [];
      };

      if (autoMode) {
        const keywords = deriveS21Keywords();
        for (const kw of keywords) {
          const found = await fetchSvc(kw);
          if (found.length > 0) {
            setS21Search(kw);
            setS21Services(found);
            setS21MatchNote(`Auto-matched ${found.length} S21 service(s) for "${kw}"`);
            return;
          }
        }
        const fallbackApis = await fetchSvc('API_');
        setS21Search('API_');
        setS21Services(fallbackApis);
        setS21MatchNote('Showing standard S21 API_* services.');
        return;
      }

      const q = (queryText !== undefined ? queryText : s21Search).trim();
      const found = await fetchSvc(q);
      setS21Services(found);
    } catch (err: any) {
      setError(err.message || 'Failed to query S21 OData catalog.');
    } finally {
      setS21Loading(false);
    }
  };

  const mapEdmTypeToAbap = (edmType: string = '') => {
    const t = String(edmType).toLowerCase();
    if (t.includes('decimal') || t.includes('double') || t.includes('single')) return { abapType: 'abap.dec', length: 15, decimals: 2 };
    if (t.includes('int16') || t.includes('int32') || t.includes('byte')) return { abapType: 'abap.int4', length: 10, decimals: 0 };
    if (t.includes('int64')) return { abapType: 'abap.int8', length: 19, decimals: 0 };
    if (t.includes('datetime') || t.includes('date')) return { abapType: 'abap.dats', length: 8, decimals: 0 };
    if (t.includes('time')) return { abapType: 'abap.tims', length: 6, decimals: 0 };
    if (t.includes('boolean')) return { abapType: 'abap.boolean', length: 1, decimals: 0 };
    if (t.includes('guid')) return { abapType: 'sysuuid_x16', length: 16, decimals: 0 };
    return { abapType: 'abap.char', length: 40, decimals: 0 };
  };

  const handleImportS21Metadata = async (service: any) => {
    const serviceId = service.id || service.technicalServiceName;
    if (!serviceId) return;
    setS21Importing(true);
    setError(null);
    try {
      const res = await authFetch(`/api/v1/gateway/services/${encodeURIComponent(serviceId)}/metadata`);
      const data = await res.json();
      const entityTypes = data?.metadata?.entityTypes || data?.entityTypes || [];
      if (!Array.isArray(entityTypes) || entityTypes.length === 0) {
        throw new Error(`No EntityTypes returned in $metadata for ${serviceId}.`);
      }

      const selectedTypes = entityTypes.slice(0, 4);
      const importedEntities: any[] = selectedTypes.map((et: any, idx: number) => {
        const cleanName = String(et.name || `Entity${idx + 1}`).replace(/[^a-zA-Z0-9_]/g, '').slice(0, 22);
        const keyNames = new Set((et.keys || []).map((k: any) => String(k).toLowerCase()));
        const props = (et.properties || []).slice(0, 12);
        const fields = props.map((p: any, fIdx: number) => {
          const isKey = keyNames.has(String(p.name || '').toLowerCase()) || (keyNames.size === 0 && fIdx === 0);
          const mapped = mapEdmTypeToAbap(p.type);
          return {
            fieldId: `FLD-${idx}-${fIdx}-${Date.now()}`,
            name: String(p.name || `Field${fIdx + 1}`).replace(/[^a-zA-Z0-9_]/g, ''),
            label: p.label || p.name || `Field ${fIdx + 1}`,
            type: mapped.abapType,
            abapType: mapped.abapType,
            length: p.maxLength ? Number(p.maxLength) || mapped.length : mapped.length,
            decimals: mapped.decimals,
            isKey,
            isNullable: !isKey && p.nullable !== false,
            semanticRole: isKey ? 'KEY' : 'GENERAL'
          };
        });
        return {
          entityId: `ENT-S21-${idx}-${Date.now()}`,
          name: cleanName,
          businessName: et.name || cleanName,
          entityType: idx === 0 ? 'ROOT' : 'CHILD',
          isRoot: idx === 0,
          tableName: `Z${cleanName.toUpperCase().slice(0, 14)}`,
          fields
        };
      });

      const rootId = importedEntities[0].entityId;
      const rootKeyField = importedEntities[0].fields?.[0]?.name || 'ID';
      const importedRels: GenerationRelationship[] = importedEntities.slice(1).map((child, idx) => ({
        relationshipId: `REL-S21-${idx}-${Date.now()}`,
        name: `_${child.name}`,
        sourceEntityId: rootId,
        targetEntityId: child.entityId,
        relationshipType: 'COMPOSITION',
        cardinality: '[0..*]',
        mapping: [{ sourceField: rootKeyField, targetField: child.fields?.[0]?.name || rootKeyField }]
      }));

      await defaultFrontendGenerationProjectService.saveDataModel(project.projectId, {
        entities: importedEntities,
        relationships: importedRels
      });
      setS21ImportOpen(false);
      await loadDataModel(false);
      await handleValidate();
      setSuccessMsg(`Imported ${importedEntities.length} table(s) from ${service.technicalServiceName || serviceId}.`);
    } catch (err: any) {
      setError(err.message || 'Failed to import S21 OData $metadata.');
    } finally {
      setS21Importing(false);
    }
  };

  const handleDeriveCapCds = async () => {
    setIsDerivingCap(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await defaultFrontendGenerationProjectService.deriveDomainModel(project.projectId);
      const cdsRes = await defaultFrontendGenerationProjectService.generateCapCds(project.projectId);
      const updated = await defaultFrontendGenerationProjectService.getProject(project.projectId);
      onProjectUpdated(updated);
      setSuccessMsg(
        `CAP Domain & db/schema.cds compiled (${cdsRes.validation?.status || 'VALID'}, compiler ${cdsRes.validation?.compilerVersion || '@sap/cds'}).`
      );
    } catch (err: any) {
      setError(err.message || 'CAP Domain / CDS derivation failed');
    } finally {
      setIsDerivingCap(false);
    }
  };

  // Derived fields & inline validation map
  const allEntityFields = selectedEntity?.fields || [];
  const hiddenSystemCount = useMemo(
    () => allEntityFields.filter((f) => isSystemOrAuditField(f)).length,
    [allEntityFields]
  );
  const visibleFields = useMemo(
    () => (showTechnicalDetails ? allEntityFields : allEntityFields.filter((f) => !isSystemOrAuditField(f))),
    [allEntityFields, showTechnicalDetails]
  );

  const validationFindings = validationReport?.findings || [];
  const errorCount =
    validationReport?.errorCount ??
    (Array.isArray((validationReport as any)?.errors) ? (validationReport as any).errors.length : 0);

  const getFieldValidation = (fieldName: string) => {
    const lower = (fieldName || '').toLowerCase();
    return validationFindings.find((f: any) => {
      const target = String(f.fieldName || f.target || f.message || '').toLowerCase();
      return lower && target.includes(lower);
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '14px' }}>
      {/* Clean Top Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '14px 20px',
          background: '#fff',
          borderRadius: '10px',
          border: '1px solid #e2e8f0',
          flexWrap: 'wrap',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '9px',
              background: '#EFF6FF',
              color: '#0066FF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <Database size={20} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontWeight: 700, fontSize: '16px', color: '#0F172A' }}>App Data Model</span>
              {validationReport && (
                <span
                  style={{
                    fontSize: '11.5px',
                    fontWeight: 600,
                    padding: '2px 8px',
                    borderRadius: '999px',
                    backgroundColor: errorCount === 0 ? '#DCFCE7' : '#FEF2F2',
                    color: errorCount === 0 ? '#166534' : '#991B1B'
                  }}
                >
                  {errorCount === 0 ? '✓ Ready' : `${errorCount} issue(s)`}
                </span>
              )}
            </div>
            <div style={{ fontSize: '12.5px', color: '#64748B' }}>
              Review your app&apos;s data tables and fields — add missing fields or mark required ones.
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', position: 'relative' }}>
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => setToolsMenuOpen((v) => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 12px',
                background: '#FFFFFF',
                color: '#334155',
                border: '1px solid #CBD5E1',
                borderRadius: '8px',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <MoreHorizontal size={15} />
              <span>More Tools</span>
              <ChevronDown size={14} />
            </button>

            {toolsMenuOpen && (
              <div
                style={{
                  position: 'absolute',
                  right: 0,
                  top: 'calc(100% + 6px)',
                  width: '240px',
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  borderRadius: '10px',
                  boxShadow: '0 10px 25px rgba(15, 23, 42, 0.12)',
                  padding: '6px',
                  zIndex: 50,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px'
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    handleSuggestDataModel();
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: 'none',
                    background: 'transparent',
                    fontSize: '12.5px',
                    color: '#0F172A',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                >
                  <Sparkles size={14} color="#0284C7" />
                  <span>{isSuggesting ? 'Analyzing...' : 'Re-Suggest from Screenshots'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setS21ImportOpen(true);
                    if (s21Services.length === 0) handleSearchS21Services(undefined, true);
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: 'none',
                    background: 'transparent',
                    fontSize: '12.5px',
                    color: '#0F172A',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                >
                  <Database size={14} color="#0284C7" />
                  <span>Import S21 OData $metadata</span>
                </button>
                {selectedEntity && (
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      setSe11ModalOpen(true);
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'transparent',
                      fontSize: '12.5px',
                      color: '#0F172A',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px'
                    }}
                  >
                    <Layers size={14} color="#475569" />
                    <span>Import CSV / SE11 Fields</span>
                  </button>
                )}
                {!isCapProject && (
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      setCdsModalOpen(true);
                      handleSearchCds();
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'transparent',
                      fontSize: '12.5px',
                      color: '#0F172A',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px'
                    }}
                  >
                    <Search size={14} color="#475569" />
                    <span>Browse SAP CDS Views</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setEntityModalOpen(true);
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: 'none',
                    background: 'transparent',
                    fontSize: '12.5px',
                    color: '#0F172A',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                >
                  <Plus size={14} color="#475569" />
                  <span>Add Custom Table / Entity</span>
                </button>
                {(dataModel.entities || []).length >= 2 && (
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      const ents = dataModel.entities || [];
                      setNewRel({
                        name: '_Item',
                        relationshipType: 'COMPOSITION',
                        sourceEntityId: ents[0]?.entityId || '',
                        targetEntityId: ents[1]?.entityId || '',
                        cardinality: '[0..*]',
                        sourceField: '',
                        targetField: ''
                      });
                      setRelModalOpen(true);
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'transparent',
                      fontSize: '12.5px',
                      color: '#0F172A',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px'
                    }}
                  >
                    <Link2 size={14} color="#475569" />
                    <span>Add Relationship</span>
                  </button>
                )}
                {isCapProject && (
                  <button
                    type="button"
                    disabled={isDerivingCap}
                    onClick={() => {
                      setToolsMenuOpen(false);
                      handleDeriveCapCds();
                    }}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'transparent',
                      fontSize: '12.5px',
                      color: '#0284C7',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px'
                    }}
                  >
                    <Layers size={14} color="#0284C7" />
                    <span>{isDerivingCap ? 'Compiling CAP CDS...' : 'Compile CAP CDS'}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={isValidating || (dataModel.entities || []).length === 0}
            onClick={handleValidateAndNext}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '9px 18px',
              background:
                (dataModel.entities || []).length === 0
                  ? '#CBD5E1'
                  : 'linear-gradient(180deg, #1A75FF 0%, #005CE6 100%)',
              color: (dataModel.entities || []).length === 0 ? '#64748B' : '#FFFFFF',
              border: 'none',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: 700,
              cursor: isValidating ? 'wait' : (dataModel.entities || []).length === 0 ? 'not-allowed' : 'pointer'
            }}
          >
            <span>{isValidating ? 'Checking...' : 'Validate & Next: App Setup'}</span>
            <ArrowRight size={15} />
          </button>
        </div>
      </div>

      {/* Inline Validation Alert Strip (Only if errors or messages exist) */}
      {error && (
        <div
          style={{
            padding: '10px 14px',
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            color: '#991B1B',
            borderRadius: '8px',
            fontSize: '13px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <AlertTriangle size={15} />
          <span>{error}</span>
        </div>
      )}
      {successMsg && !error && (
        <div
          style={{
            padding: '10px 14px',
            background: '#ECFDF5',
            border: '1px solid #A7F3D0',
            color: '#065F46',
            borderRadius: '8px',
            fontSize: '13px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <CheckCircle2 size={15} />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Visual Entity Map (Replaces duplicate sidebar + strip) */}
      <div
        style={{
          padding: '12px 16px',
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '10px',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          flexWrap: 'wrap'
        }}
      >
        <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
          Tables:
        </span>

        {(dataModel.entities || []).length === 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '13px', color: '#64748B' }}>No tables yet.</span>
            <button
              type="button"
              onClick={() => setEntityModalOpen(true)}
              style={{
                padding: '5px 12px',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: '#0066FF',
                color: '#FFFFFF',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              + Create Main Table
            </button>
          </div>
        ) : (
          <>
            {(dataModel.entities || []).map((ent, idx) => {
              const active = ent.entityId === selectedEntityId;
              const isRoot = ent.isRoot || ent.entityType === 'ROOT';
              const bizCount = (ent.fields || []).filter((f) => !isSystemOrAuditField(f)).length;
              return (
                <React.Fragment key={ent.entityId}>
                  {idx > 0 && (
                    <span style={{ fontSize: '11px', fontWeight: 600, color: '#94A3B8', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      ── 1:N <ArrowRight size={12} />
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedEntityId(ent.entityId)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '7px 12px',
                      borderRadius: '8px',
                      border: `1.5px solid ${active ? '#0066FF' : '#CBD5E1'}`,
                      backgroundColor: active ? '#EFF6FF' : '#F8FAFC',
                      color: '#0F172A',
                      fontSize: '12.5px',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    <Database size={13} color={active ? '#0066FF' : '#64748B'} />
                    <span>{ent.businessName || ent.name}</span>
                    <span
                      style={{
                        fontSize: '10.5px',
                        padding: '1px 6px',
                        borderRadius: '999px',
                        backgroundColor: isRoot ? '#DBEAFE' : '#E2E8F0',
                        color: isRoot ? '#1D4ED8' : '#475569'
                      }}
                    >
                      {isRoot ? 'Main' : 'Line Items'} · {bizCount}
                    </span>
                  </button>
                </React.Fragment>
              );
            })}

            <button
              type="button"
              onClick={handleQuickAddLineItems}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '6px 10px',
                borderRadius: '8px',
                border: '1px dashed #94A3B8',
                backgroundColor: '#FFFFFF',
                color: '#475569',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <Plus size={13} />
              <span>Add Line Items</span>
            </button>
          </>
        )}
      </div>

      {/* Main 2-Column Split: Editable Fields (65%) | Live Mini App Preview (35%) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1.8fr) minmax(300px, 1fr)',
          gap: '16px',
          flex: 1,
          minHeight: '460px',
          alignItems: 'start'
        }}
      >
        {/* Left: 5-Column Editable Business Fields Table */}
        <div
          style={{
            background: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            padding: '18px',
            display: 'flex',
            flexDirection: 'column',
            gap: '14px'
          }}
        >
          {selectedEntity ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: '15.5px', fontWeight: 700, color: '#0F172A' }}>
                    {selectedEntity.businessName || selectedEntity.name} Fields
                  </div>
                  {showTechnicalDetails && (
                    <div style={{ fontSize: '11.5px', color: '#64748B', fontFamily: 'monospace' }}>
                      {isCapProject
                        ? `CAP Entity: ${selectedEntity.name}`
                        : `CDS: ${selectedEntity.cdsViewName || `ZI_${selectedEntity.name}`} · Table: ${selectedEntity.tableName || `Z${(selectedEntity.name || 'ENT').replace(/^Z_I_/i, '').toUpperCase().slice(0, 14)}`}`}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <button
                    type="button"
                    onClick={() => setFieldModalOpen(true)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '7px 12px',
                      background: '#0066FF',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '6px',
                      fontSize: '12.5px',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    <Plus size={14} /> Add Field
                  </button>
                  {!(selectedEntity.isRoot || selectedEntity.entityType === 'ROOT') && (
                    <button
                      type="button"
                      onClick={() => handleDeleteEntity(selectedEntity.entityId)}
                      title="Delete table"
                      style={{
                        padding: '7px 9px',
                        background: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                        color: '#DC2626',
                        borderRadius: '6px',
                        cursor: 'pointer'
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                  <thead>
                    <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', color: '#475569' }}>
                      <th style={{ padding: '9px 10px' }}>Field</th>
                      <th style={{ padding: '9px 10px' }}>Type</th>
                      <th style={{ padding: '9px 10px', width: '80px' }}>Size</th>
                      <th style={{ padding: '9px 10px', width: '80px', textAlign: 'center' }}>Required</th>
                      <th style={{ padding: '9px 10px', width: '52px' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleFields.map((f, fIdx) => {
                      const friendly = getFriendlyTypeMeta(f.type);
                      const issue = getFieldValidation(f.name);
                      const isUnitCompanion = f.type === 'abap.cuky' || f.type === 'abap.unit';
                      const linkedUnit = f.cukyField || f.unitField;

                      return (
                        <tr
                          key={f.fieldId || `${selectedEntity.entityId}-${f.name || fIdx}`}
                          style={{
                            borderBottom: '1px solid #F1F5F9',
                            backgroundColor: issue ? '#FEF2F2' : '#FFFFFF'
                          }}
                        >
                          <td style={{ padding: '9px 10px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              {(f.isKey || f.semanticRole === 'KEY') && (
                                <span title="Key field">
                                  <Key size={13} color="#D97706" />
                                </span>
                              )}
                              <span style={{ fontWeight: 600, color: '#0F172A' }}>
                                {f.label || toHumanLabel(f.name)}
                              </span>
                              {(f as any).valueHelp && (
                                <span
                                  style={{
                                    fontSize: '10px',
                                    padding: '1px 5px',
                                    borderRadius: '4px',
                                    backgroundColor: '#F1F5F9',
                                    color: '#475569'
                                  }}
                                >
                                  ▾ Lookup
                                </span>
                              )}
                            </div>
                            {showTechnicalDetails && (
                              <div style={{ fontSize: '11px', color: '#64748B', fontFamily: 'monospace', marginTop: '2px' }}>
                                {f.name} · {isCapProject ? toCapCdsType(f.type, f.length) : f.type}
                              </div>
                            )}
                            {linkedUnit && (
                              <div style={{ fontSize: '11px', color: '#0369A1', marginTop: '2px' }}>
                                ↳ Auto-linked: {linkedUnit}
                              </div>
                            )}
                            {issue && (
                              <div style={{ fontSize: '11px', color: '#DC2626', marginTop: '2px' }}>
                                ⚠ {issue.message}
                              </div>
                            )}
                          </td>

                          <td style={{ padding: '9px 10px' }}>
                            {isUnitCompanion || f.type === 'sysuuid_x16' ? (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '3px 8px',
                                  borderRadius: '6px',
                                  fontSize: '11.5px',
                                  fontWeight: 600,
                                  backgroundColor: friendly.bg,
                                  color: friendly.color
                                }}
                              >
                                {friendly.badge} {friendly.label}
                              </span>
                            ) : (
                              <select
                                value={
                                  FRIENDLY_TYPE_OPTIONS.some((o) => o.value === f.type)
                                    ? f.type
                                    : f.type === 'abap.numc' || f.type === 'abap.dec' || f.type === 'abap.int8'
                                      ? 'abap.int4'
                                      : 'abap.char'
                                }
                                onChange={(e) => handleInlineTypeChange(f, e.target.value)}
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #E2E8F0',
                                  backgroundColor: friendly.bg,
                                  color: friendly.color,
                                  fontSize: '12px',
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                              >
                                {FRIENDLY_TYPE_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.badge} {opt.label}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>

                          <td style={{ padding: '9px 10px' }}>
                            <input
                              type="number"
                              min={1}
                              max={500}
                              defaultValue={f.length || inferStandardSapLength(f.name, f.type)}
                              onBlur={(e) => {
                                const val = parseInt(e.target.value, 10);
                                if (val && val !== f.length) handleInlineLengthChange(f, val);
                              }}
                              style={{
                                width: '58px',
                                padding: '4px 6px',
                                borderRadius: '5px',
                                border: '1px solid #E2E8F0',
                                fontSize: '12px',
                                color: '#334155'
                              }}
                            />
                          </td>

                          <td style={{ padding: '9px 10px', textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              checked={Boolean(f.isMandatory)}
                              onChange={() => handleToggleMandatory(f)}
                              aria-label={`Required ${f.label || f.name}`}
                              style={{ width: '15px', height: '15px', cursor: 'pointer', accentColor: '#0066FF' }}
                            />
                          </td>

                          <td style={{ padding: '9px 10px', textAlign: 'right' }}>
                            <button
                              type="button"
                              onClick={() => handleDeleteField(f.fieldId)}
                              title="Remove field"
                              style={{
                                background: 'none',
                                border: 'none',
                                color: '#94A3B8',
                                cursor: 'pointer',
                                padding: '4px'
                              }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Technical Types & System Fields Toggle */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setShowTechnicalDetails((v) => !v)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    background: 'none',
                    border: 'none',
                    color: '#64748B',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: 0
                  }}
                >
                  {showTechnicalDetails ? <EyeOff size={13} /> : <Eye size={13} />}
                  <span>
                    {showTechnicalDetails ? 'Hide' : 'Show'} Technical ABAP Types
                    {hiddenSystemCount > 0 ? ` & ${hiddenSystemCount} System Audit Fields` : ''}
                  </span>
                </button>
              </div>
            </>
          ) : (
            <div style={{ padding: '48px 24px', textAlign: 'center', color: '#94A3B8' }}>
              {isLoading ? 'Analyzing discovery & preparing fields...' : 'Create a Main Table above to begin.'}
            </div>
          )}
        </div>

        {/* Right: Live Mini App Preview */}
        <div
          style={{
            background: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            padding: '18px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>Live App Preview</span>
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#0369A1', backgroundColor: '#EFF6FF', padding: '2px 8px', borderRadius: '999px' }}>
              {selectedEntity?.entityType === 'CHILD' ? 'Line Items Table' : 'Fiori Form'}
            </span>
          </div>

          {selectedEntity ? (
            selectedEntity.entityType === 'CHILD' ? (
              <div style={{ border: '1px solid #E2E8F0', borderRadius: '8px', overflowX: 'auto' }}>
                <div style={{ padding: '8px 10px', backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                  {selectedEntity.businessName || selectedEntity.name}
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
                  <thead>
                    <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569' }}>
                      {visibleFields.slice(0, 5).map((f) => (
                        <th key={f.fieldId || f.name} style={{ padding: '6px 8px', textAlign: 'left', whiteSpace: 'nowrap' }}>
                          {f.label || toHumanLabel(f.name)}
                          {f.isMandatory && <span style={{ color: '#DC2626' }}> *</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      {visibleFields.slice(0, 5).map((f) => (
                        <td key={f.fieldId || f.name} style={{ padding: '8px', color: '#94A3B8', borderBottom: '1px solid #F1F5F9' }}>
                          Sample
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <div
                style={{
                  border: '1px solid #E2E8F0',
                  borderRadius: '8px',
                  padding: '12px',
                  backgroundColor: '#F8FAFC',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}
              >
                <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#1E293B', borderBottom: '1px solid #E2E8F0', paddingBottom: '6px' }}>
                  {selectedEntity.businessName || selectedEntity.name}
                </div>
                {visibleFields.filter((f) => f.type !== 'abap.cuky' && f.type !== 'abap.unit').slice(0, 8).map((f) => {
                  const isDate = f.type === 'abap.dats';
                  const isTime = f.type === 'abap.tims';
                  const isBool = f.type === 'abap.boolean' || f.type === 'abap_bool';
                  const isAmount = f.type === 'abap.curr';
                  const isQty = f.type === 'abap.quan';

                  return (
                    <div key={f.fieldId || f.name} style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                      <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#334155' }}>
                        {f.label || toHumanLabel(f.name)}
                        {f.isMandatory && <span style={{ color: '#DC2626' }}> *</span>}
                      </span>
                      {isBool ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#64748B' }}>
                          <input type="checkbox" readOnly checked={false} /> <span>Yes</span>
                        </div>
                      ) : (
                        <div
                          style={{
                            padding: '6px 9px',
                            borderRadius: '5px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#FFFFFF',
                            fontSize: '11.5px',
                            color: '#94A3B8',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between'
                          }}
                        >
                          <span>
                            {isDate
                              ? 'YYYY-MM-DD'
                              : isTime
                                ? 'HH:MM:SS'
                                : isAmount
                                  ? '0.00'
                                  : isQty
                                    ? '0'
                                    : `Enter ${f.label || f.name}...`}
                          </span>
                          {isDate && <Calendar size={12} color="#64748B" />}
                          {isTime && <Clock size={12} color="#64748B" />}
                          {isAmount && <span style={{ fontSize: '10.5px', fontWeight: 600, color: '#475569' }}>{f.cukyField || 'INR'}</span>}
                          {isQty && <span style={{ fontSize: '10.5px', fontWeight: 600, color: '#475569' }}>{f.unitField || 'EA'}</span>}
                        </div>
                      )}
                    </div>
                  );
                })}
                {visibleFields.length > 8 && (
                  <div style={{ fontSize: '11px', color: '#64748B', textAlign: 'center' }}>
                    + {visibleFields.length - 8} more field(s) in form
                  </div>
                )}
              </div>
            )
          ) : (
            <div style={{ padding: '24px', textAlign: 'center', color: '#94A3B8', fontSize: '12.5px' }}>
              Preview will appear once fields are loaded.
            </div>
          )}
        </div>
      </div>

      {/* Modal: Add Entity */}
      {entityModalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: '10px', padding: '22px', width: '420px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontWeight: 700, fontSize: '16px', color: '#0F172A' }}>Add Table / Entity</div>
            <input
              type="text"
              placeholder="Table Name (e.g. GatePass)"
              value={newEntity.name}
              onChange={(e) => setNewEntity({ ...newEntity, name: e.target.value })}
              style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
            />
            <select
              value={newEntity.entityType}
              onChange={(e) => setNewEntity({ ...newEntity, entityType: e.target.value as any })}
              style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
            >
              <option value="ROOT">Main Table (Header)</option>
              <option value="CHILD">Line Items Table (Child)</option>
              <option value="REFERENCE">Lookup / Master Data</option>
            </select>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
              <button onClick={() => setEntityModalOpen(false)} style={{ padding: '7px 14px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer' }}>
                Cancel
              </button>
              <button onClick={handleCreateEntity} style={{ padding: '7px 16px', background: '#0066FF', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 600, cursor: 'pointer' }}>
                Create Table
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Field (Customer-friendly + Auto-Link) */}
      {fieldModalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: '10px', padding: '22px', width: '460px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontWeight: 700, fontSize: '16px', color: '#0F172A' }}>
              Add Field to {selectedEntity?.businessName || selectedEntity?.name}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>Field Label</label>
                <input
                  type="text"
                  placeholder="e.g. Vehicle Number"
                  value={newField.label || ''}
                  onChange={(e) => {
                    const lbl = e.target.value;
                    setNewField({
                      ...newField,
                      label: lbl,
                      length: inferStandardSapLength(lbl, newField.type || 'abap.char')
                    });
                  }}
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>Technical Name (Optional)</label>
                <input
                  type="text"
                  placeholder="Auto-generated"
                  value={newField.name || ''}
                  onChange={(e) => setNewField({ ...newField, name: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>Data Type</label>
                <select
                  value={newField.type || 'abap.char'}
                  onChange={(e) => {
                    const t = e.target.value;
                    setNewField({
                      ...newField,
                      type: t,
                      length: inferStandardSapLength(newField.label || newField.name || '', t)
                    });
                  }}
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
                >
                  {FRIENDLY_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.badge} {opt.label}
                    </option>
                  ))}
                  {showTechnicalDetails &&
                    ABAP_TYPES.filter((t) => !FRIENDLY_TYPE_OPTIONS.some((o) => o.value === t)).map((t) => (
                      <option key={t} value={t}>
                        {ABAP_TYPE_LABELS[t] || t}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>Size</label>
                <input
                  type="number"
                  value={newField.length || ''}
                  onChange={(e) => setNewField({ ...newField, length: parseInt(e.target.value, 10) || undefined })}
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
                />
              </div>
            </div>

            {(newField.type === 'abap.curr' || newField.type === 'abap.quan') && (
              <div style={{ fontSize: '12px', color: '#0369A1', backgroundColor: '#EFF6FF', padding: '7px 10px', borderRadius: '6px' }}>
                ✓ {newField.type === 'abap.curr' ? 'Currency (abap.cuky)' : 'Unit of Measure (abap.unit)'} will be auto-linked.
              </div>
            )}

            <div>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: '#475569', marginBottom: '4px' }}>
                Dropdown / SAP Lookup (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. I_PlantStdVH or Fixed Values"
                value={newField.valueHelp || ''}
                onChange={(e) => setNewField({ ...newField, valueHelp: e.target.value })}
                style={{ width: '100%', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '13px' }}
              />
            </div>

            <div style={{ display: 'flex', gap: '18px' }}>
              <label style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(newField.isMandatory)}
                  onChange={(e) => setNewField({ ...newField, isMandatory: e.target.checked })}
                />
                Required Field
              </label>
              <label style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(newField.isKey)}
                  onChange={(e) => setNewField({ ...newField, isKey: e.target.checked, semanticRole: e.target.checked ? 'KEY' : 'GENERAL' })}
                />
                Key Field
              </label>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
              <button onClick={() => setFieldModalOpen(false)} style={{ padding: '7px 14px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer' }}>
                Cancel
              </button>
              <button onClick={handleAddField} style={{ padding: '7px 16px', background: '#0066FF', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 600, cursor: 'pointer' }}>
                Add Field
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Relationship */}
      {relModalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: '8px', padding: '24px', width: '460px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontWeight: 600, fontSize: '16px' }}>Establish Relationship</div>
            <input
              type="text"
              placeholder="Relationship Name (e.g. _Item, _Customer)"
              value={newRel.name}
              onChange={(e) => setNewRel({ ...newRel, name: e.target.value })}
              style={{ padding: '8px', border: '1px solid #cbd5e1', borderRadius: '4px' }}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <select
                value={newRel.relationshipType}
                onChange={(e) => setNewRel({ ...newRel, relationshipType: e.target.value as any })}
                style={{ padding: '8px', border: '1px solid #cbd5e1', borderRadius: '4px' }}
              >
                <option value="COMPOSITION">COMPOSITION (Parent-Child)</option>
                <option value="ASSOCIATION">ASSOCIATION (Reference)</option>
              </select>
              <select
                value={newRel.cardinality}
                onChange={(e) => setNewRel({ ...newRel, cardinality: e.target.value as any })}
                style={{ padding: '8px', border: '1px solid #cbd5e1', borderRadius: '4px' }}
              >
                <option value="[0..*]">[0..*] (Zero to Many)</option>
                <option value="[1..*]">[1..*] (One to Many)</option>
                <option value="[0..1]">[0..1] (Zero or One)</option>
                <option value="[1..1]">[1..1] (Exactly One)</option>
              </select>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <select
                value={newRel.sourceEntityId}
                onChange={(e) => setNewRel({ ...newRel, sourceEntityId: e.target.value })}
                style={{ padding: '8px', border: '1px solid #cbd5e1', borderRadius: '4px' }}
              >
                <option value="">Source Entity</option>
                {(dataModel.entities || []).map((e) => (
                  <option key={e.entityId} value={e.entityId}>{e.name}</option>
                ))}
              </select>
              <select
                value={newRel.targetEntityId}
                onChange={(e) => setNewRel({ ...newRel, targetEntityId: e.target.value })}
                style={{ padding: '8px', border: '1px solid #cbd5e1', borderRadius: '4px' }}
              >
                <option value="">Target Entity</option>
                {(dataModel.entities || []).map((e) => (
                  <option key={e.entityId} value={e.entityId}>{e.name}</option>
                ))}
              </select>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '10px' }}>
              <button onClick={() => setRelModalOpen(false)} style={{ padding: '6px 12px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '4px' }}>
                Cancel
              </button>
              <button onClick={handleAddRelationship} style={{ padding: '6px 14px', background: '#0284c7', color: '#fff', border: 'none', borderRadius: '4px', fontWeight: 600 }}>
                Establish Relationship
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Browse SAP Standard CDS Registry */}
      {cdsModalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: '8px', padding: '24px', width: '560px', maxHeight: '80vh', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div style={{ fontWeight: 600, fontSize: '16px' }}>Browse Standard Released SAP CDS Views</div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="text"
                placeholder="Search (e.g. PurchaseOrder, Supplier, I_Customer)..."
                value={cdsSearch}
                onChange={(e) => setCdsSearch(e.target.value)}
                style={{ flex: 1, padding: '8px', border: '1px solid #cbd5e1', borderRadius: '4px' }}
              />
              <button onClick={handleSearchCds} style={{ padding: '8px 16px', background: '#0284c7', color: '#fff', border: 'none', borderRadius: '4px', fontWeight: 600 }}>
                <Search size={14} />
              </button>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {cdsResults.map((v) => (
                <div
                  key={v.technicalName}
                  style={{ padding: '10px', border: '1px solid #e2e8f0', borderRadius: '6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                >
                  <div>
                    <span style={{ fontWeight: 600, fontSize: '13px', color: '#0284c7' }}>{v.technicalName}</span>
                    <div style={{ fontSize: '11px', color: '#475569' }}>{v.businessDescription}</div>
                  </div>
                  <button
                    onClick={() => handleAddCdsView(v)}
                    style={{ padding: '4px 10px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '4px', fontSize: '12px', cursor: 'pointer' }}
                  >
                    + Add
                  </button>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button onClick={() => setCdsModalOpen(false)} style={{ padding: '6px 12px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '4px' }}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Suggest Data Model */}
      {suggestModalOpen && suggestedModel && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '24px' }}>
          <div style={{ background: '#fff', borderRadius: '10px', width: '760px', maxWidth: '100%', maxHeight: '85vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div style={{ padding: '18px 22px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontWeight: 700, fontSize: '16px', color: '#0F172A' }}>Suggested Data Model</div>
              <button onClick={() => setSuggestModalOpen(false)} style={{ background: 'none', border: 'none', fontSize: '18px', cursor: 'pointer' }}>✕</button>
            </div>
            <div style={{ padding: '18px 22px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {suggestedModel.variants && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                  {(['MASTER_DETAIL', 'FLAT_OBJECT', 'ANALYTICAL'] as const).map((pattern) => (
                    <button
                      key={pattern}
                      type="button"
                      onClick={() => setSelectedArchetypePattern(pattern)}
                      style={{
                        padding: '10px',
                        borderRadius: '8px',
                        border: selectedArchetypePattern === pattern ? '2px solid #0066FF' : '1px solid #CBD5E1',
                        background: selectedArchetypePattern === pattern ? '#EFF6FF' : '#FFFFFF',
                        fontWeight: 600,
                        fontSize: '12.5px',
                        cursor: 'pointer'
                      }}
                    >
                      {pattern === 'MASTER_DETAIL' ? 'Master-Detail' : pattern === 'FLAT_OBJECT' ? 'Single Form' : 'Analytical'}
                    </button>
                  ))}
                </div>
              )}
              {(getActiveModelForPattern()?.entities || []).map((ent: any, idx: number) => (
                <div key={idx} style={{ padding: '12px', border: '1px solid #E2E8F0', borderRadius: '8px' }}>
                  <div style={{ fontWeight: 700, fontSize: '13.5px', marginBottom: '4px' }}>
                    {ent.businessName || ent.name} ({ent.entityType})
                  </div>
                  <div style={{ fontSize: '12px', color: '#64748B' }}>
                    {(ent.fields || []).filter((f: any) => !isSystemOrAuditField(f)).map((f: any) => f.label || f.name).join(', ')}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ padding: '14px 22px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button onClick={() => setSuggestModalOpen(false)} style={{ padding: '8px 14px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '6px' }}>Cancel</button>
              <button onClick={handleApplySuggestion} style={{ padding: '8px 16px', background: '#0066FF', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 600, cursor: 'pointer' }}>
                Apply Suggested Model
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live S21 OData $metadata Import Modal */}
      {s21ImportOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }}>
          <div style={{ background: '#fff', borderRadius: '10px', width: '680px', maxWidth: '100%', maxHeight: '85vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>Import Schema from Live S21 OData</h3>
                <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#64748B' }}>Search live S21 Gateway services and import EntityTypes.</p>
              </div>
              <button type="button" onClick={() => setS21ImportOpen(false)} style={{ background: 'none', border: 'none', fontSize: '18px', cursor: 'pointer' }}>✕</button>
            </div>
            <div style={{ padding: '14px 20px', borderBottom: '1px solid #F1F5F9', display: 'flex', gap: '8px' }}>
              <input
                type="text"
                value={s21Search}
                onChange={(e) => setS21Search(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleSearchS21Services(); }}
                placeholder="Search S21 OData services..."
                style={{ flex: 1, padding: '8px 10px', border: '1px solid #CBD5E1', borderRadius: '6px', fontSize: '13px' }}
              />
              <button
                type="button"
                onClick={() => handleSearchS21Services()}
                disabled={s21Loading}
                style={{ padding: '8px 16px', background: '#0066FF', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 600, cursor: 'pointer' }}
              >
                {s21Loading ? 'Searching...' : 'Search'}
              </button>
            </div>
            <div style={{ padding: '14px 20px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {s21MatchNote && <div style={{ fontSize: '11.5px', color: '#0284C7', fontWeight: 600 }}>{s21MatchNote}</div>}
              {s21Services.map((svc: any) => (
                <div key={svc.id || svc.technicalServiceName} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', border: '1px solid #E2E8F0', borderRadius: '8px' }}>
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A' }}>{svc.technicalServiceName || svc.id}</div>
                    <div style={{ fontSize: '11.5px', color: '#64748B' }}>{svc.description || 'S21 Gateway OData Service'}</div>
                  </div>
                  <button
                    type="button"
                    disabled={s21Importing}
                    onClick={() => handleImportS21Metadata(svc)}
                    style={{ padding: '6px 12px', background: '#0F172A', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
                  >
                    {s21Importing ? 'Importing...' : 'Import'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Import SE11 / CSV Fields */}
      {se11ModalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }}>
          <div style={{ background: '#fff', borderRadius: '10px', width: '560px', maxWidth: '100%', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0F172A' }}>
                Import CSV / SE11 Fields ({selectedEntity?.name})
              </h3>
              <button type="button" onClick={() => setSe11ModalOpen(false)} style={{ background: 'none', border: 'none', fontSize: '16px', cursor: 'pointer' }}>✕</button>
            </div>
            <p style={{ margin: 0, fontSize: '12px', color: '#64748B' }}>
              Paste one field per line: <code>FieldName, Label, ABAPType, Length</code>
            </p>
            <textarea
              rows={7}
              value={se11Text}
              onChange={(e) => setSe11Text(e.target.value)}
              placeholder={'EmployeeID, Employee ID, abap.numc, 8, KEY\nFirstName, First Name, abap.char, 40, REQ'}
              style={{ width: '100%', padding: '10px', borderRadius: '6px', border: '1px solid #CBD5E1', fontFamily: 'monospace', fontSize: '12px' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" onClick={() => setSe11ModalOpen(false)} style={{ padding: '7px 14px', borderRadius: '6px', border: '1px solid #CBD5E1', background: '#fff', cursor: 'pointer' }}>
                Cancel
              </button>
              <button type="button" disabled={se11Importing} onClick={handleImportSe11Fields} style={{ padding: '7px 14px', borderRadius: '6px', border: 'none', background: '#0066FF', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>
                {se11Importing ? 'Importing...' : 'Import Fields'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
