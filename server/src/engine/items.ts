/**
 * Items — the `CX2ItemManager` data family.
 *
 * Sources (all produced by tools/, see docs/data_families.md):
 *   item_templet.json  29,424 `g_pItemManager.AddItemTemplet` records
 *   random_item.json    2,664 `AddRandomItemTemplet(groupId, itemId, rate)`
 *   shop_item.json         20 `AddShopItemList_LUA` village/NPC shop lists
 *
 * `m_EqipPosition` is the slot index; the enum has no name table in the client
 * binary, so the mapping below was derived from the item names themselves
 * (item 1 "Elsword's basic hair" → 6, item 2 "basic face" → 7, …).
 */
import { family, num, str } from "./data";

export interface ItemStat {
  hp: number;
  atkPhysic: number;
  atkMagic: number;
  defPhysic: number;
  defMagic: number;
}

export interface ItemDef {
  id: number;
  name: string;
  description: string;
  model: string;
  shopImage: string;
  useType: number;
  useCondition: number;
  unitType: number;
  unitClass: number;
  useLevel: number;
  itemType: number;
  itemGrade: number;
  equipPosition: number;
  price: number;
  stat: ItemStat;
  raw: Record<string, unknown>;
}

export const SLOT_NAMES: Record<number, string> = {
  0: "none",
  2: "weapon",
  6: "hair",
  7: "face",
  8: "top",
  9: "bottom",
  10: "gloves",
  11: "shoes",
  17: "head",
  18: "face_acc",
  19: "arm",
  20: "back",
  21: "tail",
  22: "shoulder",
  23: "ring",
  24: "necklace",
  25: "weapon_acc",
  36: "left_arm",
};

/** Item type enum (derived from the data; 1 weapon, 2 armor, 3 accessory, …). */
export const ITEM_TYPE = {
  WEAPON: 1,
  ARMOR: 2,
  ACCESSORY: 3,
  CONSUMABLE: 5,
  MATERIAL: 6,
  MONSTER_CARD: 7,
  PET: 8,
  COSTUME: 9,
  ETC: 11,
} as const;

const itemIndex = new Map<number, ItemDef>();
let itemsLoaded = false;

function ensureItems(): void {
  if (itemsLoaded) return;
  itemsLoaded = true;
  for (const f of family("item_templet").files) {
    const list = (f.calls as Record<string, unknown[][]>)["g_pItemManager.AddItemTemplet"];
    if (!list) continue;
    for (const a of list) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const id = num(t.m_ItemID);
      if (!id) continue;
      const s = (t.m_Stat ?? {}) as Record<string, unknown>;
      itemIndex.set(id, {
        id,
        name: str(t.m_Name),
        description: str(t.m_Description ?? t.m_DescriptionInShop),
        model: str(t.m_ModelName),
        shopImage: str(t.m_ShopImage),
        useType: num(t.m_UseType),
        useCondition: num(t.m_UseCondition),
        unitType: num(t.m_UnitType),
        unitClass: num(t.m_UnitClass),
        useLevel: num(t.m_UseLevel),
        itemType: num(t.m_ItemType),
        itemGrade: num(t.m_ItemGrade, 4),
        equipPosition: num(t.m_EqipPosition, 0),
        price: num(t.m_Price),
        stat: {
          hp: num(s.m_fBaseHP),
          atkPhysic: num(s.m_fAtkPhysic),
          atkMagic: num(s.m_fAtkMagic),
          defPhysic: num(s.m_fDefPhysic),
          defMagic: num(s.m_fDefMagic),
        },
        raw: t,
      });
    }
  }
}

export function items(): ItemDef[] {
  ensureItems();
  return [...itemIndex.values()];
}

export function item(id: number): ItemDef | undefined {
  ensureItems();
  return itemIndex.get(id);
}

export function itemCount(): number {
  ensureItems();
  return itemIndex.size;
}

export function slotName(pos: number): string {
  return SLOT_NAMES[pos] ?? `slot${pos}`;
}

/** Equipment slots a unit can wear, in UI order. */
export const EQUIP_SLOTS = [2, 6, 7, 8, 9, 10, 11, 17, 18, 19, 20, 21, 22, 23, 24, 25];

// ------------------------------------------------------------- random drops

interface DropEntry {
  itemId: number;
  rate: number;
}
const dropGroups = new Map<number, DropEntry[]>();
let dropsLoaded = false;

function ensureDrops(): void {
  if (dropsLoaded) return;
  dropsLoaded = true;
  for (const f of family("random_item").files) {
    const list = (f.calls as Record<string, unknown[][]>)["g_pItemManager.AddRandomItemTemplet"];
    if (!list) continue;
    for (const a of list) {
      const group = num(a[0]);
      const itemId = num(a[1]);
      const rate = num(a[2]);
      if (!group) continue;
      const arr = dropGroups.get(group) ?? [];
      arr.push({ itemId, rate });
      dropGroups.set(group, arr);
    }
  }
}

export function randomItemGroups(): number[] {
  ensureDrops();
  return [...dropGroups.keys()];
}

/**
 * Roll one entry out of a random-item group.  The engine (`sub_660FE0`) keeps the
 * entries whose rate is `<=` the roll, so the rates are cumulative weights.
 */
export function rollDrop(groupId: number): number | null {
  ensureDrops();
  const entries = dropGroups.get(groupId);
  if (!entries?.length) return null;
  const total = entries.reduce((s, e) => s + e.rate, 0);
  let r = Math.random() * (total || 1);
  for (const e of entries) {
    r -= e.rate;
    if (r <= 0) return e.itemId;
  }
  return entries[entries.length - 1].itemId;
}

/** Every drop group that contains `itemId` — used to give NPCs a loot table. */
export function dropGroupsContaining(itemId: number): number[] {
  ensureDrops();
  const out: number[] = [];
  for (const [g, entries] of dropGroups) if (entries.some((e) => e.itemId === itemId)) out.push(g);
  return out;
}

// ------------------------------------------------------------------- shops

interface ShopNpc {
  npcId: number;
  items: number[];
}
interface ShopVillage {
  villageId: number;
  saleGroups: number[];
  npcs: ShopNpc[];
}
let shops: ShopVillage[] | null = null;

function ensureShops(): ShopVillage[] {
  if (shops) return shops;
  shops = [];
  for (const f of family("shop_item").files) {
    const calls = f.calls as Record<string, unknown[][]>;
    for (const a of calls["g_pItemManager.AddShopItemList_LUA"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const npcs: ShopNpc[] = [];
      const sn = (t.SALE_ITEM_NPC ?? {}) as Record<string, unknown>;
      for (const v of Object.values(sn)) {
        if (!v || typeof v !== "object") continue;
        const n = v as Record<string, unknown>;
        const list = (n.ITEM_LIST ?? {}) as Record<string, unknown>;
        npcs.push({
          npcId: num(n.NPC_ID),
          items: Object.keys(list)
            .sort((x, y) => Number(x) - Number(y))
            .map((k) => num(list[k])),
        });
      }
      const sg = (t.SALE_GROUP ?? {}) as Record<string, unknown>;
      shops.push({
        villageId: num(t.VILLIAGE_ID),
        saleGroups: Object.keys(sg).map((k) => num(sg[k])),
        npcs,
      });
    }
  }
  return shops;
}

export function shopForNpc(npcId: number): number[] {
  for (const v of ensureShops()) for (const n of v.npcs) if (n.npcId === npcId) return n.items;
  return [];
}

export function shopForVillage(villageId: number): ShopVillage | undefined {
  return ensureShops().find((v) => v.villageId === villageId);
}

/** NPCs that staff an authored shop (used to populate rooms with a vendor). */
export function shopNpcs(limit = 4): { npcId: number; villageId: number }[] {
  const out: { npcId: number; villageId: number }[] = [];
  for (const v of ensureShops()) {
    for (const n of v.npcs) {
      out.push({ npcId: n.npcId, villageId: v.villageId });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** `VILLIAGE_ID` of the shop this NPC staffs (0 when the NPC has no shop). */
export function shopVillageForNpc(npcId: number): number {
  for (const v of ensureShops()) if (v.npcs.some((n) => n.npcId === npcId)) return v.villageId;
  return 0;
}

/** Every authored shop, flattened for the HTTP API. */
export function shopVillages(): unknown[] {
  return ensureShops().map((v) => ({
    villageId: v.villageId,
    saleGroups: v.saleGroups,
    npcs: v.npcs.map((n) => ({ npcId: n.npcId, items: n.items.length })),
  }));
}

/** A fallback shop used when an NPC has no authored list (keeps the UI usable). */
export function defaultShop(): number[] {
  const out: number[] = [];
  for (const it of items()) {
    if (it.itemType === ITEM_TYPE.CONSUMABLE && it.price > 0) out.push(it.id);
    if (out.length >= 24) break;
  }
  return out;
}
