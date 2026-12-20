"use strict";

// Mock server contributor for StockAdjustmentItem:
// Computes BookQuantity, DifferenceQuantity, DifferenceValue, MovementType, DifferenceCriticality,
// and triggers Header total recalculation.

const MATERIALS = {
  "MAT-1001": { name: "Precision Bearing 6205", unit: "PC", price: 120.0, priceUnit: 1, book: 100 },
  "MAT-1002": { name: "Hydraulic Valve HV-40", unit: "PC", price: 450.0, priceUnit: 1, book: 50 },
  "MAT-1003": { name: "Industrial Lubricant L20", unit: "L", price: 35.0, priceUnit: 1, book: 200 },
  "MAT-1004": { name: "Stainless Bolt M12", unit: "PC", price: 2.5, priceUnit: 1, book: 1000 },
  "MAT-1005": { name: "Servo Motor Drive 2kW", unit: "PC", price: 1850.0, priceUnit: 1, book: 20 },
  "MAT-1006": { name: "Copper Cable Coil 50m", unit: "ROL", price: 210.0, priceUnit: 1, book: 40 },
};

const calcItem = (item) => {
  const mat = MATERIALS[item.Material];
  if (mat) {
    item.MaterialName = mat.name;
    item.BaseUnit = mat.unit;
    item.BookQuantity = item.BookQuantity ?? mat.book;
    item.ValuationPrice = mat.price;
    item.PriceUnit = mat.priceUnit;
    item.Currency = item.Currency || "INR";
  }
  const book = Number(item.BookQuantity || 0);
  const counted = Number(item.CountedQuantity ?? book);
  const diffQty = Number((counted - book).toFixed(3));
  const price = Number(item.ValuationPrice || 0);
  const priceUnit = Number(item.PriceUnit || 1);
  const diffVal = Number(((diffQty * price) / priceUnit).toFixed(2));
  item.CountedQuantity = counted;
  item.DifferenceQuantity = diffQty;
  item.DifferenceValue = diffVal;
  item.MovementType = diffQty > 0 ? "GAI" : diffQty < 0 ? "LOS" : "";
  item.DifferenceCriticality = diffQty === 0 ? 3 : Math.abs(diffVal) < 1000 ? 2 : 1;
  item.__FieldControl = { CountedQuantity: item.HasCountRounds ? 1 : 7 };
  return item;
};

async function recalcParentHeader(adjUuid, isActive, odataRequest) {
  const hdrIf = await this.base.getEntityInterface("StockAdjustment");
  const allItems = await this.base.fetchEntries({ AdjustmentUUID: adjUuid, IsActiveEntity: isActive }, odataRequest);
  const sum = allItems.reduce((acc, it) => acc + Number(it.DifferenceValue || 0), 0);
  const headers = await hdrIf.fetchEntries({ AdjustmentUUID: adjUuid, IsActiveEntity: isActive }, odataRequest);
  if (headers.length) {
    await hdrIf.updateEntry(
      { AdjustmentUUID: adjUuid, IsActiveEntity: isActive },
      {
        ItemCount: allItems.length,
        TotalDifferenceValue: Number(sum.toFixed(2)),
        DifferenceCriticality: sum === 0 ? 0 : Math.abs(sum) < 1000 ? 2 : 1,
        LastChangedAt: new Date().toISOString(),
        LocalLastChangedAt: new Date().toISOString(),
      },
      undefined,
      odataRequest
    );
  }
}

module.exports = {
  fetchEntries: async function (keyValues, odataRequest) {
    const entries = await this.base.fetchEntries(keyValues, odataRequest);
    return entries.map((e) => calcItem({ ...e }));
  },

  onBeforeEntryCreation: async function (data, odataRequest) {
    if (!data.ItemNumber && data.AdjustmentUUID) {
      const existing = await this.base.fetchEntries({ AdjustmentUUID: data.AdjustmentUUID }, odataRequest);
      const maxNo = existing.reduce((m, it) => Math.max(m, parseInt(it.ItemNumber || "0", 10) || 0), 0);
      data.ItemNumber = String(maxNo + 10).padStart(4, "0");
    }
    data.Currency = data.Currency || "INR";
    data.HasCountRounds = Boolean(data.HasCountRounds);
    return calcItem(data);
  },

  updateEntry: async function (keyValues, patchData, parameters, odataRequest) {
    const cur = (await this.base.fetchEntries(keyValues, odataRequest))[0] || {};
    const merged = calcItem({ ...cur, ...patchData });
    await this.base.updateEntry(keyValues, merged, parameters, odataRequest);
    if (merged?.AdjustmentUUID) {
      await recalcParentHeader.call(this, merged.AdjustmentUUID, Boolean(merged.IsActiveEntity), odataRequest);
    }
    return calcItem(merged);
  },
};
