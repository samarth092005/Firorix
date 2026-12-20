#!/usr/bin/env node
// Generates realistic, rule-consistent mock data for ZMM_STOCK_ADJ covering all 6 entities and 6 value helps.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const rootDir = process.argv[2] || "vertical-slice/ZMM_STOCK_ADJ";
const bp = JSON.parse(readFileSync(join(rootDir, "contract", "zmm_stock_adj.blueprint.json"), "utf8"));
const dataDir = join(rootDir, "app", "webapp", "localService", "mainService", "data");
mkdirSync(dataDir, { recursive: true });

// Deterministic UUIDv4-style generator
const detUuid = (seed) => {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const statusMap = {
  "01": { text: "In Preparation", crit: 0 },
  "02": { text: "Submitted", crit: 2 },
  "03": { text: "Approved", crit: 5 },
  "04": { text: "Posted", crit: 3 },
  "05": { text: "Rejected", crit: 1 },
  "06": { text: "Cancelled", crit: 0 },
  "07": { text: "Reversed", crit: 1 },
};

const reasonMap = {
  CNT: "Count Difference",
  DMG: "Damaged Stock",
  EXP: "Expired Stock",
  LOST: "Missing Stock",
  FND: "Found Stock",
  UOM: "Unit of Measure Error",
};

const plants = [
  { Plant: "1010", PlantName: "Mumbai Plant" },
  { Plant: "1710", PlantName: "Pune Distribution" },
  { Plant: "2010", PlantName: "Bangalore Hub" },
];

const slocs = [
  { Plant: "1010", StorageLocation: "101A", StorageLocationName: "Main Warehouse" },
  { Plant: "1010", StorageLocation: "101B", StorageLocationName: "Bulk Storage" },
  { Plant: "1710", StorageLocation: "171A", StorageLocationName: "Finished Goods" },
  { Plant: "1710", StorageLocation: "171B", StorageLocationName: "Returns Area" },
  { Plant: "2010", StorageLocation: "201A", StorageLocationName: "Cold Storage" },
  { Plant: "2010", StorageLocation: "201B", StorageLocationName: "Staging Bin" },
];

const materials = [
  { Material: "MAT-1001", MaterialName: "Precision Bearing 6205", BaseUnit: "PC", price: 120.0, priceUnit: 1, book: 100, batch: false },
  { Material: "MAT-1002", MaterialName: "Hydraulic Valve HV-40", BaseUnit: "PC", price: 450.0, priceUnit: 1, book: 50, batch: true },
  { Material: "MAT-1003", MaterialName: "Industrial Lubricant L20", BaseUnit: "L", price: 35.0, priceUnit: 1, book: 200, batch: true },
  { Material: "MAT-1004", MaterialName: "Stainless Bolt M12", BaseUnit: "PC", price: 2.5, priceUnit: 1, book: 1000, batch: false },
  { Material: "MAT-1005", MaterialName: "Servo Motor Drive 2kW", BaseUnit: "PC", price: 1850.0, priceUnit: 1, book: 20, batch: false },
  { Material: "MAT-1006", MaterialName: "Copper Cable Coil 50m", BaseUnit: "ROL", price: 210.0, priceUnit: 1, book: 40, batch: false },
];

const batches = [
  { Material: "MAT-1002", Batch: "B202601" },
  { Material: "MAT-1002", Batch: "B202602" },
  { Material: "MAT-1003", Batch: "L2601A" },
  { Material: "MAT-1003", Batch: "L2602B" },
];

const reasonVH = bp.codeLists.find((c) => c.id === "AdjustmentReason").values.map((v) => ({
  AdjustmentReason: v.code,
  AdjustmentReasonText: v.text,
}));

const statusVH = bp.codeLists.find((c) => c.id === "AdjustmentStatus").values.map((v) => ({
  AdjustmentStatus: v.code,
  AdjustmentStatusText: v.text,
}));

const writeJson = (name, rows) => {
  writeFileSync(join(dataDir, `${name}.json`), JSON.stringify(rows, null, 2) + "\n", "utf8");
};

writeJson("PlantVH", plants);
writeJson("StorageLocationVH", slocs);
writeJson("MaterialVH", materials.map(({ Material, MaterialName, BaseUnit }) => ({ Material, MaterialName, BaseUnit })));
writeJson("BatchVH", batches);
writeJson("ReasonVH", reasonVH);
writeJson("StatusVH", statusVH);

const diffCrit = (val, qty) => {
  if (qty !== undefined && Number(qty) === 0) return 3;
  const a = Math.abs(Number(val));
  if (a === 0) return 0;
  if (a < 1000) return 2;
  return 1;
};

const hdrCrit = (val) => {
  const a = Math.abs(Number(val));
  if (a === 0) return 0;
  if (a < 1000) return 2;
  return 1;
};

const entityControlFor = (status) => ({
  Updatable: ["01", "05"].includes(status),
  Deletable: ["01"].includes(status),
});

const opControlFor = (status) => ({
  Submit: ["01", "05"].includes(status),
  Approve: ["02"].includes(status),
  Reject: ["02"].includes(status),
  PostAdjustment: ["03"].includes(status),
  ReversePosting: ["04"].includes(status),
  CancelAdjustment: ["01", "05"].includes(status),
});

const headers = [];
const items = [];
const countRounds = [];
const statusLogs = [];
const notes = [];
const attachments = [];

// 24 rich headers covering all 7 statuses evenly
const statusPlan = [
  "01", "01", "01", "01", "05", "05",         // InProgress (6)
  "02", "02", "02", "02", "02",               // ForApproval (5)
  "03", "03", "03", "03",                     // ReadyToPost (4)
  "04", "04", "04", "04", "04",               // Posted (5)
  "06", "06",                                 // Cancelled (2)
  "07", "07",                                 // Reversed (2)
];

const descriptions = [
  "Annual cycle count aisle A",
  "Damaged pallet recount",
  "Quarter-end stock reconciliation",
  "Cold room batch audit",
  "Bin mismatch correction",
  "Returns area physical check",
  "High-value servo verification",
  "Lubricant expiry inspection",
  "Fastener bulk count",
  "Cable coil staging review",
];

let matDocCounter = 1;
const isoDate = (dayOffset) => {
  const d = new Date("2026-12-01T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + dayOffset);
  return d.toISOString().slice(0, 10);
};
const isoTs = (dayOffset, hour = 9) => {
  const d = new Date("2026-12-01T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + dayOffset);
  d.setUTCHours(hour, 15, 0, 0);
  return d.toISOString();
};

const reasonKeys = Object.keys(reasonMap);

for (let i = 0; i < 24; i++) {
  const adjUuid = detUuid(`HDR-${i + 1}`);
  const adjNum = String(9000000001 + i);
  const status = statusPlan[i];
  const sloc = slocs[i % slocs.length];
  const plant = plants.find((p) => p.Plant === sloc.Plant);
  const reason = reasonKeys[i % reasonKeys.length];
  const day = i % 16;
  const docDate = isoDate(day);
  const postDate = isoDate(day + 1);
  const createdAt = isoTs(day, 8);
  const lastChangedAt = isoTs(day + 1, 14);

  const numItems = i % 3 === 0 ? 4 : 3;
  let totalDiff = 0;

  for (let j = 0; j < numItems; j++) {
    const mat = materials[(i + j) % materials.length];
    const itemUuid = detUuid(`ITEM-${i + 1}-${j + 1}`);
    const itemNum = String((j + 1) * 10).padStart(4, "0");
    const batch = mat.batch ? batches.find((b) => b.Material === mat.Material)?.Batch || "" : "";

    // Guarantee gain, loss, and zero difference examples
    let delta = 0;
    if (j === 0) delta = -2;
    else if (j === 1) delta = i % 2 === 0 ? 3 : -1;
    else if (j === 2) delta = i % 4 === 0 ? 0 : 1;
    else delta = -4;

    const bookQty = mat.book;
    const countedQty = Math.max(0, bookQty + delta);
    const diffQty = countedQty - bookQty;
    const diffVal = Number(((diffQty * mat.price) / mat.priceUnit).toFixed(2));
    const mvType = diffQty > 0 ? "GAI" : diffQty < 0 ? "LOS" : "";
    totalDiff += diffVal;

    // Ensure at least 2 count rounds when abs(diffVal) >= 1000 in status 02/03/04/07 (and on some others)
    const needTwoRounds = (Math.abs(diffVal) >= 1000 && ["02", "03", "04", "07"].includes(status)) || j === 0;
    const hasRounds = needTwoRounds || (i + j) % 2 === 0;
    if (hasRounds) {
      const roundCount = needTwoRounds ? 2 : 1;
      for (let r = 1; r <= roundCount; r++) {
        const rQty = r < roundCount ? countedQty + 1 : countedQty;
        countRounds.push({
          CountUUID: detUuid(`CNT-${i + 1}-${j + 1}-${r}`),
          ItemUUID: itemUuid,
          AdjustmentUUID: adjUuid,
          RoundNumber: r,
          CountedQuantity: rQty,
          BaseUnit: mat.BaseUnit,
          CountedBy: r === 1 ? "MOCK_CLERK" : "MOCK_COUNTER",
          CountedOn: isoDate(day + (r - 1)),
          CountText: r === 1 ? "Initial bin count" : "Recount verified",
          IsActiveEntity: true,
          HasActiveEntity: false,
          HasDraftEntity: false,
        });
      }
    }

    items.push({
      ItemUUID: itemUuid,
      AdjustmentUUID: adjUuid,
      ItemNumber: itemNum,
      Material: mat.Material,
      MaterialName: mat.MaterialName,
      Batch: batch,
      BookQuantity: bookQty,
      CountedQuantity: countedQty,
      DifferenceQuantity: diffQty,
      DifferenceCriticality: diffCrit(diffVal, diffQty),
      BaseUnit: mat.BaseUnit,
      ValuationPrice: mat.price,
      PriceUnit: mat.priceUnit,
      DifferenceValue: diffVal,
      Currency: "INR",
      MovementType: mvType,
      HasCountRounds: hasRounds,
      ItemText: `Check ${mat.MaterialName}`,
      __FieldControl: { CountedQuantity: hasRounds ? 1 : 7 },
      IsActiveEntity: true,
      HasActiveEntity: false,
      HasDraftEntity: false,
    });
  }

  totalDiff = Number(totalDiff.toFixed(2));
  const submitted = ["02", "03", "04", "05", "07"].includes(status);
  const approved = ["03", "04", "07"].includes(status);
  const posted = ["04", "07"].includes(status);
  const reversed = status === "07";
  const matDoc = posted ? String(4900000000 + matDocCounter++) : "";
  const revDoc = reversed ? String(4900000000 + matDocCounter++) : "";

  headers.push({
    AdjustmentUUID: adjUuid,
    AdjustmentNumber: adjNum,
    AdjustmentText: descriptions[i % descriptions.length],
    Plant: plant.Plant,
    PlantName: plant.PlantName,
    StorageLocation: sloc.StorageLocation,
    StorageLocationName: sloc.StorageLocationName,
    DocumentDate: docDate,
    PostingDate: postDate,
    AdjustmentReason: reason,
    AdjustmentReasonText: reasonMap[reason],
    ReferenceDocument: `REF-${202600 + i}`,
    AdjustmentStatus: status,
    AdjustmentStatusText: statusMap[status].text,
    StatusCriticality: statusMap[status].crit,
    ItemCount: numItems,
    TotalDifferenceValue: totalDiff,
    DifferenceCriticality: hdrCrit(totalDiff),
    Currency: "INR",
    MaterialDocument: matDoc,
    MaterialDocumentYear: posted ? "2026" : "",
    ReversalDocument: revDoc,
    ReversalDocumentYear: reversed ? "2026" : "",
    SubmittedBy: submitted ? "MOCK_CLERK" : "",
    SubmittedAt: submitted ? isoTs(day, 10) : null,
    ApprovedBy: approved ? "MOCK_MANAGER" : "",
    ApprovedAt: approved ? isoTs(day, 13) : null,
    CreatedBy: "MOCK_CLERK",
    CreatedAt: createdAt,
    LastChangedBy: approved ? "MOCK_MANAGER" : "MOCK_CLERK",
    LastChangedAt: lastChangedAt,
    LocalLastChangedAt: lastChangedAt,
    __EntityControl: entityControlFor(status),
    __OperationControl: opControlFor(status),
    IsActiveEntity: true,
    HasActiveEntity: false,
    HasDraftEntity: false,
  });

  // Status history chain matching lifecycle
  const addLog = (seq, oldS, newS, by, comment, hour) => {
    statusLogs.push({
      LogUUID: detUuid(`LOG-${i + 1}-${seq}`),
      AdjustmentUUID: adjUuid,
      OldStatus: oldS,
      OldStatusText: statusMap[oldS].text,
      NewStatus: newS,
      NewStatusText: statusMap[newS].text,
      NewStatusCriticality: statusMap[newS].crit,
      LogComment: comment,
      ChangedBy: by,
      ChangedAt: isoTs(day, hour),
      IsActiveEntity: true,
      HasActiveEntity: false,
      HasDraftEntity: false,
    });
  };
  addLog(1, "01", "01", "MOCK_CLERK", "Adjustment created", 8);
  if (submitted) addLog(2, "01", "02", "MOCK_CLERK", "Submitted for manager review", 10);
  if (status === "05") addLog(3, "02", "05", "MOCK_MANAGER", "Please recount high variance item", 12);
  if (approved) addLog(3, "02", "03", "MOCK_MANAGER", "Verified and approved", 13);
  if (posted) addLog(4, "03", "04", "MOCK_CLERK", `Simulated posting ${matDoc}/2026`, 15);
  if (reversed) addLog(5, "04", "07", "MOCK_MANAGER", `Simulated reversal ${revDoc}/2026`, 17);
  if (status === "06") addLog(2, "01", "06", "MOCK_CLERK", "Cancelled as duplicate count", 11);

  notes.push({
    NoteUUID: detUuid(`NOTE-${i + 1}`),
    AdjustmentUUID: adjUuid,
    NoteText: `Warehouse note for ${adjNum}: bin seal checked before physical count.`,
    CreatedBy: "MOCK_CLERK",
    CreatedAt: isoTs(day, 9),
    IsActiveEntity: true,
    HasActiveEntity: false,
    HasDraftEntity: false,
  });
  attachments.push({
    AttachmentUUID: detUuid(`ATT-${i + 1}`),
    AdjustmentUUID: adjUuid,
    FileContent: "",
    FileName: `count_sheet_${adjNum}.pdf`,
    MimeType: "application/pdf",
    AttachmentText: `Signed count sheet ${adjNum}`,
    CreatedBy: "MOCK_CLERK",
    CreatedAt: isoTs(day, 9),
    IsActiveEntity: true,
    HasActiveEntity: false,
    HasDraftEntity: false,
  });
}

writeJson("StockAdjustment", headers);
writeJson("StockAdjustmentItem", items);
writeJson("StockAdjustmentCount", countRounds);
writeJson("StockAdjustmentStatusLog", statusLogs);
writeJson("StockAdjustmentNote", notes);
writeJson("StockAdjustmentAttachment", attachments);

console.log(
  `Mock data generated: Header=${headers.length}, Item=${items.length}, CountRound=${countRounds.length}, StatusLog=${statusLogs.length}, Note=${notes.length}, Attachment=${attachments.length}`
);
