"use strict";

// Mock server contributor for StockAdjustmentCount:
// Assigns sequential RoundNumber, defaults BaseUnit/CountedBy/CountedOn,
// and applies latest round to parent Item.CountedQuantity + HasCountRounds.

const today = () => new Date().toISOString().slice(0, 10);

async function applyLatestRoundToItem(itemUuid, adjUuid, isActive, odataRequest) {
  const itemIf = await this.base.getEntityInterface("StockAdjustmentItem");
  const rounds = await this.base.fetchEntries({ ItemUUID: itemUuid, IsActiveEntity: isActive }, odataRequest);
  rounds.sort((a, b) => Number(a.RoundNumber || 0) - Number(b.RoundNumber || 0));
  const latest = rounds[rounds.length - 1];
  const items = await itemIf.fetchEntries({ ItemUUID: itemUuid, IsActiveEntity: isActive }, odataRequest);
  if (!items.length) return;
  const item = items[0];
  await itemIf.updateEntry(
    { ItemUUID: itemUuid, IsActiveEntity: isActive },
    {
      CountedQuantity: latest ? Number(latest.CountedQuantity) : Number(item.BookQuantity || 0),
      HasCountRounds: rounds.length > 0,
      __FieldControl: { CountedQuantity: rounds.length > 0 ? 1 : 7 },
    },
    undefined,
    odataRequest
  );
}

module.exports = {
  onBeforeEntryCreation: async function (data, odataRequest) {
    if (!data.RoundNumber && data.ItemUUID) {
      const existing = await this.base.fetchEntries({ ItemUUID: data.ItemUUID }, odataRequest);
      const maxR = existing.reduce((m, r) => Math.max(m, Number(r.RoundNumber || 0)), 0);
      data.RoundNumber = maxR + 1;
    }
    data.CountedBy = data.CountedBy || "MOCK_CLERK";
    data.CountedOn = data.CountedOn || today();
    if (!data.BaseUnit && data.ItemUUID) {
      const itemIf = await this.base.getEntityInterface("StockAdjustmentItem");
      const items = await itemIf.fetchEntries({ ItemUUID: data.ItemUUID }, odataRequest);
      if (items[0]?.BaseUnit) data.BaseUnit = items[0].BaseUnit;
    }
    return data;
  },

  updateEntry: async function (keyValues, patchData, parameters, odataRequest) {
    const res = await this.base.updateEntry(keyValues, patchData, parameters, odataRequest);
    if (res?.ItemUUID) {
      await applyLatestRoundToItem.call(this, res.ItemUUID, res.AdjustmentUUID, Boolean(res.IsActiveEntity), odataRequest);
    }
    return res;
  },
};
