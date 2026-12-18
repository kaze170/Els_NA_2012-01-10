/**
 * Skill tree — `g_pSkillTree.AddSkillTreeTemplet_LUA` (686 records).
 *
 * Each node: `SKILL_ID`, `UNIT_CLASS`, `MAX_SKILL_LEVEL`, `TIER_INDEX`,
 * `INDEX_IN_TIER`, `m_vecPrecedingSkill` (a `;`-separated list of skill ids that
 * must already be learned).  The tree is per character class (1 Elsword,
 * 2 Aisha, 3 Rena, 4 Raven, 5 Eve, 10/11/12 … the first job advancements).
 */
import { family, num, str } from "./data";

export interface SkillTreeNode {
  skillId: number;
  unitClass: number;
  maxLevel: number;
  tier: number;
  index: number;
  preceding: number[];
}

const nodes: SkillTreeNode[] = [];
const byClass = new Map<number, SkillTreeNode[]>();
/** skillId → node, per unit class (several classes can share a skill id) */
const bySkill = new Map<string, SkillTreeNode>();
let loaded = false;

export function loadSkillTree(): void {
  if (loaded) return;
  loaded = true;
  for (const f of family("skill_templet").files) {
    for (const a of f.calls["g_pSkillTree.AddSkillTreeTemplet_LUA"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const pre = str(t.m_vecPrecedingSkill);
      const n: SkillTreeNode = {
        skillId: num(t.SKILL_ID),
        unitClass: num(t.UNIT_CLASS),
        maxLevel: num(t.MAX_SKILL_LEVEL, 1),
        tier: num(t.TIER_INDEX),
        index: num(t.INDEX_IN_TIER),
        preceding: pre
          .split(/[;,]/)
          .map((x) => Number(x.trim()))
          .filter((x) => Number.isFinite(x) && x > 0),
      };
      nodes.push(n);
      bySkill.set(nodeKey(n.skillId, n.unitClass), n);
      const list = byClass.get(n.unitClass) ?? [];
      list.push(n);
      byClass.set(n.unitClass, list);
    }
  }
  for (const list of byClass.values()) list.sort((a, b) => a.tier - b.tier || a.index - b.index);
}

export function skillTree(): SkillTreeNode[] {
  loadSkillTree();
  return nodes;
}

export function skillTreeFor(unitClass: number): SkillTreeNode[] {
  loadSkillTree();
  return byClass.get(unitClass) ?? [];
}

function nodeKey(skillId: number, unitClass: number): string {
  return `${unitClass}:${skillId}`;
}

export function skillTreeNode(skillId: number, unitClass?: number): SkillTreeNode | undefined {
  loadSkillTree();
  if (unitClass != null) {
    const hit = bySkill.get(nodeKey(skillId, unitClass));
    if (hit) return hit;
  }
  for (const n of nodes) if (n.skillId === skillId) return n;
  return undefined;
}

/** The character classes that have a tree (used by the client's class picker). */
export function skillTreeClasses(): number[] {
  loadSkillTree();
  return [...byClass.keys()].sort((a, b) => a - b);
}
