/**
 * Set items — `CX2SetItemManager`.
 *
 * Source (tools/ → docs/set_item_data.json): 5,841 `AddSetItemData_LUA` rows.
 * Each row is `{m_SetID, m_SetName, m_NeedPartsNum, m_Option1, m_Option2, …}` and
 * ids are grouped in tiers of five (10..14, 20..24, …) sharing one name.
 *
 * The option ids (`30005`, …) are resolved by the online server DB, not by the
 * client — no option table exists in the 2,999 decrypted scripts.  The server
 * therefore applies a deterministic per-set bonus instead; see `setBonuses`.
 */
import { family, num, str } from "./data";
import { items, type ItemDef } from "./items";

export interface SetDef {
  id: number;
  name: string;
  /** `m_SetID` values of every tier sharing this name (e.g. 10..14) */
  tiers: number[];
  /** parts needed for each option tier, ascending */
  thresholds: number[];
}

export interface ActiveSet {
  id: number;
  name: string;
  pieces: number;
  thresholds: number[];
  /** index of the highest reached option tier (0-based, -1 = none) */
  tier: number;
}

const sets = new Map<number, SetDef>();
/** every `m_SetID` row -> the set (by name) it belongs to */
const rowToSet = new Map<number, number>();
/** set id -> item ids that belong to it (matched by name) */
const pieces = new Map<number, number[]>();
let loaded = false;

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/['’`]s?\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function loadSets(): void {
  if (loaded) return;
  loaded = true;
  for (const f of family("set_item_data").files) {
    for (const a of f.calls["g_pCX2SetItemManager.AddSetItemData_LUA"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const id = num(t.m_SetID);
      if (!id) continue;
      const name = str(t.m_SetName);
      // tiers share a name: "Red Giant Set" covers m_SetID 10..14
      const base = [...sets.values()].find((s) => s.name === name);
      const key = base?.id ?? id;
      const cur = sets.get(key);
      const need = num(t.m_NeedPartsNum, 1);
      if (cur) {
        if (!cur.tiers.includes(id)) cur.tiers.push(id);
        if (!cur.thresholds.includes(need)) cur.thresholds.push(need);
        cur.thresholds.sort((x, y) => x - y);
      } else {
        sets.set(key, { id: key, name, tiers: [id], thresholds: [need] });
      }
      rowToSet.set(id, key);
    }
  }
  // Item → set, by name.  A set "Red Giant Set" owns "Red Giant's Sword".
  const pool = items().filter((i) => i.equipPosition !== 0 && i.name);
  for (const s of sets.values()) {
    const prefix = norm(s.name.replace(/\s*set\b/i, ""));
    if (prefix.length < 3) continue;
    const hit = pool
      .filter((i) => norm(i.name).includes(prefix))
      .slice(0, 16)
      .map((i) => i.id);
    if (hit.length) pieces.set(s.id, hit);
  }
}

export function setCount(): number {
  loadSets();
  return sets.size;
}

export function setDef(id: number): SetDef | undefined {
  loadSets();
  return sets.get(id);
}

/** The set an item belongs to, if any. */
export function setOfItem(itemId: number): SetDef | null {
  loadSets();
  for (const [id, list] of pieces) if (list.includes(itemId)) return sets.get(id) ?? null;
  return null;
}

export function setPieces(id: number): number[] {
  loadSets();
  return pieces.get(id) ?? [];
}

/**
 * Which sets a set of equipped item ids completes, and how far each is progressed.
 */
export function activeSets(equippedItemIds: Iterable<number>): ActiveSet[] {
  loadSets();
  const owned = new Set(equippedItemIds);
  const out: ActiveSet[] = [];
  for (const [id, list] of pieces) {
    const have = list.filter((i) => owned.has(i)).length;
    if (!have) continue;
    const s = sets.get(id);
    if (!s) continue;
    let tier = -1;
    s.thresholds.forEach((t, i) => {
      if (have >= t) tier = i;
    });
    out.push({ id, name: s.name, pieces: have, thresholds: s.thresholds, tier });
  }
  return out.sort((a, b) => a.id - b.id);
}

export interface SetBonus {
  atkPhysic: number;
  atkMagic: number;
  defPhysic: number;
  defMagic: number;
  hp: number;
}

/**
 * The per-set bonus.  The original resolves `m_Option1/2` against the online DB,
 * so the magnitude is an approximation: each reached option tier adds a
 * percentage of the set's base contribution, scaled by how many parts are worn.
 */
export function setBonuses(equippedItemIds: Iterable<number>): { bonus: SetBonus; sets: ActiveSet[] } {
  const active = activeSets(equippedItemIds);
  const bonus: SetBonus = { atkPhysic: 0, atkMagic: 0, defPhysic: 0, defMagic: 0, hp: 0 };
  for (const s of active) {
    if (s.tier < 0) continue;
    const scale = 0.05 * s.pieces * (1 + s.tier);
    bonus.atkPhysic += Math.round(18 * scale);
    bonus.atkMagic += Math.round(18 * scale);
    bonus.defPhysic += Math.round(14 * scale);
    bonus.defMagic += Math.round(14 * scale);
    bonus.hp += Math.round(60 * scale);
  }
  return { bonus, sets: active };
}

/** Flattened set list for the HTTP API. */
export function setList(limit = 200): unknown[] {
  loadSets();
  return [...sets.values()]
    .sort((a, b) => a.id - b.id)
    .slice(0, limit)
    .map((s) => ({ id: s.id, name: s.name, thresholds: s.thresholds, pieces: (pieces.get(s.id) ?? []).length }));
}
