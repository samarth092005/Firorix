/**
 * FioriX — Domain Knowledge Registry (Sprint 3A)
 *
 * Extensible, deterministic registry of enterprise SAP domain models.
 * Initial domains:
 *   - SALES_DISTRIBUTION (Sales & Distribution)
 *   - PROCUREMENT (Materials Management / Procurement)
 * Extensible via registerDomainPack() for Finance and other domains.
 */

const INITIAL_DOMAIN_PACKS = {
  SALES_DISTRIBUTION: {
    domainKey: 'SALES_DISTRIBUTION',
    domainName: 'Sales and Distribution',
    businessProcesses: ['Sales Order Management', 'Customer Order Inquiry', 'Delivery Tracking'],
    evidenceRefs: ['SAP SD Domain Reference (VBAK/VBAP/KNA1)'],
    entities: [
      {
        name: 'SalesOrder',
        role: 'PRIMARY',
        identifiers: ['SalesOrder'],
        attributes: [
          { name: 'SalesOrder', type: 'String', length: 10, isKey: true, mandatory: true, semanticRole: 'BUSINESS_KEY' },
          { name: 'SalesOrderType', type: 'String', length: 4, mandatory: true, semanticRole: 'TYPE' },
          { name: 'SoldToParty', type: 'String', length: 10, mandatory: true, semanticRole: 'CUSTOMER' },
          { name: 'SalesOrganization', type: 'String', length: 4, mandatory: true, semanticRole: 'ORG_UNIT' },
          { name: 'DistributionChannel', type: 'String', length: 2, mandatory: false, semanticRole: 'ORG_UNIT' },
          { name: 'OrderDate', type: 'Date', mandatory: true, semanticRole: 'DATE' },
          { name: 'TotalNetAmount', type: 'Decimal', precision: 15, scale: 2, mandatory: false, semanticRole: 'AMOUNT' },
          { name: 'TransactionCurrency', type: 'String', length: 5, mandatory: false, semanticRole: 'CURRENCY_CODE' },
          { name: 'OverallSDProcessStatus', type: 'String', length: 16, mandatory: true, semanticRole: 'STATUS' }
        ]
      },
      {
        name: 'SalesOrderItem',
        role: 'CHILD',
        identifiers: ['SalesOrder', 'SalesOrderItem'],
        attributes: [
          { name: 'SalesOrder', type: 'String', length: 10, isKey: true, mandatory: true, semanticRole: 'PARENT_KEY' },
          { name: 'SalesOrderItem', type: 'String', length: 6, isKey: true, mandatory: true, semanticRole: 'ITEM_NUMBER' },
          { name: 'Material', type: 'String', length: 40, mandatory: true, semanticRole: 'MATERIAL' },
          { name: 'RequestedQuantity', type: 'Decimal', precision: 13, scale: 3, mandatory: true, semanticRole: 'QUANTITY' },
          { name: 'RequestedQuantityUnit', type: 'String', length: 3, mandatory: true, semanticRole: 'UNIT_CODE' },
          { name: 'NetAmount', type: 'Decimal', precision: 15, scale: 2, mandatory: false, semanticRole: 'AMOUNT' }
        ]
      },
      {
        name: 'Customer',
        role: 'REFERENCE',
        identifiers: ['Customer'],
        attributes: [
          { name: 'Customer', type: 'String', length: 10, isKey: true, mandatory: true, semanticRole: 'BUSINESS_KEY' },
          { name: 'CustomerName', type: 'String', length: 80, mandatory: true, semanticRole: 'TEXT' }
        ]
      }
    ],
    relationships: [
      { name: 'items', from: 'SalesOrder', to: 'SalesOrderItem', type: 'COMPOSITION', cardinality: '0..*' },
      { name: 'customer', from: 'SalesOrder', to: 'Customer', type: 'ASSOCIATION', cardinality: '1..1' }
    ],
    businessRules: [
      { id: 'SD-RULE-01', description: 'SalesOrder must reference a valid SoldToParty and SalesOrganization.' },
      { id: 'SD-RULE-02', description: 'RequestedQuantity on SalesOrderItem must be positive (> 0).' }
    ],
    constraints: ['TransactionCurrency required when TotalNetAmount is present.'],
    standardCdsViews: ['I_SalesOrder', 'I_Customer', 'I_Product', 'I_Currency'],
    standardWorkflowScenarios: [
      { scenarioId: 'WS02000006', name: 'Sales Order / Credit Memo Approval (Flexible Workflow)', appName: 'Manage Workflows for Sales Orders' }
    ],
    standardAuthObjects: ['V_VBAK_VKO', 'V_VBAK_AAT']
  },

  PROCUREMENT: {
    domainKey: 'PROCUREMENT',
    domainName: 'Materials Management / Procurement',
    businessProcesses: ['Purchase Order Analysis', 'Supplier Purchasing', 'Goods Receipt Tracking'],
    evidenceRefs: ['SAP MM-PUR Domain Reference (EKKO/EKPO/LFA1)'],
    entities: [
      {
        name: 'PurchaseOrder',
        role: 'PRIMARY',
        identifiers: ['PurchaseOrder'],
        attributes: [
          { name: 'PurchaseOrder', type: 'String', length: 10, isKey: true, mandatory: true, semanticRole: 'BUSINESS_KEY' },
          { name: 'PurchaseOrderType', type: 'String', length: 4, mandatory: true, semanticRole: 'TYPE' },
          { name: 'Supplier', type: 'String', length: 10, mandatory: true, semanticRole: 'SUPPLIER' },
          { name: 'PurchasingOrganization', type: 'String', length: 4, mandatory: true, semanticRole: 'ORG_UNIT' },
          { name: 'PurchasingGroup', type: 'String', length: 3, mandatory: false, semanticRole: 'ORG_UNIT' },
          { name: 'PurchaseOrderDate', type: 'Date', mandatory: true, semanticRole: 'DATE' },
          { name: 'TotalNetOrderAmount', type: 'Decimal', precision: 15, scale: 2, mandatory: false, semanticRole: 'AMOUNT' },
          { name: 'DocumentCurrency', type: 'String', length: 5, mandatory: false, semanticRole: 'CURRENCY_CODE' },
          { name: 'PurchasingProcessingStatus', type: 'String', length: 16, mandatory: true, semanticRole: 'STATUS' }
        ]
      },
      {
        name: 'PurchaseOrderItem',
        role: 'CHILD',
        identifiers: ['PurchaseOrder', 'PurchaseOrderItem'],
        attributes: [
          { name: 'PurchaseOrder', type: 'String', length: 10, isKey: true, mandatory: true, semanticRole: 'PARENT_KEY' },
          { name: 'PurchaseOrderItem', type: 'String', length: 5, isKey: true, mandatory: true, semanticRole: 'ITEM_NUMBER' },
          { name: 'Material', type: 'String', length: 40, mandatory: true, semanticRole: 'MATERIAL' },
          { name: 'Plant', type: 'String', length: 4, mandatory: true, semanticRole: 'ORG_UNIT' },
          { name: 'OrderQuantity', type: 'Decimal', precision: 13, scale: 3, mandatory: true, semanticRole: 'QUANTITY' },
          { name: 'OrderPriceUnit', type: 'String', length: 3, mandatory: true, semanticRole: 'UNIT_CODE' },
          { name: 'NetPriceAmount', type: 'Decimal', precision: 15, scale: 2, mandatory: false, semanticRole: 'AMOUNT' }
        ]
      },
      {
        name: 'Supplier',
        role: 'REFERENCE',
        identifiers: ['Supplier'],
        attributes: [
          { name: 'Supplier', type: 'String', length: 10, isKey: true, mandatory: true, semanticRole: 'BUSINESS_KEY' },
          { name: 'SupplierName', type: 'String', length: 80, mandatory: true, semanticRole: 'TEXT' }
        ]
      }
    ],
    relationships: [
      { name: 'items', from: 'PurchaseOrder', to: 'PurchaseOrderItem', type: 'COMPOSITION', cardinality: '0..*' },
      { name: 'supplier', from: 'PurchaseOrder', to: 'Supplier', type: 'ASSOCIATION', cardinality: '1..1' }
    ],
    businessRules: [
      { id: 'MM-RULE-01', description: 'PurchaseOrder must reference a valid Supplier and PurchasingOrganization.' },
      { id: 'MM-RULE-02', description: 'OrderQuantity on PurchaseOrderItem must be positive (> 0).' }
    ],
    constraints: ['DocumentCurrency required when TotalNetOrderAmount is present.'],
    standardCdsViews: ['I_PurchaseOrderAPI01', 'I_Supplier', 'I_Plant', 'I_Product', 'I_Currency'],
    standardWorkflowScenarios: [
      { scenarioId: 'WS00800238', name: 'Manage Workflows for Purchase Orders', appName: 'Manage Workflows for Purchase Orders' },
      { scenarioId: 'WS02000458', name: 'Manage Workflows for Purchase Requisitions', appName: 'Manage Workflows for Purchase Requisitions' }
    ],
    standardAuthObjects: ['M_BEST_WRK', 'M_BEST_EKG', 'M_BEST_BSA']
  },

  FINANCIAL_ACCOUNTING: {
    domainKey: 'FINANCIAL_ACCOUNTING',
    domainName: 'Financial Accounting',
    businessProcesses: ['Journal Entry Verification', 'Supplier Invoice Approval', 'GL Posting'],
    evidenceRefs: ['SAP FI Domain Reference (BKPF/ACDOCA/RBKP)'],
    entities: [
      {
        name: 'JournalEntry',
        role: 'PRIMARY',
        identifiers: ['CompanyCode', 'FiscalYear', 'AccountingDocument'],
        attributes: [
          { name: 'CompanyCode', type: 'String', length: 4, isKey: true, mandatory: true, semanticRole: 'ORG_UNIT' },
          { name: 'FiscalYear', type: 'String', length: 4, isKey: true, mandatory: true, semanticRole: 'FISCAL_YEAR' },
          { name: 'AccountingDocument', type: 'String', length: 10, isKey: true, mandatory: true, semanticRole: 'BUSINESS_KEY' },
          { name: 'AccountingDocumentType', type: 'String', length: 2, mandatory: true, semanticRole: 'TYPE' },
          { name: 'PostingDate', type: 'Date', mandatory: true, semanticRole: 'DATE' },
          { name: 'AmountInCompanyCodeCurrency', type: 'Decimal', precision: 15, scale: 2, mandatory: false, semanticRole: 'AMOUNT' },
          { name: 'CompanyCodeCurrency', type: 'String', length: 5, mandatory: false, semanticRole: 'CURRENCY_CODE' },
          { name: 'AccountingDocumentStatus', type: 'String', length: 16, mandatory: true, semanticRole: 'STATUS' }
        ]
      }
    ],
    relationships: [],
    businessRules: [
      { id: 'FI-RULE-01', description: 'JournalEntry must balance to zero across debit and credit line items.' },
      { id: 'FI-RULE-02', description: 'CompanyCode and PostingDate must fall within an open posting period.' }
    ],
    constraints: ['CompanyCodeCurrency required when AmountInCompanyCodeCurrency is present.'],
    standardCdsViews: ['I_JournalEntry', 'I_CompanyCode', 'I_CostCenter', 'I_Currency'],
    standardWorkflowScenarios: [
      { scenarioId: 'WS02800046', name: 'Verify General Journal Entries', appName: 'Manage Workflows for Journal Entries' },
      { scenarioId: 'WS00800303', name: 'Supplier Invoice Approval', appName: 'Manage Workflows for Supplier Invoices' }
    ],
    standardAuthObjects: ['F_BKPF_BUK', 'F_BKPF_BLA']
  },

  PLANT_MAINTENANCE: {
    domainKey: 'PLANT_MAINTENANCE',
    domainName: 'Plant Maintenance',
    businessProcesses: ['Maintenance Order Processing', 'Maintenance Notification Approval'],
    evidenceRefs: ['SAP PM Domain Reference (AUFK/QMEL/EQUI)'],
    entities: [
      {
        name: 'MaintenanceOrder',
        role: 'PRIMARY',
        identifiers: ['MaintenanceOrder'],
        attributes: [
          { name: 'MaintenanceOrder', type: 'String', length: 12, isKey: true, mandatory: true, semanticRole: 'BUSINESS_KEY' },
          { name: 'MaintenanceOrderType', type: 'String', length: 4, mandatory: true, semanticRole: 'TYPE' },
          { name: 'MaintenancePlanningPlant', type: 'String', length: 4, mandatory: true, semanticRole: 'ORG_UNIT' },
          { name: 'Equipment', type: 'String', length: 18, mandatory: false, semanticRole: 'ASSET' },
          { name: 'ProcessingStatus', type: 'String', length: 16, mandatory: true, semanticRole: 'STATUS' }
        ]
      }
    ],
    relationships: [],
    businessRules: [
      { id: 'PM-RULE-01', description: 'MaintenanceOrder must specify MaintenancePlanningPlant and OrderType.' }
    ],
    constraints: [],
    standardCdsViews: ['I_Plant', 'I_CostCenter'],
    standardWorkflowScenarios: [
      { scenarioId: 'WS_PM_ORDER', name: 'Maintenance Order Approval', appName: 'Manage Workflows for Maintenance Orders' }
    ],
    standardAuthObjects: ['I_AUART', 'I_IWERK']
  }
};

export class DomainKnowledgeRegistry {
  constructor() {
    this._packs = new Map(Object.entries(INITIAL_DOMAIN_PACKS));
  }

  registerDomainPack(key, pack) {
    if (!key || !pack) throw new Error('Domain key and pack are required.');
    this._packs.set(String(key).toUpperCase(), pack);
  }

  getDomainPack(key) {
    return this._packs.get(String(key || '').toUpperCase()) || null;
  }

  listDomains() {
    return Array.from(this._packs.keys());
  }

  resolveDomainPack({ businessDomain = '', tcode = '', capabilities = [] } = {}) {
    const combined = `${businessDomain} ${tcode} ${(capabilities || []).join(' ')}`.toLowerCase();
    if (/sales|sd\b|\bva0|\bvf0|\bvl0/i.test(combined)) {
      return this.getDomainPack('SALES_DISTRIBUTION');
    }
    if (/procure|purchas|mm-pur|\bme2|\bme5|\bmiro/i.test(combined)) {
      return this.getDomainPack('PROCUREMENT');
    }
    if (/financ|account|\bfi\b|\bfb5|\bfb6|\bfb7|\bfbl|\bf-53|journal/i.test(combined)) {
      return this.getDomainPack('FINANCIAL_ACCOUNTING');
    }
    if (/maint|\bpm\b|\biw3|\biw2|\bie0/i.test(combined)) {
      return this.getDomainPack('PLANT_MAINTENANCE');
    }
    return null;
  }
}

export const defaultDomainKnowledgeRegistry = new DomainKnowledgeRegistry();
