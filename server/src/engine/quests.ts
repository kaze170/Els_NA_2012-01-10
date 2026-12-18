/**
 * Quests — `g_pQuestManager.AddQuestTemplet_LUA` (591) and
 * `AddSubQuestTemplet_LUA` (2,872), see docs/quest_data.json.
 *
 * A quest owns an ordered list of sub-quests (`m_vecSubQuest`).  Each sub-quest has
 * a `m_eClearType` and a `m_ClearCondition`:
 *
 *   1 TALK              m_eTalkNPCID
 *   2 KILL              m_eKillNPCID{n}, m_iKillNum
 *   3 / 4 COLLECT       m_iCollectionItemID, m_iCollectionItemNum
 *   8 DUNGEON_CLEAR     m_eDungeonID, m_iDungeonClearCount
 *   5 RANK / 6 TIME / 7 DAMAGE / 9..16 PVP / …  (not modelled)
 */
import { family, num, str } from "./data";

export const CLEAR_TYPE = {
  TALK: 1,
  KILL: 2,
  COLLECT: 3,
  COLLECT_ITEM: 4,
  RANK: 5,
  TIME: 6,
  DAMAGE: 7,
  DUNGEON_CLEAR: 8,
  PVP: 9,
} as const;

export interface QuestCondition {
  level: number;
  limitLevel: number;
  unitType: number;
  unitClass: number[];
  beforeQuests: number[];
}

export interface QuestReward {
  exp: number;
  ed: number;
  sp: number;
  items: { itemId: number; quantity: number }[];
}

export interface SubQuestDef {
  id: number;
  desc: string;
  clearType: number;
  talkNpcId: number;
  killNpcIds: number[];
  killNum: number;
  collectionItemId: number;
  collectionItemNum: number;
  /** drop chance of the quest collection item, 0–100 */
  dropRate: number;
  dungeonId: number;
  dungeonClearCount: number;
  /** 0 normal / 1 hard / 2 expert */
  difficulty: number;
  upperDifficulty: number;
}

export interface QuestDef {
  id: number;
  title: string;
  type: number;
  startNpcId: number;
  endNpcId: number;
  fairLevel: number;
  mainText: string;
  thanksText: string;
  repeat: boolean;
  condition: QuestCondition;
  subQuests: number[];
  reward: QuestReward;
}

const questIndex = new Map<number, QuestDef>();
const subIndex = new Map<number, SubQuestDef>();
const subToQuest = new Map<number, number>();
let loaded = false;

export function loadQuests(): void {
  if (loaded) return;
  loaded = true;
  for (const f of family("quest_data").files) {
    const calls = f.calls as Record<string, unknown[][]>;
    for (const a of calls["g_pQuestManager.AddQuestTemplet_LUA"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const subs = (t.m_vecSubQuest ?? {}) as Record<string, unknown>;
      for (const k of Object.keys(subs)) subToQuest.set(num(subs[k]), num(t.m_iID));
    }
    for (const a of calls["g_pQuestManager.AddSubQuestTemplet_LUA"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const c = (t.m_ClearCondition ?? {}) as Record<string, unknown>;
      const kill = (c.m_eKillNPCID ?? {}) as Record<string, unknown>;
      subIndex.set(num(t.m_iID), {
        id: num(t.m_iID),
        desc: str(t.m_wstrDescription),
        clearType: num(t.m_eClearType),
        talkNpcId: num(c.m_eTalkNPCID),
        killNpcIds: Object.keys(kill)
          .sort((x, y) => Number(x) - Number(y))
          .map((k) => num(kill[k])),
        killNum: num(c.m_iKillNum, 1),
        collectionItemId: num(c.m_iCollectionItemID),
        collectionItemNum: num(c.m_iCollectionItemNum),
        dropRate: num(c.m_fQuestItemDropRate),
        dungeonId: num(c.m_eDungeonID),
        dungeonClearCount: num(c.m_iDungeonClearCount, 1),
        difficulty: num(c.m_cDifficulty),
        upperDifficulty: num(c.m_bUpperDifficulty),
      });
    }
    for (const a of calls["g_pQuestManager.AddQuestTemplet_LUA"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const cond = (t.QuestCondition ?? {}) as Record<string, unknown>;
      const cls = (cond.m_eUnitClass ?? {}) as Record<string, unknown>;
      const reward = (t.Reward ?? {}) as Record<string, unknown>;
      const items = (reward.m_vecItem ?? {}) as Record<string, unknown>;
      const subs = (t.m_vecSubQuest ?? {}) as Record<string, unknown>;
      const before = (cond.m_vecBeforeQuestID ?? {}) as Record<string, unknown>;
      questIndex.set(num(t.m_iID), {
        id: num(t.m_iID),
        title: str(t.m_wstrTitle),
        type: num(t.m_eQuestType),
        startNpcId: num(t.m_eStartNPCID),
        endNpcId: num(t.m_eEndNPCID),
        fairLevel: num(t.m_iFairLevel),
        mainText: str(t.m_wstrMainText),
        thanksText: str(t.m_wstrThanksText),
        repeat: num(t.m_bRepeat) === 1,
        condition: {
          level: num(cond.m_iLevel),
          limitLevel: num(cond.m_iLimitLevel),
          unitType: num(cond.m_eUnitType),
          unitClass: Object.keys(cls)
            .sort((x, y) => Number(x) - Number(y))
            .map((k) => num(cls[k])),
          beforeQuests: Object.keys(before)
            .sort((x, y) => Number(x) - Number(y))
            .map((k) => num(before[k])),
        },
        subQuests: Object.keys(subs)
          .sort((x, y) => Number(x) - Number(y))
          .map((k) => num(subs[k])),
        reward: {
          exp: num(reward.m_iEXP),
          ed: num(reward.m_iED),
          sp: num(reward.m_iSP),
          items: Object.keys(items)
            .sort((x, y) => Number(x) - Number(y))
            .map((k) => {
              const it = (items[k] ?? {}) as Record<string, unknown>;
              return { itemId: num(it.m_iItemID), quantity: num(it.m_iQuantity) };
            })
            .filter((x) => x.itemId > 0),
        },
      });
    }
  }
}

export function quests(): QuestDef[] {
  loadQuests();
  return [...questIndex.values()];
}

export function quest(id: number): QuestDef | undefined {
  loadQuests();
  return questIndex.get(id);
}

export function subQuest(id: number): SubQuestDef | undefined {
  loadQuests();
  return subIndex.get(id);
}

/** The quest that owns a sub-quest id. */
export function questIdForSub(subId: number): number | undefined {
  loadQuests();
  return subToQuest.get(subId);
}

/** Quests that this NPC can start or finish. */
export function questsForNpc(npcId: number): QuestDef[] {
  loadQuests();
  return quests().filter((q) => q.startNpcId === npcId || q.endNpcId === npcId);
}

/**
 * NPCs that hand out quests, easiest first.  The 2012-01-10 world list contains
 * only dungeon stages (no village hubs), so the server spawns a few of these in
 * every room — that is what makes the quest chain playable.
 */
export function questGivers(limit = 6): { npcId: number; level: number; quests: number[] }[] {
  loadQuests();
  const out: { npcId: number; level: number; quests: number[] }[] = [];
  for (const q of questIndex.values()) {
    for (const npcId of [q.startNpcId, q.endNpcId]) {
      if (!npcId) continue;
      let hit = out.find((o) => o.npcId === npcId);
      if (!hit) {
        hit = { npcId, level: q.condition.level, quests: [] };
        out.push(hit);
      }
      hit.level = Math.min(hit.level, q.condition.level);
      if (!hit.quests.includes(q.id)) hit.quests.push(q.id);
    }
  }
  return out.sort((a, b) => a.level - b.level || a.npcId - b.npcId).slice(0, limit);
}

export function questCount(): number {
  loadQuests();
  return questIndex.size;
}

export function subQuestCount(): number {
  loadQuests();
  return subIndex.size;
}
