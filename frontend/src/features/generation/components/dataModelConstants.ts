export const ABAP_TYPES = [
  'abap.char',
  'abap.numc',
  'abap.int4',
  'abap.int8',
  'abap.dec',
  'abap.curr',
  'abap.quan',
  'abap.cuky',
  'abap.unit',
  'abap.dats',
  'abap.tims',
  'abap.utclong',
  'abap.boolean',
  'sysuuid_x16'
];

export const ABAP_TYPE_LABELS: Record<string, string> = {
  'abap.char': 'Text (abap.char)',
  'abap.numc': 'Numeric Code (abap.numc)',
  'abap.int4': 'Integer (abap.int4)',
  'abap.int8': 'Big Integer (abap.int8)',
  'abap.dec': 'Decimal (abap.dec)',
  'abap.curr': 'Currency Amount (abap.curr)',
  'abap.quan': 'Quantity (abap.quan)',
  'abap.cuky': 'Currency Key (abap.cuky)',
  'abap.unit': 'Unit of Measure (abap.unit)',
  'abap.dats': 'Date (abap.dats)',
  'abap.tims': 'Time (abap.tims)',
  'abap.utclong': 'Timestamp (abap.utclong)',
  'abap.boolean': 'Boolean (abap.boolean)',
  'sysuuid_x16': 'UUID Key (sysuuid_x16)'
};

export const SEMANTIC_ROLES = [
  'GENERAL',
  'KEY',
  'PARENT_KEY',
  'DOCUMENT_NUMBER',
  'ITEM_NUMBER',
  'CODE',
  'AMOUNT',
  'QUANTITY',
  'CURRENCY_CODE',
  'UNIT_CODE',
  'STATUS',
  'DESCRIPTION'
];
