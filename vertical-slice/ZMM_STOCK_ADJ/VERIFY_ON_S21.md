# VERIFY_ON_S21 — ZMM_STOCK_ADJ

Blueprint version `1.0.0`. Total open items: **16**.

None of the items below have been verified on live SAP system S21. Do not claim S21 compatibility until confirmed.

| ID | Blocks | Question | Assumed in mock/preview | How to check |
|---|---|---|---|---|
| V01 | `deployment` | Which S/4HANA release is S21, and which SAPUI5 version does its launchpad serve? | SAPUI5 1.120.0 is available at runtime | System > Status for the release; sap.ui.version in the launchpad browser console |
| V02 | `deployment` | What does the real ZMM_STOCK_ADJ program do: fields, checks, reasons, approval step, postings? | The process in this blueprint | SE93 for the program name, then read the source, screens and Z tables |
| V03 | `activation` | Do the value help source views exist, are they released for use, and what are their field names and text lengths? | I_PlantStdVH, I_StorageLocation, I_ProductStdVH, I_Batch | Open each view in ADT and check the API State tab |
| V04 | `posting` | Which source gives unrestricted stock per storage location and batch, and is the location EWM or WM managed? | I_MaterialStock_2; no EWM or WM | Compare the view result with MMBE for three materials |
| V05 | `posting` | Which posting and reversal API is allowed and works inside the RAP save sequence? | Stub with simulated documents | API State in ADT; post and reverse one document in a test client |
| V06 | `posting` | Which movement types post gains and losses? | Placeholders: GAI for gain, LOS for loss (deliberately not real movement types) | Existing program logic, or material documents it created |
| V07 | `posting` | Where do the valuation price, price unit and company code currency come from, including split valuation and material ledger? | One price per material and plant from mock data | Compare with MM03 accounting view for three materials |
| V08 | `deployment` | Is a custom authorization object wanted, and are activities 10, 43 and 85 permitted for it? | ZMM_STKADJ with WERKS and ACTVT | SU21 and the security team |
| V09 | `deployment` | Does the live $metadata match contract/metadata.xml (namespace, control type names, decimal scale, draft actions)? | contract/metadata.xml | Publish the binding, download $metadata, run a structural diff |
| V10 | `activation` | Does the release have the abp_* data elements, RAP draft handling and RAP large object (stream) support? | All available | Open the data elements in ADT; activate a small draft BO with one stream field |
| V11 | `activation` | Which number range object and interval should be used? | ZMMSTKADJ, interval 01, 10 digits | SNRO and the existing program |
| V12 | `posting` | How should the open posting period be checked before posting? | Left to the posting API; not enforced in the mock | Existing program logic; test with a closed period |
| V13 | `activation` | Can domain fixed values be read through a released CDS view for the status and reason texts? | Generated domains read through DDCDS_CUSTOMER_DOMAIN_VALUE_T | API State in ADT |
| V14 | `activation` | Are the generated names free, and which package, software component and transport layer apply? | Package ZMM_STOCK_ADJ | Search the resolved names in ADT |
| V15 | `nothing` | Does the service support aggregation for a list report chart? | Chart disabled | ApplySupported in the live $metadata |
| V16 | `deployment` | What are the real tolerance and recount limits, per plant and currency? | 1000 in local currency | Process owner and existing program or customizing |
