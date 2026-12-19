/**
 * Crafting / manufacture — the `CX2ManufactureItemManager` data family.
 *
 * Sources (tools/ → docs/manufacture_item.json):
 *   AddManufactureTemplet         3,742 recipes
 *   AddManufactureVillageData     2,144 village → recipe links
 *   AddManufactureResultGroup    14,606 group → result item
 *
 * `AddManufactureVillageData` is called as `(recipeId, villageId, {m_iServerGroupID})`
 * so the village map is built positionally.
 */
import { family, num } from "./data";

export interface CraftMaterial {
  itemId: number;
  count: number;
}

export interface CraftRecipe {
  id: number;
  cost: number;
  resultGroup: number;
  /** `m_ManufactureType` (7 = armour/accessory crafting in the 2012 client) */
  type: number;
  materials: CraftMaterial[];
  resultItemId: number;
}

interface VillageLink {
  villageId: number;
  recipes: number[];
}

const recipes = new Map<number, CraftRecipe>();
const villageIndex = new Map<number, number[]>();
const resultGroup = new Map<number, number>();
let loaded = false;

export function loadCraft(): void {
  if (loaded) return;
  loaded = true;
  for (const f of family("manufacture_item").files) {
    const calls = f.calls as Record<string, unknown[][]>;
    for (const [gid, itemId] of calls["g_pManufactureItemManager.AddManufactureResultGroup"] ?? []) {
      resultGroup.set(num(gid), num(itemId));
    }
    const villageRows: { recipeId: number; villageId: number }[] = [];
    for (const a of calls["g_pManufactureItemManager.AddManufactureVillageData"] ?? []) {
      if (!Array.isArray(a) || a.length < 2) continue;
      villageRows.push({ recipeId: num(a[0]), villageId: num(a[1]) });
    }
    for (const a of calls["g_pManufactureItemManager.AddManufactureTemplet"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const id = num(t.m_ManufactureID);
      const mat = (t.m_MaterialTable ?? {}) as Record<string, unknown>;
      const materials: CraftMaterial[] = Object.keys(mat)
        .sort((x, y) => Number(x) - Number(y))
        .map((k) => {
          const m = (mat[k] ?? {}) as Record<string, unknown>;
          return { itemId: num(m.m_MaterialID), count: num(m.m_MaterialCount) };
        })
        .filter((m) => m.itemId > 0);
      recipes.set(id, {
        id,
        cost: num(t.m_Cost),
        resultGroup: num(t.m_ResultGroupID),
        type: num(t.m_ManufactureType),
        materials,
        resultItemId: resultGroup.get(num(t.m_ResultGroupID)) ?? 0,
      });
    }
    for (const row of villageRows) {
      const list = villageIndex.get(row.villageId) ?? [];
      if (!list.includes(row.recipeId)) list.push(row.recipeId);
      villageIndex.set(row.villageId, list);
    }
  }
}

export function craftRecipe(id: number): CraftRecipe | undefined {
  loadCraft();
  return recipes.get(id);
}

export function craftCount(): number {
  loadCraft();
  return recipes.size;
}

export function craftVillageLinks(): VillageLink[] {
  loadCraft();
  return [...villageIndex.entries()].map(([villageId, list]) => ({ villageId, recipes: [...list].sort((a, b) => a - b) }));
}

/**
 * The shop data (`AddShopItemList_LUA`) and the crafting data
 * (`AddManufactureVillageData`) use different village id ranges (20000+/10000+ vs
 * 400xx).  Map a shop village onto the crafting village list by index so a shop NPC
 * offers the recipes of "its" village.
 */
export function craftVillageForShop(shopVillageId: number): number {
  loadCraft();
  const ids = [...villageIndex.keys()].sort((a, b) => a - b);
  if (!ids.length) return 0;
  const offset = shopVillageId >= 20000 ? shopVillageId - 20000 : shopVillageId;
  return ids[offset % ids.length];
}

/** Recipes a village can craft, resolved to items that exist. */
export function recipesForVillage(villageId: number): CraftRecipe[] {
  loadCraft();
  const ids = villageIndex.get(villageId) ?? [];
  return ids
    .map((id) => recipes.get(id))
    .filter((r): r is CraftRecipe => !!r && r.resultItemId > 0)
    .sort((a, b) => a.id - b.id);
}

/** Every recipe (for the HTTP API). */
export function craftRecipes(limit = 200): CraftRecipe[] {
  loadCraft();
  return [...recipes.values()].filter((r) => r.resultItemId > 0).sort((a, b) => a.id - b.id).slice(0, limit);
}
