# Recommended Least-Privilege Read-Only SAP User Role (Stage 0)

> [!CAUTION]
> Do **NOT** use a `SAP_ALL` technical user (such as `int_samarth`) for ongoing Fiorify discovery.  
> This document is for the **Basis / Security team** to create manually in DEV/QAS — Fiorify never modifies roles or users in SAP.

## Role Summary: `Z_FIORIFY_DISCOVERY_RO`

| Authorization Object | Field | Recommended Value | Purpose |
|---|---|---|---|
| `S_RFC` | `RFC_TYPE` | `FUGR` | Allow read-only metadata RFCs only |
| `S_RFC` | `RFC_NAME` | `SYST`, `SDIFRUNTIME`, `RPY_*` (read) | System release & DDIC metadata read |
| `S_RFC` | `ACTVT` | `16` (Execute) | Execute read-only RFCs |
| `S_ADT_RES` | `URI` | `/sap/bc/adt/vit/wb/*`, `/sap/bc/adt/programs/*`, `/sap/bc/adt/ddic/*` | Read T-code, source & DDIC via ADT `GET` |
| `S_DEVELOP` | `DEVCLASS` | Allowed packages (`Z*`, `Y*`, required standard) | Restrict discovery scope |
| `S_DEVELOP` | `ACTVT` | `03` (Display ONLY) | **No** create (`01`), change (`02`), delete (`06`), or activate |
| `S_TABU_NAM` | `TABLE` | `TSTC`, `TSTCP`, `TADIR`, `TDEVC`, `DF14L`, `DD03L`, `DD04T`, `DD07L`, `DD07T`, `DD08L`, `DD05S`, `T100`, `CVERS` | Read metadata tables only (**never** business tables like `BKPF`, `BSEG`, `MSEG`, `MARA` data) |
| `S_TABU_NAM` | `ACTVT` | `03` (Display ONLY) | Read-only |
| `S_SERVICE` | `SRV_NAME` | `CATALOGSERVICE` | Check active OData services |

## Explicitly Excluded (Must NOT Be Granted)
- `SAP_ALL` / `SAP_NEW`
- `S_CTS_ADMI` / `S_TRANSPRT` (no transport requests)
- `S_DEVELOP` activities `01`, `02`, `06`, `07`, `43`
- `S_TABU_DIS` / `S_TABU_NAM` on business/application tables
- Write access to any ADT or OData endpoint
