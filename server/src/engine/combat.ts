/**
 * Combat resolution.
 *
 * Two sources of damage, both authored in Lua:
 *   NPC attack boxes  — `<UNIT>_<STATE>.DAMAGE_DATA` + `ATTACK_TIME{n} = {start, end}`
 *   Player skills     — `AddSkillTemplet_LUA.m_fPowerRate` / `m_Stat`
 *
 * Damage model (deliberately simple, documented so it can be tuned):
 *   raw     = attacker.atk * powerRate
 *   mitigated = raw * 100 / (100 + defender.def)
 *   critical  = mitigated * criticalDamage/100 with probability criticalRate/100
 */
import { TICK_DT, type UnitSnapshot } from "../../../shared/protocol";
import type { Unit, DamageData } from "./unit";
import type { Npc, Player, Room } from "./game";
import { skill, type SkillDef } from "./skills";

export interface HitEvent {
  attacker: number;
  target: number;
  damage: number;
  critical: boolean;
  skillId: number | null;
  killed: boolean;
}

/** Attack-box reach, in line-map units (the engine uses bone-attached spheres). */
export const ATTACK_RANGE = 220;

export function damageOf(attacker: Unit, defender: Unit, powerRate: number, magic: boolean): { damage: number; critical: boolean } {
  const atk = magic ? attacker.atkMagic : attacker.atkPhysic;
  const def = magic ? defender.defMagic : defender.defPhysic;
  const raw = atk * powerRate;
  const mitigated = raw * (100 / (100 + Math.max(0, def)));
  const critical = Math.random() * 100 < attacker.criticalRate;
  const damage = Math.max(1, Math.round(mitigated * (critical ? attacker.criticalDamage / 100 : 1)));
  return { damage, critical };
}

function distance(a: Unit, b: Unit): number {
  return Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z);
}

/** Apply an NPC's active attack box. Returns the hits it produced. */
export function resolveNpcAttack(room: Room, npc: Npc): HitEvent[] {
  const d: DamageData | null = npc.stateDamage;
  if (!d || npc.attackFired) return [];
  if (npc.stateAge < d.attackStart || npc.stateAge > d.attackEnd) return [];
  npc.attackFired = true;

  const hits: HitEvent[] = [];
  for (const player of room.players.values()) {
    if (player.unit.dead) continue;
    if (distance(npc, player.unit) > ATTACK_RANGE) continue;
    const magic = d.magic > 0 && d.physic === 0;
    const rate = magic ? d.magic : d.physic;
    const { damage, critical } = damageOf(npc, player.unit, rate, magic);
    const wasAir = !player.unit.onGround;
    const killed = player.unit.takeDamage(damage);
    hits.push({ attacker: npc.id, target: player.unit.id, damage, critical, skillId: null, killed });
    // knock-back + damage reaction state
    player.unit.speedX = (d.backSpeedX || 300) * (npc.pos.x < player.unit.pos.x ? 1 : -1);
    player.unit.speedY = d.backSpeedY || 0;
    player.unit.onGround = false;
    if (!killed) {
      const fromFront = npc.pos.x >= player.unit.pos.x;
      player.unit.setState(
        d.reactType >= 2 ? "DAMAGE_DOWN" : wasAir ? "DAMAGE_AIR" : fromFront ? "DAMAGE_SMALL_FRONT" : "DAMAGE_SMALL_BACK",
      );
    }
  }
  return hits;
}

/** Cast a skill for a player. Returns the hits it produced. */
export function castSkill(player: Player, room: Room, skillId: number, level = 1): HitEvent[] | string {
  const def: SkillDef | undefined = skill(skillId, level);
  if (!def) return `unknown skill ${skillId}`;
  const unit = player.unit;
  if (unit.dead) return "dead";
  const cdEnd = unit.cooldowns.get(skillId) ?? 0;
  if (room.tick < cdEnd) return `cooldown ${(cdEnd - room.tick) / 60}s`;
  if (unit.mp < def.mpCost) return `not enough MP (${unit.mp}/${def.mpCost})`;

  unit.mp -= def.mpCost;
  unit.cooldowns.set(skillId, room.tick + def.coolTime * 60);
  unit.setState("SKILL", {}, null);

  const hits: HitEvent[] = [];
  for (const npc of room.npcs) {
    if (npc.dead) continue;
    if (distance(unit, npc) > ATTACK_RANGE * 1.5) continue;
    const magic = def.stat.atkMagic > 0 && def.stat.atkPhysic === 0;
    const { damage, critical } = damageOf(unit, npc, def.powerRate, magic);
    const killed = npc.takeDamage(damage);
    hits.push({ attacker: unit.id, target: npc.id, damage, critical, skillId, killed });
  }
  return hits;
}

/** Per-tick combat pass for a room. */
export function tickCombat(room: Room): HitEvent[] {
  const hits: HitEvent[] = [];
  for (const npc of room.npcs) {
    if (npc.dead) continue;
    hits.push(...resolveNpcAttack(room, npc));
  }
  // cooldowns / buffs expiry
  for (const u of unitList(room)) {
    for (const [id, until] of [...u.cooldowns]) if (room.tick >= until) u.cooldowns.delete(id);
    for (const [id, until] of [...u.buffs]) if (room.tick >= until) u.buffs.delete(id);
  }
  return hits;
}

function* unitList(room: Room): Generator<Unit> {
  for (const p of room.players.values()) yield p.unit;
  for (const n of room.npcs) yield n;
}

export function describeHit(h: HitEvent, room: Room): string {
  const a = nameOf(room, h.attacker);
  const t = nameOf(room, h.target);
  const s = h.skillId != null ? ` [skill ${h.skillId}]` : "";
  return `${a} → ${t} ${h.damage}${h.critical ? " CRIT" : ""}${s}${h.killed ? " KILL" : ""}`;
}

function nameOf(room: Room, id: number): string {
  for (const p of room.players.values()) if (p.unit.id === id) return p.name;
  for (const n of room.npcs) if (n.id === id) return n.name;
  return `#${id}`;
}

/** Snapshot helper so the client can render combat feedback. */
export function hitToEvent(h: HitEvent): string {
  return `${h.attacker}:${h.target}:${h.damage}:${h.critical ? 1 : 0}:${h.killed ? 1 : 0}`;
}

export { TICK_DT };
export type { UnitSnapshot };
