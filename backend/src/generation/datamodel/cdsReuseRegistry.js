/**
 * Fiorify — SAP CDS Reuse Registry (GEN-04)
 *
 * Provides a curated registry of released standard SAP CDS view entities
 * for S/4HANA 2023 On-Premise, with strict provenance tracking.
 */

export const STANDARD_CDS_VIEWS = Object.freeze([
  {
    technicalName: 'I_Currency',
    businessDescription: 'Currency Master Data (ISO & SAP Currency Codes)',
    category: 'MASTER_DATA',
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'SAP_BASIS',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal. Target S21 verification pending live RFC/ADT reachability.',
    keyFields: ['Currency'],
    supportedFields: ['Currency', 'Decimals', 'CurrencyISOCode', 'AlternativeCurrencyKey'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_Country',
    businessDescription: 'Country Master Data',
    category: 'MASTER_DATA',
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'SAP_BASIS',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal. Target S21 verification pending live RFC/ADT reachability.',
    keyFields: ['Country'],
    supportedFields: ['Country', 'CountryThreeLetterISOCode', 'CountryThreeDigitISOCode', 'CountryCurrency'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_UnitOfMeasure',
    businessDescription: 'Unit of Measure Dimension & Codes',
    category: 'MASTER_DATA',
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'SAP_BASIS',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal. Target S21 verification pending live RFC/ADT reachability.',
    keyFields: ['UnitOfMeasure'],
    supportedFields: ['UnitOfMeasure', 'UnitOfMeasureISOCode', 'UnitOfMeasureCommercialName', 'UnitOfMeasureNumberOfDecimals'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_BusinessPartner',
    businessDescription: 'Business Partner General Information',
    category: 'MASTER_DATA',
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'S4CORE',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal. Target S21 verification pending live RFC/ADT reachability.',
    keyFields: ['BusinessPartner'],
    supportedFields: ['BusinessPartner', 'BusinessPartnerCategory', 'BusinessPartnerGrouping', 'FirstName', 'LastName', 'OrganizationBPName1'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_Customer',
    businessDescription: 'Customer Master Data (FI/SD)',
    category: 'MASTER_DATA',
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'S4CORE',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal. Target S21 verification pending live RFC/ADT reachability.',
    keyFields: ['Customer'],
    supportedFields: ['Customer', 'CustomerName', 'CustomerAccountGroup', 'AuthorizationGroup', 'Country', 'CityName'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_Supplier',
    businessDescription: 'Supplier / Vendor Master Data (FI/MM)',
    category: 'MASTER_DATA',
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'S4CORE',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal. Target S21 verification pending live RFC/ADT reachability.',
    keyFields: ['Supplier'],
    supportedFields: ['Supplier', 'SupplierName', 'SupplierAccountGroup', 'Country', 'CityName', 'PostingIsBlocked'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_CompanyCode',
    businessDescription: 'Company Code Organizational Unit',
    category: 'MASTER_DATA',
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'S4CORE',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal. Target S21 verification pending live RFC/ADT reachability.',
    keyFields: ['CompanyCode'],
    supportedFields: ['CompanyCode', 'CompanyCodeName', 'CityName', 'Country', 'Currency', 'Language'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_Plant',
    businessDescription: 'Plant / Logistics Facility Unit',
    category: 'MASTER_DATA',
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'S4CORE',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal. Target S21 verification pending live RFC/ADT reachability.',
    keyFields: ['Plant'],
    supportedFields: ['Plant', 'PlantName', 'ValuationArea', 'Customer', 'Supplier', 'FactoryCalendar'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_Product',
    businessDescription: 'Product / Material Master Data',
    category: 'MASTER_DATA',
    vdmLayer: 'INTERFACE',
    keyUserUsable: true,
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'S4CORE',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal.',
    keyFields: ['Product'],
    supportedFields: ['Product', 'ProductType', 'ProductGroup', 'BaseUnit', 'GrossWeight', 'NetWeight'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_CostCenter',
    businessDescription: 'Cost Center Master Data (CO)',
    category: 'MASTER_DATA',
    vdmLayer: 'INTERFACE',
    keyUserUsable: true,
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'S4CORE',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal.',
    keyFields: ['ControllingArea', 'CostCenter', 'ValidityEndDate'],
    supportedFields: ['ControllingArea', 'CostCenter', 'CostCenterName', 'CompanyCode', 'ProfitCenter', 'CostCenterResponsiblePerson'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_SalesOrder',
    businessDescription: 'Sales Order Header (SD)',
    category: 'TRANSACTIONAL',
    vdmLayer: 'INTERFACE',
    keyUserUsable: true,
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'S4CORE',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal.',
    keyFields: ['SalesOrder'],
    supportedFields: ['SalesOrder', 'SalesOrderType', 'SalesOrganization', 'DistributionChannel', 'SoldToParty', 'TotalNetAmount', 'TransactionCurrency', 'OverallSDProcessStatus'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_PurchaseOrderAPI01',
    businessDescription: 'Purchase Order Header (MM-PUR)',
    category: 'TRANSACTIONAL',
    vdmLayer: 'INTERFACE',
    keyUserUsable: true,
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'S4CORE',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal.',
    keyFields: ['PurchaseOrder'],
    supportedFields: ['PurchaseOrder', 'PurchaseOrderType', 'CompanyCode', 'PurchasingOrganization', 'PurchasingGroup', 'Supplier', 'DocumentCurrency', 'PurchasingProcessingStatus'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  },
  {
    technicalName: 'I_JournalEntry',
    businessDescription: 'Accounting Document Header (FI)',
    category: 'TRANSACTIONAL',
    vdmLayer: 'INTERFACE',
    keyUserUsable: true,
    sourceSystem: 'S/4HANA Standard',
    sourceRelease: 'SAP S/4HANA 2023',
    softwareComponent: 'S4CORE',
    releaseContract: 'C1',
    documentedReleaseContract: 'C1',
    availabilityStatus: 'OFFICIAL_DOCUMENTATION',
    targetVerificationStatus: 'PENDING_S21_LIVE_CONNECTIVITY',
    isLiveVerified: false,
    verificationNote: 'Standard CDS View documented in SAP S/4HANA 2023 Help Portal.',
    keyFields: ['CompanyCode', 'FiscalYear', 'AccountingDocument'],
    supportedFields: ['CompanyCode', 'FiscalYear', 'AccountingDocument', 'AccountingDocumentType', 'PostingDate', 'DocumentDate', 'AccountingDocumentStatus'],
    provenance: 'OFFICIAL_SAP_DOCUMENTATION'
  }
]);

export class CdsReuseRegistry {
  constructor(entries = STANDARD_CDS_VIEWS) {
    this.entries = [...entries];
  }

  /**
   * Searches standard CDS views by technical name, description, or category.
   */
  search(query = '', category = null) {
    let results = this.entries;

    if (category) {
      results = results.filter((e) => e.category === category);
    }

    if (query && typeof query === 'string' && query.trim()) {
      const term = query.trim().toUpperCase();
      results = results.filter((e) =>
        e.technicalName.toUpperCase().includes(term) ||
        e.businessDescription.toUpperCase().includes(term) ||
        e.keyFields.some((k) => k.toUpperCase().includes(term))
      );
    }

    return results.map((e) => ({
      ...e,
      cdsViewName: e.technicalName,
      name: e.technicalName
    }));
  }

  /**
   * Retrieves a CDS view definition by exact technical name.
   */
  getByName(technicalName) {
    if (!technicalName) return null;
    return this.entries.find((e) => e.technicalName.toUpperCase() === technicalName.toUpperCase().trim()) || null;
  }

  /**
   * Evaluates whether a list of SAP CDS views satisfies C1 Clean Core / Key User release rules.
   */
  evaluateReuseFit(viewNames = [], targetEnvironment = 'ON_PREMISE') {
    const uniqueNames = [...new Set((viewNames || []).map((v) => String(v || '').trim()).filter(Boolean))];
    const warnings = [];
    const matched = [];
    let allC1Released = true;
    let keyUserAllowed = true;

    for (const name of uniqueNames) {
      const upper = name.toUpperCase();
      if (upper.startsWith('P_')) {
        allC1Released = false;
        keyUserAllowed = false;
        warnings.push(`"${name}" is a Private (P_) SAP internal view and must not be used.`);
        continue;
      }
      if (upper.startsWith('C_') && /Q\d*$/i.test(upper)) {
        keyUserAllowed = false;
        warnings.push(`"${name}" is an Analytical Query (C_*Q*); use its underlying I_ Cube as data source instead.`);
      }
      const entry = this.getByName(name);
      if (!entry) {
        allC1Released = false;
        if (targetEnvironment === 'PUBLIC_CLOUD') keyUserAllowed = false;
        warnings.push(`"${name}" is not verified as C1-released in FioriX CDS Reuse Registry; check View Browser release status.`);
      } else {
        matched.push({ technicalName: entry.technicalName, releaseContract: entry.releaseContract, category: entry.category });
        if (entry.releaseContract !== 'C1') {
          allC1Released = false;
          keyUserAllowed = false;
          warnings.push(`"${entry.technicalName}" has release contract "${entry.releaseContract}" (not C1).`);
        }
      }
    }

    return {
      evaluatedViews: uniqueNames,
      matched,
      allC1Released,
      keyUserAllowed,
      warnings
    };
  }
}

export const defaultCdsReuseRegistry = new CdsReuseRegistry();
