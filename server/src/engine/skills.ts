/**
 * Skill data — docs/skill_templet.json.
 *
 * 2,110 `AddSkillTemplet_LUA` records over 211 distinct skill ids (levels 1..5).
 * `m_eType` (SKILL_TYPE) observed:
 *   1 passive stat, 2 passive stat, 3 passive, 4 passive,
 *   5 buff (Power Accelerator), 6 counterattack, 7 ACTIVE (Mega Slash, …),
 *   8 passive chance, 9/10/11 party buffs.
 */
import { family, num, str } from "./data";

export interface SkillStat {
  hp: number;
  atkPhysic: number;
  atkMagic: number;
  defPhysic: number;
  defMagic: number;
}

export interface SkillDef {
  id: number;
  level: number;
  type: number;
  name: string;
  desc: string;
  powerRate: number;
  coolTime: number;
  mpCost: number;
  texture: string;
  piece: string;
  condition: number;
  stat: SkillStat;
  /** special abilities (SA_*) */
  sa: Record<string, number>;
}

const byKey = new Map<string, SkillDef>();
const byId = new Map<number, SkillDef[]>();
let loaded = false;

export function loadSkills(): void {
  if (loaded) return;
  loaded = true;
  for (const f of family("skill_templet").files) {
    for (const a of f.calls["g_pSkillTree.AddSkillTemplet_LUA"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const st = (t.m_Stat ?? {}) as Record<string, unknown>;
      const sa: Record<string, number> = {};
      for (const [k, v] of Object.entries(t)) {
        if (k.startsWith("SA_")) sa[k] = num(v);
      }
      const d: SkillDef = {
        id: num(t.m_eID),
        level: num(t.m_iSkillLevel),
        type: num(t.m_eType),
        name: str(t.m_Name),
        desc: str(t.m_Desc),
        powerRate: num(t.m_fPowerRate, 1),
        coolTime: num(t.m_fSkillCoolTime),
        mpCost: num(t.m_fMPConsumption),
        texture: str(t.m_wstrTextureName),
        piece: str(t.m_wstrTexturePieceName),
        condition: num(t.m_eActiveSkillUseCondtion),
        stat: {
          hp: num(st.m_fBaseHP),
          atkPhysic: num(st.m_fAtkPhysic),
          atkMagic: num(st.m_fAtkMagic),
          defPhysic: num(st.m_fDefPhysic),
          defMagic: num(st.m_fDefMagic),
        },
        sa,
      };
      byKey.set(key(d.id, d.level), d);
      const list = byId.get(d.id) ?? [];
      list.push(d);
      byId.set(d.id, list);
    }
  }
}

export function key(id: number, level: number): string {
  return `${id}:${level}`;
}

export function skill(id: number, level = 1): SkillDef | undefined {
  loadSkills();
  return byKey.get(key(id, level));
}

export function skillsForId(id: number): SkillDef[] {
  loadSkills();
  return byId.get(id) ?? [];
}

/** The highest-level record of every active (type 7) skill. */
export function activeSkills(): SkillDef[] {
  loadSkills();
  const out: SkillDef[] = [];
  for (const list of byId.values()) {
    const act = list.filter((s) => s.type === 7);
    if (!act.length) continue;
    act.sort((a, b) => b.level - a.level);
    out.push(act[0]);
  }
  return out.sort((a, b) => a.id - b.id);
}

export function skillCount(): number {
  loadSkills();
  return byKey.size;
}
