"use strict";

// Mock server contributor for @sap-ux/ui5-middleware-fe-mockserver
// Supplies __EntityControl, __OperationControl, __FieldControl, the 6 bound actions,
// validations (inMock: true), and determinations (inMock: true) from zmm_stock_adj.blueprint.json.

const STATUS = {
  "01": { text: "In Preparation", crit: 0 },
  "02": { text: "Submitted", crit: 2 },
  "03": { text: "Approved", crit: 5 },
  "04": { text: "Posted", crit: 3 },
  "05": { text: "Rejected", crit: 1 },
  "06": { text: "Cancelled", crit: 0 },
  "07": { text: "Reversed", crit: 1 },
};

const REASONS = {
  CNT: "Count Difference",
  DMG: "Damaged Stock",
  EXP: "Expired Stock",
  LOST: "Missing Stock",
  FND: "Found Stock",
  UOM: "Unit of Measure Error",
};

const PLANTS = {
  "1010": { name: "Mumbai Plant", currency: "INR" },
  "1710": { name: "Pune Distribution", currency: "INR" },
  "2010": { name: "Bangalore Hub", currency: "INR" },
};

const SLOCS = {
  "1010:101A": "Main Warehouse",
  "1010:101B": "Bulk Storage",
  "1710:171A": "Finished Goods",
  "1710:171B": "Returns Area",
  "2010:201A": "Cold Storage",
  "2010:201B": "Staging Bin",
};

const MATERIALS = {
  "MAT-1001": { name: "Precision Bearing 6205", unit: "PC", price: 120.0, priceUnit: 1, book: 100 },
  "MAT-1002": { name: "Hydraulic Valve HV-40", unit: "PC", price: 450.0, priceUnit: 1, book: 50 },
  "MAT-1003": { name: "Industrial Lubricant L20", unit: "L", price: 35.0, priceUnit: 1, book: 200 },
  "MAT-1004": { name: "Stainless Bolt M12", unit: "PC", price: 2.5, priceUnit: 1, book: 1000 },
  "MAT-1005": { name: "Servo Motor Drive 2kW", unit: "PC", price: 1850.0, priceUnit: 1, book: 20 },
  "MAT-1006": { name: "Copper Cable Coil 50m", unit: "ROL", price: 210.0, priceUnit: 1, book: 40 },
};

let nextAdjNo = 9000000030;
let nextMatDoc = 4900000050;
let currentUser = "MOCK_CLERK";

const today = () => new Date().toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();
const uuid = () =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });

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

const headerDiffCrit = (val) => {
  const a = Math.abs(Number(val || 0));
  if (a === 0) return 0;
  if (a < 1000) return 2;
  return 1;
};

const itemDiffCrit = (val, qty) => {
  if (Number(qty || 0) === 0) return 3;
  const a = Math.abs(Number(val || 0));
  if (a === 0) return 0;
  if (a < 1000) return 2;
  return 1;
};

function enrichHeader(h) {
  const st = h.AdjustmentStatus || "01";
  const stInfo = STATUS[st] || STATUS["01"];
  h.AdjustmentStatus = st;
  h.AdjustmentStatusText = stInfo.text;
  h.StatusCriticality = stInfo.crit;
  if (h.Plant && PLANTS[h.Plant]) {
    h.PlantName = PLANTS[h.Plant].name;
    h.Currency = h.Currency || PLANTS[h.Plant].currency;
  }
  if (h.Plant && h.StorageLocation) {
    h.StorageLocationName = SLOCS[`${h.Plant}:${h.StorageLocation}`] || "";
  }
  if (h.AdjustmentReason) {
    h.AdjustmentReasonText = REASONS[h.AdjustmentReason] || "";
  }
  h.DifferenceCriticality = headerDiffCrit(h.TotalDifferenceValue);
  h.__EntityControl = entityControlFor(st);
  h.__OperationControl = opControlFor(st);
  return h;
}

async function recalcHeaderTotals(adjUuid, isActive, odataRequest) {
  const hdrIf = await this.base.getEntityInterface("StockAdjustment");
  const itemIf = await this.base.getEntityInterface("StockAdjustmentItem");
  const allItems = await itemIf.fetchEntries({ AdjustmentUUID: adjUuid, IsActiveEntity: isActive }, odataRequest);
  const sum = allItems.reduce((acc, it) => acc + Number(it.DifferenceValue || 0), 0);
  const headers = await hdrIf.fetchEntries({ AdjustmentUUID: adjUuid, IsActiveEntity: isActive }, odataRequest);
  if (headers.length) {
    await hdrIf.updateEntry(
      { AdjustmentUUID: adjUuid, IsActiveEntity: isActive },
      {
        ItemCount: allItems.length,
        TotalDifferenceValue: Number(sum.toFixed(2)),
        DifferenceCriticality: headerDiffCrit(sum),
        LastChangedAt: nowIso(),
        LocalLastChangedAt: nowIso(),
      },
      undefined,
      odataRequest
    );
  }
}

async function addStatusLog(adjUuid, oldStatus, newStatus, comment, user, odataRequest) {
  const logIf = await this.base.getEntityInterface("StockAdjustmentStatusLog");
  const oldInfo = STATUS[oldStatus] || STATUS["01"];
  const newInfo = STATUS[newStatus] || STATUS["01"];
  await logIf.addEntry(
    {
      LogUUID: uuid(),
      AdjustmentUUID: adjUuid,
      OldStatus: oldStatus,
      OldStatusText: oldInfo.text,
      NewStatus: newStatus,
      NewStatusText: newInfo.text,
      NewStatusCriticality: newInfo.crit,
      LogComment: comment || "",
      ChangedBy: user,
      ChangedAt: nowIso(),
      IsActiveEntity: true,
      HasActiveEntity: false,
      HasDraftEntity: false,
    },
    odataRequest
  );
}

function throwValidation(context, odataRequest, msgNo, message, targetField) {
  const code = `ZMM_STOCKADJ/${msgNo}`;
  if (odataRequest && typeof odataRequest.addMessage === "function") {
    odataRequest.addMessage(4, message, 4, targetField || undefined);
  }
  const err = new Error(message);
  err.statusCode = 400;
  err.messageData = { error: { code, message, target: targetField || "" } };
  throw err;
}

module.exports = {
  fetchEntries: async function (keyValues, odataRequest) {
    const entries = await this.base.fetchEntries(keyValues, odataRequest);
    return entries.map((e) => enrichHeader({ ...e }));
  },

  getReferentialConstraints: undefined,

  onBeforeEntryCreation: async function (data, odataRequest) {
    data.AdjustmentStatus = data.AdjustmentStatus || "01";
    data.DocumentDate = data.DocumentDate || today();
    data.PostingDate = data.PostingDate || today();
    data.Currency = data.Currency || "INR";
    data.ItemCount = data.ItemCount ?? 0;
    data.TotalDifferenceValue = data.TotalDifferenceValue ?? 0;
    data.CreatedBy = data.CreatedBy || currentUser;
    data.CreatedAt = data.CreatedAt || nowIso();
    data.LastChangedBy = currentUser;
    data.LastChangedAt = nowIso();
    data.LocalLastChangedAt = nowIso();
    enrichHeader(data);
    return data;
  },

  updateEntry: async function (keyValues, patchData, parameters, odataRequest) {
    if (patchData.Plant && PLANTS[patchData.Plant]) {
      patchData.PlantName = PLANTS[patchData.Plant].name;
      patchData.Currency = PLANTS[patchData.Plant].currency;
    }
    if (patchData.AdjustmentReason && REASONS[patchData.AdjustmentReason]) {
      patchData.AdjustmentReasonText = REASONS[patchData.AdjustmentReason];
    }
    patchData.LastChangedBy = currentUser;
    patchData.LastChangedAt = nowIso();
    patchData.LocalLastChangedAt = nowIso();
    const cur = (await this.base.fetchEntries(keyValues, odataRequest))[0] || {};
    await this.base.updateEntry(keyValues, patchData, parameters, odataRequest);
    return enrichHeader({ ...cur, ...patchData });
  },

  executeAction: async function (actionDefinition, actionData, keys, odataRequest) {
    const actionName = actionDefinition.name;

    // Draft Activate: validate mandatory header fields (msg 001) & assign number if new
    if (actionName === "Activate") {
      const entries = await this.base.fetchEntries(keys, odataRequest);
      const draft = entries[0];
      if (draft) {
        const requiredFields = [
          ["Plant", "Plant"],
          ["StorageLocation", "Storage Location"],
          ["DocumentDate", "Document Date"],
          ["PostingDate", "Posting Date"],
          ["AdjustmentReason", "Reason"],
        ];
        const missing = requiredFields.filter(([k]) => !draft[k] || String(draft[k]).trim() === "");
        if (missing.length) {
          const [firstField, firstLabel] = missing[0];
          throwValidation(
            this,
            odataRequest,
            "001",
            `Enter a value for ${firstLabel}`,
            firstField
          );
        }
        if (!SLOCS[`${draft.Plant}:${draft.StorageLocation}`]) {
          throwValidation(
            this,
            odataRequest,
            "002",
            `Storage location ${draft.StorageLocation} does not exist in plant ${draft.Plant}`,
            "StorageLocation"
          );
        }
        if (!draft.AdjustmentNumber) {
          draft.AdjustmentNumber = String(nextAdjNo++);
          await this.base.updateEntry(keys, { AdjustmentNumber: draft.AdjustmentNumber }, undefined, odataRequest);
        }
      }
      const activated = await this.base.executeAction(actionDefinition, actionData, keys, odataRequest);
      if (activated && activated.AdjustmentUUID) {
        await recalcHeaderTotals.call(this, activated.AdjustmentUUID, true, odataRequest);
        const logIf = await this.base.getEntityInterface("StockAdjustmentStatusLog");
        const existingLogs = await logIf.fetchEntries({ AdjustmentUUID: activated.AdjustmentUUID }, odataRequest);
        if (!existingLogs.length) {
          await addStatusLog.call(this, activated.AdjustmentUUID, "01", "01", "Adjustment created", currentUser, odataRequest);
        }
        return enrichHeader(activated);
      }
      return activated;
    }

    // Standard draft actions delegate directly
    if (["Edit", "Prepare", "Discard", "Resume"].includes(actionName)) {
      const res = await this.base.executeAction(actionDefinition, actionData, keys, odataRequest);
      return res && typeof res === "object" ? enrichHeader(res) : res;
    }

    // Business lifecycle actions
    const entries = await this.base.fetchEntries(keys, odataRequest);
    const hdr = entries[0];
    if (!hdr) return null;

    const oldStatus = hdr.AdjustmentStatus;
    const itemIf = await this.base.getEntityInterface("StockAdjustmentItem");
    const cntIf = await this.base.getEntityInterface("StockAdjustmentCount");
    const hdrItems = await itemIf.fetchEntries({ AdjustmentUUID: hdr.AdjustmentUUID, IsActiveEntity: true }, odataRequest);

    if (actionName === "Submit") {
      if (!hdrItems.length) {
        throwValidation(this, odataRequest, "004", "Add at least one item before you submit", null);
      }
      if (!hdrItems.some((it) => Number(it.DifferenceQuantity || 0) !== 0)) {
        throwValidation(this, odataRequest, "005", "No item has a difference to post", null);
      }
      for (const it of hdrItems) {
        if (Math.abs(Number(it.DifferenceValue || 0)) >= 1000) {
          const rounds = await cntIf.fetchEntries({ ItemUUID: it.ItemUUID, IsActiveEntity: true }, odataRequest);
          if (rounds.length < 2) {
            throwValidation(
              this,
              odataRequest,
              "011",
              `Item ${it.ItemNumber} needs a second count because of its difference value`,
              "CountedQuantity"
            );
          }
        }
      }
      const patch = {
        AdjustmentStatus: "02",
        SubmittedBy: "MOCK_CLERK",
        SubmittedAt: nowIso(),
        LastChangedBy: "MOCK_CLERK",
        LastChangedAt: nowIso(),
        LocalLastChangedAt: nowIso(),
      };
      await this.base.updateEntry(keys, patch, undefined, odataRequest);
      await addStatusLog.call(this, hdr.AdjustmentUUID, oldStatus, "02", "Submitted for manager review", "MOCK_CLERK", odataRequest);
      return enrichHeader({ ...hdr, ...patch });
    }

    if (actionName === "Approve") {
      const comment = actionData?.ActionComment || "Approved";
      const approver = "MOCK_MANAGER";
      const patch = {
        AdjustmentStatus: "03",
        ApprovedBy: approver,
        ApprovedAt: nowIso(),
        LastChangedBy: approver,
        LastChangedAt: nowIso(),
        LocalLastChangedAt: nowIso(),
      };
      await this.base.updateEntry(keys, patch, undefined, odataRequest);
      await addStatusLog.call(this, hdr.AdjustmentUUID, oldStatus, "03", comment, approver, odataRequest);
      return enrichHeader({ ...hdr, ...patch });
    }

    if (actionName === "Reject") {
      const comment = actionData?.ActionComment || "Rejected";
      const patch = {
        AdjustmentStatus: "05",
        LastChangedBy: "MOCK_MANAGER",
        LastChangedAt: nowIso(),
        LocalLastChangedAt: nowIso(),
      };
      await this.base.updateEntry(keys, patch, undefined, odataRequest);
      await addStatusLog.call(this, hdr.AdjustmentUUID, oldStatus, "05", comment, "MOCK_MANAGER", odataRequest);
      return enrichHeader({ ...hdr, ...patch });
    }

    if (actionName === "PostAdjustment") {
      const postDate = actionData?.PostingDate || hdr.PostingDate || today();
      const docNo = String(nextMatDoc++);
      const year = String(postDate).slice(0, 4);
      const patch = {
        AdjustmentStatus: "04",
        PostingDate: postDate,
        MaterialDocument: docNo,
        MaterialDocumentYear: year,
        LastChangedBy: "MOCK_CLERK",
        LastChangedAt: nowIso(),
        LocalLastChangedAt: nowIso(),
      };
      await this.base.updateEntry(keys, patch, undefined, odataRequest);
      await addStatusLog.call(
        this,
        hdr.AdjustmentUUID,
        oldStatus,
        "04",
        `Simulated posting ${docNo}/${year}`,
        "MOCK_CLERK",
        odataRequest
      );
      return enrichHeader({ ...hdr, ...patch });
    }

    if (actionName === "ReversePosting") {
      const revDate = actionData?.PostingDate || today();
      const comment = actionData?.ActionComment || "Reversed";
      const docNo = String(nextMatDoc++);
      const year = String(revDate).slice(0, 4);
      const patch = {
        AdjustmentStatus: "07",
        ReversalDocument: docNo,
        ReversalDocumentYear: year,
        LastChangedBy: "MOCK_MANAGER",
        LastChangedAt: nowIso(),
        LocalLastChangedAt: nowIso(),
      };
      await this.base.updateEntry(keys, patch, undefined, odataRequest);
      await addStatusLog.call(
        this,
        hdr.AdjustmentUUID,
        oldStatus,
        "07",
        `Simulated reversal ${docNo}/${year}: ${comment}`,
        "MOCK_MANAGER",
        odataRequest
      );
      return enrichHeader({ ...hdr, ...patch });
    }

    if (actionName === "CancelAdjustment") {
      const patch = {
        AdjustmentStatus: "06",
        LastChangedBy: "MOCK_CLERK",
        LastChangedAt: nowIso(),
        LocalLastChangedAt: nowIso(),
      };
      await this.base.updateEntry(keys, patch, undefined, odataRequest);
      await addStatusLog.call(this, hdr.AdjustmentUUID, oldStatus, "06", "Cancelled", "MOCK_CLERK", odataRequest);
      return enrichHeader({ ...hdr, ...patch });
    }

    return this.base.executeAction(actionDefinition, actionData, keys, odataRequest);
  },
};
