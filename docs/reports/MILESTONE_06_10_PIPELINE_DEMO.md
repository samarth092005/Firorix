# FioriX Milestone Sprint 6–10 — End-to-end pipeline demonstration

Run: 2026-12-01T18:20:06.979Z · Node v22.23.5 · duration 3 s · result **ALL STEPS PASSED**

Verification class: **LOCAL / MOCK MODE**. No SAP system, no external AI provider, no Cloud Foundry.
Transaction: custom `ZFI_VENDINV` (Vendor Invoice Approval), fictitious demo evidence in `backend/test/fixtures/evidence`.
Reproduce: `node backend/scripts/demo-pipeline.mjs <outputDir> <report.md>`

| # | Step | Result | Evidence |
|---|---|---|---|
| 1 | Provide transaction evidence and requirements | PASS | 4 files (DOCX, XLSX, CSV, PDF); 17 confirmed structured requirements |
| 2 | Produce structured findings | PASS | 37 findings via NATIVE_DOCX, NATIVE_XLSX, NATIVE_CSV, NATIVE_PDF_TEXT: PURPOSE_STATEMENT 1, ROLE 2, BUSINESS_RULE_STATEMENT 6, STATUS_VALUE 4, SCREEN 2, NAVIGATION_HINT 1, TABLE_COLUMNS 1, ACTION_CANDIDATE 3, FIELD_DEFINITION 13, SAMPLE_RECORD_SET 1, STATUS_TRANSITION_HINT 3 |
| 3 | Approve the canonical application specification | PASS | v1 approved by Bernd Business Owner on behalf of "Demo Customer AG — AP process owner"; 2 entities, 14 validations, 3 actions, 2 roles; completeness 100%; blocking issues 0 |
| 4 | Generate the application design | PASS | VendorInvoice: LIST_REPORT_OBJECT_PAGE; pages VendorInvoiceList, VendorInvoiceObjectPage, InvoiceItemObjectPage; deferred 0 |
| 5 | Generate the semantic data model | PASS | VendorInvoice(10), InvoiceItem(6); VendorInvoice→InvoiceItem COMPOSITION 0..* |
| 6 | Generate CDS source | PASS | db/schema.cds 68 lines |
| 7 | Compile CDS successfully | PASS | @sap/cds compiler 9.9.4: VALID, 0 errors |
| 8 | Generate a runnable CAP project | PASS | 17 files written to /tmp/fiorix-demo-ZFI_VENDINV |
| 9 | Start the CAP server | PASS | separate Node.js process on http://127.0.0.1:40349; mode=mock; database=sqlite db/fiorix-demo.sqlite |
| 10 | Seed realistic mock data | PASS | 5 invoices from the customer sample CSV (INV-2026-0001 DRAFT, INV-2026-0002 SUBMITTED, INV-2026-0003 APPROVED, INV-2026-0004 SUBMITTED, INV-2026-0005 REJECTED) + generated demo items |
| 11 | Perform OData operations | PASS | POST deep insert 201 (Status DRAFT); GET $expand 200; PATCH 200; GET $filter/$select 200 (2 submitted) |
| 12 | Verify business rules and validation | PASS | amount 0 → 400; future date → 400; >10,000 without cost center → 400; unsupported currency → 400; approver creates → 403; approve while DRAFT → 409; submit by clerk → 200; approve by clerk → 403; reject without reason → 400; reject with reason → 200; resubmit → 200; approve by approver → 200; approve twice → 409; final status APPROVED, note "Released for payment" |
| 13 | Verify database persistence after restart | PASS | after restart: 6 invoices; INV-DEMO-9001 status APPROVED, name "Harbor Freight Partners BV", 1 item; seeded on this start: false |
| 14 | Document generated files and limitations | PASS | generated project test suite: 23/23 passed; files: .cdsrc.json, .env.example, .gitignore, README.md, db/data/README.md, db/data/fiorix.zfi_vendinv-InvoiceItem.csv, db/data/fiorix.zfi_vendinv-VendorInvoice.csv, db/schema.cds, package.json, server.js, srv/lib/businessRules.js, srv/lib/rules.json, srv/service.cds, srv/service.js, test/fixtures.json, test/service.test.js, xs-security.json |

## Generated project

```
.cdsrc.json
.env.example
.gitignore
README.md
db/data/README.md
db/data/fiorix.zfi_vendinv-InvoiceItem.csv
db/data/fiorix.zfi_vendinv-VendorInvoice.csv
db/schema.cds
package.json
server.js
srv/lib/businessRules.js
srv/lib/rules.json
srv/service.cds
srv/service.js
test/fixtures.json
test/service.test.js
xs-security.json
```

## Limitations

- Mock mode only: the generated app uses its own SQLite database; no SAP service is involved in this scenario.
- Development authentication uses mocked users (apclerk / apapprover / viewer). Production XSUAA is configured but not exercised.
- HANA deployment is configured (CDS is HANA-compatible) but not verified.
- Screenshots were not interpreted in this run (no vision provider configured; consent-gated).
- Invoice items are generated demo values; invoices come from the customer sample CSV.
