/**
 * Game simulation.
 *
 * A Room is one instance of a world stage: a line map, a set of spawned NPCs and the
 * connected players.  The room ticks at TICK_RATE and every unit runs the same
 * `frameMove` pipeline as the original `CX2GameUnit::FrameMove`.
 */
import {
    TICK_DT,
    type ClientMessage,
    type InventoryState,
    type QuestState,
    type ServerMessage,
    type Vec3,
    type WorldSnapshot,
  } from "../../../shared/protocol";
import { Unit } from "./unit";
import {
  npcScript,
  findNpcScript,
  npcStubScript,
  SCT,
  DEFAULT_ANIM_TIME,
  damageOf,
  type NpcScript,
  type StateDef,
} from "./npc";
import { castSkill, tickCombat, hitToEvent, type HitEvent } from "./combat";
import {
  npcStat,
  npcTemplet,
  npcTempletList,
  stagesForWorld,
  lineMapForWorld,
  worldByID,
  dungeonScripts,
  type Spawn,
} from "./world";
import { activeSkills, skill } from "./skills";
import { skillTreeNode, skillTreeFor } from "./skilltree";
import {
  quest,
  subQuest,
  questIdForSub,
  questsForNpc,
  questGivers,
  CLEAR_TYPE,
  type QuestDef,
  type SubQuestDef,
} from "./quests";
import {
  item,
  items,
  slotName,
  shopForNpc,
  shopNpcs,
  shopVillageForNpc,
  defaultShop,
  rollDrop,
  randomItemGroups,
} from "./items";
import { craftRecipe, craftVillageForShop, recipesForVillage, craftCount } from "./craft";
import { activeSets, setBonuses, setOfItem } from "./setitem";
import { groundHeight, type LineMap } from "./linemap";
import { num } from "./data";

/** Seconds a dead player waits before respawning at the stage start. */
export const RESPAWN_SECONDS = 3;

export interface InventorySlot {
  itemId: number;
  count: number;
}

export interface Player {
  id: number;
  name: string;
  unit: Unit;
  send: (m: ServerMessage) => void;
  /** active skill ids the client can trigger */
  skills: number[];
  /** room time at which this player died (0 = alive) */
  deadAt: number;
  /** inventory slots (stacked by item id) */
  inventory: InventorySlot[];
  /** equip slot index -> item id */
  equipped: Map<number, number>;
  /** item id -> enchant level (the original keeps this in the online DB) */
  enchant: Map<number, number>;
  /** currency (ED) */
  ed: number;
  level: number;
  exp: number;
  /** exp needed for the next level */
  expNext: number;
  /** skill points */
  sp: number;
  /** learned skill id -> level */
  skillLevels: Map<number, number>;
  /** accepted quest id -> per-subquest progress */
  quests: Map<number, Map<number, number>>;
  /** completed quest ids */
  completedQuests: Set<number>;
  /** dungeon stages this player has cleared (for DUNGEON_CLEAR quests) */
  dungeonClears: number;
}

export interface Npc extends Unit {
  npcId: number;
  script: NpcScript;
  startPosIndex: number;
  keyCode: number;
  isRight: boolean;
  /** `NO_DROP` spawns are quest/escort NPCs, not monsters */
  noDrop: boolean;
  targetId: number | null;
  targetCooldown: number;
  patrolCooldown: number;
  /** room time at which this NPC died (0 = alive) */
  deadAt: number;
  stateAnimTime: number;
  /** where the AI *wants* to go; only applied if the current state permits motion */
  moveWish: Vec3 | null;
  /** patrol destination, kept so the AI_WALK transition can re-arm */
  wander: Vec3 | null;
  /** damage-reaction cooldown (seconds) */
  reactCooldown: number;
}

export interface Room {
  id: number;
  name: string;
  worldId: number;
  worldName: string;
  lineMap: LineMap;
  npcs: Npc[];
  players: Map<number, Player>;
  tick: number;
  time: number;
  /** `dungeonID` of the stage chain this room walks (0 when unknown) */
  dungeonId: number;
  /** the `m_iID` of the stage chain (`Dungeon_*_Normal` …), for quest conditions */
  dungeonKey: string;
  /** ids of the NPC templates the room has already been credited with clearing */
  clearedNpc: Set<number>;
  /** index into the dungeon's sub-stage chain */
  dungeonStep: number;
  dungeonClears: number;
}

let nextRoom = 1;
let nextPlayer = 1;

export class Game {
  rooms = new Map<number, Room>();

  /** Create (or reuse) a room for a world id. */
  roomFor(worldId: number): Room | null {
    for (const r of this.rooms.values()) if (r.worldId === worldId) return r;
    const found = lineMapForWorld(worldId);
    if (!found) return null;
    const w = worldByID(worldId);
    const stages = stagesForWorld(worldId);
    const chain = stages[0]?.dungeon;
    const room: Room = {
      id: nextRoom++,
      name: w?.worldName ?? `WORLD_${worldId}`,
      worldId,
      worldName: w?.worldName ?? "",
      lineMap: found.lineMap,
      npcs: [],
      players: new Map(),
      tick: 0,
      time: 0,
      dungeonId: chain?.dungeonId ?? 0,
      dungeonKey: chain?.file.replace(/^data\d+\//i, "").replace(/\.lua$/i, "") ?? "",
      clearedNpc: new Set(),
      dungeonStep: 0,
      dungeonClears: 0,
    };
    this.spawnNpcs(room);
    this.rooms.set(room.id, room);
    return room;
  }

  /**
   * Spawn the NPC groups declared by the dungeon stage for this world.
   *
   * A world usually has one stage per difficulty (Normal/Hard/Expert) sharing the
   * same `WORLD_ID`; we take the first script so the room is not tripled.
   */
  spawnNpcs(room: Room): void {
    const stages = stagesForWorld(room.worldId);
    const spawns: Spawn[] = [];
    const seen = new Set<string>();
    for (const { stage, dungeon } of stages) {
      room.dungeonId = room.dungeonId || dungeon.dungeonId || 0;
      if (!room.dungeonKey) room.dungeonKey = dungeon.file.replace(/^data\d+\//i, "").replace(/\.lua$/i, "");
      // The room starts at the first sub-stage of the entry stage.
      const sub = stage.subStages.get("SUB_STAGE0") ?? stage.subStages.values().next().value;
      for (const s of sub?.npcGroup ?? []) {
        const key = `${s.npcId}:${s.startPos.join("/")}`;
        if (seen.has(key)) continue;
        seen.add(key);
        spawns.push(s);
      }
      if (spawns.length) break; // one difficulty variant only
    }
    if (!spawns.length) {
      // No dungeon data for this world: fall back to the NPC template table so the
      // room is still populated and the AI is exercisable.
      this.spawnFallback(room);
    }
    const startPositions = room.lineMap.startPositions;
    for (const s of spawns) this.spawnNpc(room, s, startPositions);
    if (spawns.length) this.spawnQuestGivers(room, startPositions);
  }

  /**
   * Spawn the quest-giver NPCs.  The client's world list has no village hub, so a
   * handful of NPCs (Anne, Hagers, Lowe, Ariel, …) stand near the stage start.
   */
  private spawnQuestGivers(room: Room, startPositions: Vec3[]): void {
    const ids = new Set<number>();
    questGivers(8).forEach((g, i) => {
      ids.add(g.npcId);
      this.spawnNpc(
        room,
        { npcId: g.npcId, startPos: [], active: true, gageBar: false, keyCode: 0, isRight: true, siegeMode: false, noDrop: true },
        startPositions,
        1000 + i,
      );
    });
    // plus a couple of shop NPCs so the village shops are reachable
    shopNpcs(4).forEach((s, i) => {
      if (ids.has(s.npcId)) return;
      this.spawnNpc(
        room,
        { npcId: s.npcId, startPos: [], active: true, gageBar: false, keyCode: 0, isRight: true, siegeMode: false, noDrop: true },
        startPositions,
        1050 + i,
      );
    });
  }

  /**
   * Worlds with no `Dungeon_*` script still get a populated room: pick the first
   * few NPC templates that have a matching Lua script, preferring the ones flagged
   * `IS_NPC` (town/village NPCs) over monsters.
   */
  private spawnFallback(room: Room): void {
    const startPositions = room.lineMap.startPositions;
    const ids: number[] = [];
    for (const t of npcTempletList()) {
      if (!t.luaFile || !findNpcScript(t.luaFile)) continue;
      if (t.isNpc) ids.push(t.npcId);
      if (ids.length >= 6) break;
    }
    if (!ids.length) {
      for (const t of npcTempletList()) {
        if (!t.luaFile || !findNpcScript(t.luaFile)) continue;
        ids.push(t.npcId);
        if (ids.length >= 6) break;
      }
    }
    ids.forEach((npcId, i) => {
      this.spawnNpc(
        room,
        { npcId, startPos: [], active: true, gageBar: false, keyCode: 0, isRight: false, siegeMode: false, noDrop: false },
        startPositions,
        i,
      );
    });
  }

  private spawnNpc(room: Room, s: Spawn, startPositions: Vec3[], fallbackIndex = 0): Npc | null {
    const templet = npcTemplet(s.npcId);
    if (!templet) return null;
    const script =
      (templet.luaFile && findNpcScript(templet.luaFile)) ||
      npcScript(templet.luaFile) ||
      npcStubScript(templet.faceKey || templet.name || String(s.npcId));

    const unit = new Unit();
    unit.kind = "npc";
    unit.npcId = s.npcId;
    unit.name = templet.desc || templet.name || templet.faceKey || script.unitName;
    unit.level = npcStat(s.npcId)?.hardLevel ?? 1;
    const stat = npcStat(s.npcId);
    unit.maxHp = stat?.maxHp ?? 1000;
    unit.hp = unit.maxHp;
    unit.atkPhysic = stat?.atkPhysic ?? 100;
    unit.atkMagic = stat?.atkMagic ?? 100;
    unit.defPhysic = stat?.defPhysic ?? 0;
    unit.defMagic = stat?.defMagic ?? 0;
    unit.level = stat?.hardLevel ?? 1;

    // INIT_PHYSIC
    unit.applyTemplate({
      walkSpeed: script.physic.WALK_SPEED,
      runSpeed: script.physic.RUN_SPEED,
      jumpSpeed: script.physic.JUMP_SPEED,
      dashJumpSpeed: script.physic.DASH_JUMP_SPEED,
      maxGSpeed: Math.abs(script.physic.MAX_G_SPEED ?? 800),
      reloadAccel: script.physic.RELOAD_ACCEL,
      gAccel: script.physic.G_ACCEL,
    });

    // Spawn position: START_POS indexes into the line-map start-position table.
    let pos: Vec3 = { x: 0, y: room.lineMap.landHeight, z: 0 };
    if (s.startPos.length && startPositions.length) {
      const idx = s.startPos[0];
      const p = startPositions[idx] ?? startPositions[fallbackIndex % startPositions.length];
      if (p) pos = { ...p };
    } else if (startPositions.length) {
      const p = startPositions[fallbackIndex % startPositions.length];
      if (p) pos = { ...p };
    }
    unit.pos = pos;
    unit.target = { ...pos };
    unit.rotation.y = s.isRight ? 90 : -90;

    const start = script.initState.START_STATE;
    const state = start && script.states.get(start) ? start : script.initState.WAIT_STATE;
    unit.setState(state ?? "WAIT", physicOf(script, state), damageOf(script, state));

    const npc: Npc = Object.assign(unit, {
      npcId: s.npcId,
      script,
      startPosIndex: s.startPos[0] ?? 0,
      keyCode: s.keyCode,
      isRight: s.isRight,
      noDrop: s.noDrop,
      targetId: null,
      targetCooldown: 0,
      patrolCooldown: 0,
      deadAt: 0,
      stateAnimTime: 0,
      moveWish: null,
      wander: null,
      reactCooldown: 0,
    });
    room.npcs.push(npc);
    return npc;
  }

  addPlayer(room: Room, name: string, send: (m: ServerMessage) => void): Player {
    const unit = new Unit();
    unit.kind = "user";
    unit.name = name;
    unit.level = 1;
    unit.maxHp = 1000;
    unit.hp = 1000;
    unit.maxMp = 200;
    unit.mp = 200;
    const starts = room.lineMap.startPositions;
    const p = starts[0] ?? { x: 0, y: room.lineMap.landHeight, z: 0 };
    unit.pos = { ...p };
    unit.target = { ...p };
    unit.setState("WAIT");
    // Give the player the first few active (type 7) skills so the skill keys work
    // without a full skill-tree UI.
    const skills = activeSkills().slice(0, 6).map((s) => s.id);
    unit.atkPhysic = 300;
    unit.atkMagic = 300;
    const player: Player = {
      id: nextPlayer++,
      name,
      unit,
      send,
      skills,
      deadAt: 0,
      inventory: [],
      equipped: new Map(),
      enchant: new Map(),
      ed: 10000,
      level: 1,
      exp: 0,
      expNext: expForLevel(1),
      sp: 5,
      skillLevels: new Map(),
      quests: new Map(),
      completedQuests: new Set(),
      dungeonClears: 0,
    };
    // starting kit: the basic armor set + a level-1 weapon for this unit type
    for (const id of starterItems(unit.unitType)) {
      this.grantItem(player, id, 1, true, false);
    }
    this.recalcStats(player);
    room.players.set(player.id, player);
    return player;
  }

  /** Give items, equipping anything that lands in a free equipment slot. */
  grantItem(player: Player, itemId: number, count = 1, autoEquip = false, notify = true): boolean {
    const def = item(itemId);
    if (!def) return false;
    const slot = player.inventory.find((s) => s.itemId === itemId);
    if (slot) slot.count += count;
    else player.inventory.push({ itemId, count });
    if (autoEquip && def.equipPosition !== 0 && !player.equipped.has(def.equipPosition)) {
      this.equip(player, itemId, false);
    }
    if (notify) {
      this.sendInventory(player);
      this.refreshQuests(player);
    }
    return true;
  }

  /** Recompute unit stats from the base + equipped items (`m_Stat`). */
  recalcStats(player: Player): void {
    const u = player.unit;
    const hpRatio = u.hp / Math.max(1, u.maxHp);
    let hp = 1000 + (player.level - 1) * 120;
    let atkP = 300 + (player.level - 1) * 18;
    let atkM = 300 + (player.level - 1) * 18;
    let defP = 0;
    let defM = 0;
    // learned skills contribute their `m_Stat` at the learned level
    for (const [id, lvl] of player.skillLevels) {
      const s = skill(id, lvl) ?? skill(id, 1);
      if (!s) continue;
      hp += s.stat.hp;
      atkP += s.stat.atkPhysic;
      atkM += s.stat.atkMagic;
      defP += s.stat.defPhysic;
      defM += s.stat.defMagic;
    }
    for (const [slot, id] of player.equipped) {
      const d = item(id);
      if (!d) continue;
      void slot;
      hp += d.stat.hp;
      atkP += d.stat.atkPhysic;
      atkM += d.stat.atkMagic;
      defP += d.stat.defPhysic;
      defM += d.stat.defMagic;
    }
    // enchant levels: weapons add attack, armour adds defence
    for (const [slot, id] of player.equipped) {
      const lvl = player.enchant.get(id) ?? 0;
      if (!lvl) continue;
      if (slot === 2) {
        atkP += lvl * 40;
        atkM += lvl * 40;
      } else if (slot === 6 || slot === 7) {
        hp += lvl * 40;
      } else {
        defP += lvl * 25;
        defM += lvl * 25;
      }
    }
    // set-item bonuses (`m_SetID` / `m_NeedPartsNum`)
    const sets = setBonuses(player.equipped.values());
    hp += sets.bonus.hp;
    atkP += sets.bonus.atkPhysic;
    atkM += sets.bonus.atkMagic;
    defP += sets.bonus.defPhysic;
    defM += sets.bonus.defMagic;
    u.maxHp = Math.max(1, Math.round(hp));
    u.hp = Math.max(1, Math.round(u.maxHp * hpRatio));
    const mpRatio = u.mp / Math.max(1, u.maxMp);
    u.maxMp = 200 + (player.level - 1) * 12;
    u.mp = Math.round(u.maxMp * mpRatio);
    u.atkPhysic = atkP;
    u.atkMagic = atkM;
    u.defPhysic = defP;
    u.defMagic = defM;
    u.level = player.level;
  }

  private equip(player: Player, itemId: number, notify = true): void {
    const def = item(itemId);
    const held = player.inventory.find((s) => s.itemId === itemId);
    if (!def || !held) return;
    const slot = def.equipPosition;
    if (slot === 0) return;
    const prev = player.equipped.get(slot);
    if (prev != null) player.inventory.push({ itemId: prev, count: 1 });
    player.equipped.set(slot, itemId);
    held.count -= 1;
    if (held.count <= 0) player.inventory.splice(player.inventory.indexOf(held), 1);
    this.recalcStats(player);
    if (notify) this.sendInventory(player);
  }

  private unequip(player: Player, slot: number, notify = true): void {
    const id = player.equipped.get(slot);
    if (id == null) return;
    player.equipped.delete(slot);
    const held = player.inventory.find((s) => s.itemId === id);
    if (held) held.count += 1;
    else player.inventory.push({ itemId: id, count: 1 });
    this.recalcStats(player);
    if (notify) this.sendInventory(player);
  }

  inventoryMessage(player: Player): InventoryState {
    return {
      t: "inventory",
      ed: player.ed,
      level: player.level,
      exp: player.exp,
      items: player.inventory.map((s) => {
        const d = item(s.itemId);
        return {
          itemId: s.itemId,
          count: s.count,
          name: d?.name ?? `#${s.itemId}`,
          enchant: player.enchant.get(s.itemId) ?? 0,
          itemType: d?.itemType ?? 0,
          equipPosition: d?.equipPosition ?? 0,
          price: d?.price ?? 0,
          grade: d?.itemGrade ?? 0,
          stat: d?.stat ?? { hp: 0, atkPhysic: 0, atkMagic: 0, defPhysic: 0, defMagic: 0 },
        };
      }),
      equipped: [...player.equipped].map(([slot, id]) => {
        const d = item(id);
        const set = setOfItem(id);
        return {
          slot,
          slotName: slotName(slot),
          itemId: id,
          name: d?.name ?? `#${id}`,
          setId: set?.id ?? 0,
          setName: set?.name ?? "",
          enchant: player.enchant.get(id) ?? 0,
        };
      }),
      sets: activeSets(player.equipped.values()).map((s) => ({
        id: s.id,
        name: s.name,
        pieces: s.pieces,
        thresholds: s.thresholds,
        tier: s.tier,
      })),
      setBonus: setBonuses(player.equipped.values()).bonus,
    };
  }

  private sendInventory(player: Player): void {
    player.send(this.inventoryMessage(player));
  }

  removePlayer(room: Room, playerId: number): void {
    room.players.delete(playerId);
  }

  // ------------------------------------------------------------------- tick

  tick(room: Room): void {
    room.tick++;
    room.time += TICK_DT;

    for (const npc of room.npcs) {
      if (npc.dead) {
        // defeated monsters come back so the room stays playable
        if (npc.deadAt === 0) npc.deadAt = room.time;
        if (room.time - npc.deadAt >= RESPAWN_SECONDS) this.respawnNpc(room, npc);
        continue;
      }
      this.driveNpc(room, npc);
      npc.frameMove(TICK_DT, room.lineMap);
    }
    for (const player of room.players.values()) {
      this.drivePlayer(room, player);
      player.unit.frameMove(TICK_DT, room.lineMap);
    }

    // combat pass
    this.reportHits(room, tickCombat(room));
    this.updateDungeon(room);
  }

  /**
   * Stage progress: a sub-stage clears when its `CLEAR_COND` is satisfied
   * (`REACH_END` = the end line, `KILL` = every `NPC_ID`, `KEYCODE`, …), which
   * counts as a dungeon clear for quests and advances the room's spawn set.
   */
  private updateDungeon(room: Room): void {
    if (!room.dungeonKey) return;
    const flow = this.dungeonFlow(room);
    if (!flow.length) return;
    const step = flow[room.dungeonStep];
    if (!step) return;
    const alive = [...room.players.values()].filter((p) => !p.unit.dead);
    if (!alive.length) return;
    // only NPCs this room actually spawned can gate the stage
    const spawned = new Set(room.npcs.map((n) => n.npcId));
    const done = step.killNpc.every((id: number) => !spawned.has(id) || room.clearedNpc.has(id));
    if (!done) return;
    room.dungeonStep++;
    room.dungeonClears++;
    for (const p of alive) {
      p.dungeonClears++;
      this.onDungeonClearForQuests(p);
      p.send({ t: "event", kind: "info", text: `stage cleared (${room.dungeonClears})` });
    }
  }

  private dungeonFlow(room: Room) {
    const d = dungeonScripts().find((x) => x.dungeonId === room.dungeonId) ?? dungeonScripts().find((x) => x.file === room.dungeonKey);
    return d?.flow ?? [];
  }

  /** Credit every accepted `DUNGEON_CLEAR` sub-quest with one clear. */
  private onDungeonClearForQuests(player: Player): void {
    let touched = false;
    for (const qid of player.quests.keys()) {
      const q = quest(qid);
      if (!q) continue;
      for (const sid of q.subQuests) {
        const s = subQuest(sid);
        if (!s || s.clearType !== CLEAR_TYPE.DUNGEON_CLEAR) continue;
        const prog = player.quests.get(qid) ?? new Map();
        prog.set(sid, Math.min(s.dungeonClearCount, (prog.get(sid) ?? 0) + 1));
        player.quests.set(qid, prog);
        touched = true;
      }
    }
    if (touched) this.sendQuestLog(player);
  }

  /** Broadcast hit events, then run the kill rewards (EXP / ED / loot). */
  reportHits(room: Room, hits: HitEvent[]): void {
    for (const h of hits) {
      const text = hitToEvent(h);
      for (const p of room.players.values()) p.send({ t: "event", kind: "hit", text });
      if (h.killed) {
        const npc = room.npcs.find((n) => n.id === h.target);
        if (npc) this.onNpcKilled(room, npc, h.attacker);
      }
    }
  }

  /** Loot + experience for the killer. */
  private onNpcKilled(room: Room, npc: Npc, killerId: number): void {
    const killer = [...room.players.values()].find((p) => p.unit.id === killerId);
    if (!killer) return;
    const exp = 15 + npc.level * 6;
    this.grantExp(killer, exp);
    const ed = 20 + Math.round(Math.random() * 30) + npc.level * 2;
    killer.ed += ed;
    // roll a random-item group; keep the drop if the item is usable by this unit
    const groups = randomItemGroups();
    if (groups.length) {
      const g = groups[Math.floor(Math.random() * groups.length)];
      const rolled = rollDrop(g);
      const def = rolled != null ? item(rolled) : undefined;
      if (def && (def.unitType === 0 || def.unitType === killer.unit.unitType) && def.useLevel <= killer.level + 3) {
        this.grantItem(killer, def.id, 1, false);
        killer.send({ t: "event", kind: "loot", text: `dropped ${def.name}` });
      }
    }
    killer.send({ t: "event", kind: "info", text: `+${exp} EXP · +${ed} ED` });
    this.sendInventory(killer);
    this.onNpcKillForQuests(killer, npc);
    this.refreshQuests(killer);
    if (room.clearedNpc && !npc.noDrop) room.clearedNpc.add(npc.npcId);
  }

  private grantExp(player: Player, amount: number): void {
    player.exp += amount;
    while (player.exp >= player.expNext) {
      player.exp -= player.expNext;
      player.level += 1;
      player.expNext = expForLevel(player.level);
      player.sp += 2;
      this.recalcStats(player);
      player.unit.hp = player.unit.maxHp;
      player.send({ t: "event", kind: "level", text: `level up! Lv${player.level} (+2 SP)` });
    }
  }

  /**
   * Enchant an equippable item.  The client has no enchant table (it lives in the
   * online DB), so the curve is an approximation: cost grows quadratically and the
   * success chance falls from 100 % at +0 to ~35 % at +9; failure keeps the level.
   */
  enchantItem(player: Player, itemId: number): string {
    const def = item(itemId);
    if (!def) return `no item ${itemId}`;
    if (def.equipPosition === 0) return `${def.name} cannot be enchanted`;
    const held = player.inventory.find((s) => s.itemId === itemId);
    const equipped = player.equipped.get(def.equipPosition) === itemId;
    if (!held && !equipped) return `${def.name} is not in your inventory`;
    const lvl = player.enchant.get(itemId) ?? 0;
    if (lvl >= 10) return `${def.name} is already +10`;
    const cost = enchantCost(lvl);
    if (player.ed < cost) return `need ${cost} ED`;
    player.ed -= cost;
    const chance = enchantChance(lvl);
    if (Math.random() * 100 < chance) {
      player.enchant.set(itemId, lvl + 1);
      this.recalcStats(player);
      this.sendInventory(player);
      return `enchanted ${def.name} to +${lvl + 1}`;
    }
    this.sendInventory(player);
    return `enchant failed (${def.name} stays +${lvl})`;
  }

  /**
   * Craft one `AddManufactureTemplet` recipe: checks materials + ED, consumes
   * them, and grants the `AddManufactureResultGroup` item.
   */
  craftItem(player: Player, recipeId: number): string {
    const r = craftRecipe(recipeId);
    if (!r) return `no recipe ${recipeId}`;
    if (!r.resultItemId) return `recipe ${recipeId} has no result item`;
    for (const m of r.materials) {
      const held = player.inventory.find((s) => s.itemId === m.itemId)?.count ?? 0;
      if (held < m.count) {
        const d = item(m.itemId);
        return `need ${m.count}× ${d?.name ?? m.itemId} (have ${held})`;
      }
    }
    if (player.ed < r.cost) return `need ${r.cost} ED`;
    for (const m of r.materials) {
      const slot = player.inventory.find((s) => s.itemId === m.itemId);
      if (slot) slot.count -= m.count;
    }
    player.inventory = player.inventory.filter((s) => s.count > 0);
    player.ed -= r.cost;
    const def = item(r.resultItemId);
    this.grantItem(player, r.resultItemId, 1, false);
    this.sendInventory(player);
    return `crafted ${def?.name ?? r.resultItemId}`;
  }

  /** Skill-tree learning. Returns a short human-readable result. */
  learnSkill(player: Player, skillId: number): string {
    const node = skillTreeNode(skillId, player.unit.unitClass);
    if (!node) return `no such skill ${skillId}`;
    if (node.unitClass !== player.unit.unitClass) return `not for class ${player.unit.unitClass}`;
    const cur = player.skillLevels.get(skillId) ?? 0;
    if (cur >= node.maxLevel) return `${skillId} already at max level`;
    for (const pre of node.preceding) {
      if ((player.skillLevels.get(pre) ?? 0) < 1) return `requires skill ${pre} first`;
    }
    if (player.sp < 1) return "not enough SP";
    player.sp -= 1;
    player.skillLevels.set(skillId, cur + 1);
    this.recalcStats(player);
    const def = skill(skillId, cur + 1);
    return `learned ${def?.name ?? skillId} Lv${cur + 1}`;
  }

  // ------------------------------------------------------------------ quests

  /** Progress of one sub-quest for a player. */
  questProgress(player: Player, sub: SubQuestDef): { progress: number; need: number; done: boolean; supported: boolean } {
    const need = Math.max(
      1,
      sub.clearType === CLEAR_TYPE.KILL
        ? sub.killNum
        : sub.clearType === CLEAR_TYPE.COLLECT || sub.clearType === CLEAR_TYPE.COLLECT_ITEM
          ? sub.collectionItemNum
          : sub.clearType === CLEAR_TYPE.DUNGEON_CLEAR
            ? sub.dungeonClearCount
            : 1,
    );
    const supported =
      sub.clearType === CLEAR_TYPE.TALK ||
      sub.clearType === CLEAR_TYPE.KILL ||
      sub.clearType === CLEAR_TYPE.COLLECT ||
      sub.clearType === CLEAR_TYPE.COLLECT_ITEM ||
      sub.clearType === CLEAR_TYPE.DUNGEON_CLEAR;
    let progress = 0;
    if (sub.clearType === CLEAR_TYPE.TALK) {
      const qid = questIdForSub(sub.id);
      const q = qid != null ? player.quests.get(qid) : undefined;
      progress = q?.get(sub.id) ?? 0;
    } else if (sub.clearType === CLEAR_TYPE.COLLECT || sub.clearType === CLEAR_TYPE.COLLECT_ITEM) {
      const held = player.inventory.find((s) => s.itemId === sub.collectionItemId);
      progress = Math.min(need, held?.count ?? 0);
    } else {
      const qid = questIdForSub(sub.id);
      const q = qid != null ? player.quests.get(qid) : undefined;
      progress = q?.get(sub.id) ?? 0;
    }
    return { progress: Math.min(progress, need), need, done: progress >= need, supported };
  }

  private questState(player: Player, q: QuestDef): QuestState {
    if (player.completedQuests.has(q.id)) return "done";
    const prog = player.quests.get(q.id);
    if (!prog) return "available";
    const subs = q.subQuests.map((id) => subQuest(id)).filter((s): s is SubQuestDef => !!s);
    if (subs.length && subs.every((s) => this.questProgress(player, s).done)) return "completable";
    return "active";
  }

  /** Accept / complete / abandon. Returns a message for the event log. */
  handleQuest(player: Player, action: "accept" | "complete" | "abandon", questId: number, npcId: number): string {
    const q = quest(questId);
    if (!q) return `unknown quest ${questId}`;
    if (action === "abandon") {
      player.quests.delete(questId);
      this.sendQuestLog(player);
      return `abandoned ${q.title}`;
    }
    const isStart = npcId === q.startNpcId || q.startNpcId === 0;
    const isEnd = npcId === q.endNpcId || q.endNpcId === 0;
    if (action === "accept") {
      if (player.completedQuests.has(questId) && !q.repeat) return `${q.title} already done`;
      if (player.quests.has(questId)) return `${q.title} already accepted`;
      if (!isStart) return `${q.title} is not started here`;
      if (player.level < q.condition.level) return `requires level ${q.condition.level}`;
      for (const b of q.condition.beforeQuests) {
        if (!player.completedQuests.has(b)) return `requires quest ${b} first`;
      }
      player.quests.set(questId, new Map());
      this.refreshQuests(player);
      this.sendQuestLog(player);
      return `accepted ${q.title}`;
    }
    // complete
    if (!isEnd) return `${q.title} is not finished here`;
    const state = this.questState(player, q);
    if (state !== "completable") return `${q.title} is not complete yet`;
    player.quests.delete(questId);
    player.completedQuests.add(questId);
    const r = q.reward;
    this.grantExp(player, r.exp);
    player.ed += r.ed;
    player.sp += r.sp;
    for (const it of r.items) this.grantItem(player, it.itemId, it.quantity, false, false);
    this.sendInventory(player);
    this.sendQuestLog(player);
    const spPart = r.sp ? `, +${r.sp} SP` : "";
    return `completed ${q.title} (+${r.exp} EXP, +${r.ed} ED${spPart})`;
  }

  /** Recompute item-collection sub-quests (cheap, called on inventory changes). */
  refreshQuests(player: Player): void {
    for (const qid of player.quests.keys()) {
      const q = quest(qid);
      if (!q) continue;
      const subs = q.subQuests.map((s) => subQuest(s)).filter((s): s is SubQuestDef => !!s);
      if (subs.some((s) => s.clearType === CLEAR_TYPE.COLLECT || s.clearType === CLEAR_TYPE.COLLECT_ITEM)) {
        this.sendQuestLog(player);
        return;
      }
    }
  }

  /**
   * Talking to an NPC: completes `TALK` sub-quests, then sends the dialogue
   * (available / active / completable quests) and the shop stock.
   */
  private talkToNpc(player: Player, npc: Npc, room: Room): void {
    let touched = false;
    for (const qid of player.quests.keys()) {
      const q = quest(qid);
      if (!q) continue;
      const prog = player.quests.get(qid) ?? new Map();
      for (const sid of q.subQuests) {
        const s = subQuest(sid);
        if (!s || s.clearType !== CLEAR_TYPE.TALK || s.talkNpcId !== npc.npcId) continue;
        prog.set(sid, 1);
        touched = true;
      }
      player.quests.set(qid, prog);
    }
    if (touched) this.sendQuestLog(player);
    player.send(this.dialogMessage(player, npc.npcId, npc.name || npc.script.unitName));
    void room;
  }

  private sendShop(player: Player, npc: Npc): void {
    const stock = shopForNpc(npc.npcId).length ? shopForNpc(npc.npcId) : defaultShop();
    player.send({
      t: "shop",
      npcId: npc.npcId,
      npcName: npc.name || npc.script.unitName,
      villageId: shopVillageForNpc(npc.npcId),
      items: stock.map((id) => {
        const d = item(id);
        return {
          itemId: id,
          count: 0,
          name: d?.name ?? `#${id}`,
          enchant: 0,
          itemType: d?.itemType ?? 0,
          equipPosition: d?.equipPosition ?? 0,
          price: d?.price ?? 0,
          grade: d?.itemGrade ?? 0,
          stat: d?.stat ?? { hp: 0, atkPhysic: 0, atkMagic: 0, defPhysic: 0, defMagic: 0 },
        };
      }),
    });
  }

  /** NPC dialogue: the quests this NPC can start or finish. */
  dialogMessage(player: Player, npcId: number, npcName: string) {
    return {
      t: "dialog" as const,
      npcId,
      npcName,
      quests: questsForNpc(npcId)
        .filter((q) => q.endNpcId === npcId || q.startNpcId === npcId)
        .map((q) => {
        const st = this.questState(player, q);
        return {
          id: q.id,
          title: q.title,
          state: st,
          startNpc: q.startNpcId,
          endNpc: q.endNpcId,
          text: st === "available" ? q.mainText : st === "done" ? q.thanksText || q.mainText : q.mainText,
          subs: q.subQuests.map((id) => subQuest(id)).filter((s): s is SubQuestDef => !!s).map((s) => {
            const p = this.questProgress(player, s);
            return { id: s.id, desc: s.desc, clearType: s.clearType, progress: p.progress, need: p.need, done: p.done, supported: p.supported };
          }),
        };
        }),
    };
  }

  questLogMessage(player: Player) {
    return {
      t: "questlog" as const,
      completed: [...player.completedQuests].sort((a, b) => a - b),
      quests: [...player.quests.keys()].map((qid) => {
        const q = quest(qid);
        if (!q) return null;
        const st = this.questState(player, q);
        return {
          id: q.id,
          title: q.title,
          state: st,
          startNpc: q.startNpcId,
          endNpc: q.endNpcId,
          subs: q.subQuests.map((id) => subQuest(id)).filter((s): s is SubQuestDef => !!s).map((s) => {
            const p = this.questProgress(player, s);
            return { id: s.id, desc: s.desc, clearType: s.clearType, progress: p.progress, need: p.need, done: p.done, supported: p.supported };
          }),
        };
      }).filter((x): x is NonNullable<typeof x> => !!x),
    };
  }

  private sendQuestLog(player: Player): void {
    player.send(this.questLogMessage(player));
  }

  /** Record a kill against every accepted quest that asks for it. */
  private onNpcKillForQuests(player: Player, npc: Npc): void {
    for (const qid of player.quests.keys()) {
      const q = quest(qid);
      if (!q) continue;
      let touched = false;
      for (const sid of q.subQuests) {
        const s = subQuest(sid);
        if (!s) continue;
        const isKill = s.clearType === CLEAR_TYPE.KILL && s.killNpcIds.includes(npc.npcId);
        const isDungeon = s.clearType === CLEAR_TYPE.DUNGEON_CLEAR;
        if (!isKill && !isDungeon) continue;
        const prog = player.quests.get(qid) ?? new Map();
        const need = isKill ? s.killNum : s.dungeonClearCount;
        prog.set(sid, Math.min(need, (prog.get(sid) ?? 0) + 1));
        player.quests.set(qid, prog);
        touched = true;
      }
      if (touched) this.sendQuestLog(player);
    }
  }

  skillTreeMessage(player: Player) {
    const learned = new Map(player.skillLevels);
    return {
      t: "skilltree" as const,
      unitClass: player.unit.unitClass,
      sp: player.sp,
      learned: [...player.skillLevels].map(([skillId, level]) => {
        const d = skill(skillId, level) ?? skill(skillId, 1);
        const node = skillTreeNode(skillId, player.unit.unitClass);
        return { skillId, level, name: d?.name ?? `#${skillId}`, maxLevel: node?.maxLevel ?? 1 };
      }),
      nodes: skillTreeFor(player.unit.unitClass).map((n) => {
        const def = skill(n.skillId, 1);
        const lvl = learned.get(n.skillId) ?? 0;
        const prereqOk = n.preceding.every((p) => (learned.get(p) ?? 0) >= 1);
        return {
          skillId: n.skillId,
          name: def?.name ?? `#${n.skillId}`,
          desc: def?.desc ?? "",
          tier: n.tier,
          index: n.index,
          maxLevel: n.maxLevel,
          preceding: n.preceding,
          learned: lvl,
          available: prereqOk && lvl < n.maxLevel,
        };
      }),
    };
  }

  /**
   * Players have no Lua state machine — their states come from the client's own
   * state table (`SI_*`) and from damage reactions.  Here we only run the timers
   * that return them to `WAIT` and the death/respawn cycle.
   */
  private drivePlayer(room: Room, player: Player): void {
    const u = player.unit;
    if (u.dead) {
      if (player.deadAt === 0) player.deadAt = room.time;
      if (room.time - player.deadAt >= RESPAWN_SECONDS) {
        const starts = room.lineMap.startPositions;
        const p = starts[0] ?? { x: 0, y: room.lineMap.landHeight, z: 0 };
        u.pos = { ...p };
        u.target = { ...p };
        u.hp = u.maxHp;
        u.mp = u.maxMp;
        u.dead = false;
        u.setState("WAIT");
        player.deadAt = 0;
      }
      return;
    }
    if (u.state === "SKILL" && u.stateAge > 1.0) u.setState("WAIT");
    else if (/^DAMAGE/.test(u.state) && u.stateAge > 0.45) u.setState("WAIT");
    // MP regen
    if (u.mp < u.maxMp) u.mp = Math.min(u.maxMp, u.mp + u.maxMp * 0.02 * TICK_DT);
  }

  /** Bring a defeated NPC back to its spawn point at full health. */
  private respawnNpc(room: Room, npc: Npc): void {
    const start = room.lineMap.startPositions[npc.startPosIndex];
    npc.pos = start ? { ...start } : { ...npc.pos };
    npc.target = { ...npc.pos };
    npc.hp = npc.maxHp;
    npc.dead = false;
    npc.deadAt = 0;
    npc.targetId = null;
    npc.moveWish = null;
    npc.setState("WAIT");
  }

  /** NPC AI: target selection, movement intent, state transitions. */
  private driveNpc(room: Room, npc: Npc): void {
    npc.targetCooldown = Math.max(0, npc.targetCooldown - TICK_DT);
    npc.patrolCooldown = Math.max(0, npc.patrolCooldown - TICK_DT);
    npc.stateAnimTime += TICK_DT;
    npc.reactCooldown = Math.max(0, npc.reactCooldown - TICK_DT);

    // Arrived: stop pushing toward the old destination.
    if (npc.input.move && dist(npc.pos, npc.input.move) < 8) {
      npc.input.move = null;
      npc.input.run = false;
    }
    npc.moveWish = npc.input.move ? { ...npc.input.move } : null;

    // --- target selection (INIT_AI.TARGET)
    const t = npc.script.ai.target;
    const lostRange = t.TARGET_LOST_RANGE ?? 2000;
    let target: Unit | null = null;
    if (npc.targetId != null) {
      const cur = this.findUnit(room, npc.targetId);
      if (cur && !cur.dead && dist(npc.pos, cur.pos) <= lostRange) target = cur;
      else npc.targetId = null;
    }
    if (!target && npc.targetCooldown === 0) {
      const acquire = t.TARGET_RANGE ?? t.TARGET_NEAR_RANGE ?? 1000;
      let best = Infinity;
      for (const p of room.players.values()) {
        if (p.unit.dead) continue;
        const d = dist(npc.pos, p.unit.pos);
        if (d <= acquire && d < best) {
          best = d;
          target = p.unit;
        }
      }
      if (target) {
        npc.targetId = target.id;
        npc.targetCooldown = t.TARGET_INTERVAL ?? 2;
      }
    }

    // --- movement intent (INIT_AI.CHASE_MOVE / PATROL_MOVE)
    const chase = npc.script.ai.chase;
    const patrol = npc.script.ai.patrol;
    if (target) {
      const d = dist(npc.pos, target.pos);
      const gap = chase.DEST_GAP ?? 200;
      if (d > gap) {
        npc.moveWish = { ...target.pos };
        npc.wander = null;
        npc.input.run = d > (chase.MOVE_SPLIT_RANGE ?? 500);
      } else {
        npc.moveWish = null;
        npc.input.run = false;
      }
    } else if (npc.patrolCooldown === 0) {
      // patrol: wander to a random start position within PATROL_RANGE
      const starts = room.lineMap.startPositions;
      if (starts.length) {
        const p = starts[Math.floor(Math.random() * starts.length)];
        if (dist(npc.pos, p) > (patrol.PATROL_RANGE ?? 200) * 0.2) npc.wander = { ...p };
        else npc.wander = null;
      }
      npc.patrolCooldown = patrol.PATROL_COOL_TIME ?? 4;
    }
    if (!npc.moveWish && npc.wander) {
      if (dist(npc.pos, npc.wander) < 12) npc.wander = null;
      else npc.moveWish = { ...npc.wander };
    }

    // --- state transitions
    const st = npc.script.states.get(npc.state);
    if (st) {
      for (let i = 0; i < st.events.length; i++) {
        const ev = st.events[i];
        if (this.eventFires(room, npc, st, ev, i)) {
          npc.setState(ev.next, physicOf(npc.script, ev.next), damageOf(npc.script, ev.next));
          npc.stateAnimTime = 0;
          break;
        }
      }
    }

    // --- motion is authorised by the state: only locomotion states carry speed
    const cur = npc.script.states.get(npc.state);
    if (!cur || !this.stateAllowsMove(cur)) {
      npc.input.move = null;
      npc.input.run = false;
    } else {
      npc.input.move = npc.moveWish ? { ...npc.moveWish } : null;
    }
  }

  /**
   * Does this state move the unit?  In the engine the motion comes from the state's
   * `SPEED_X`/`PASSIVE_SPEED_X` and the AI_* transitions; `WAIT`/`ATTACK_*` have
   * `SPEED_X = 0` and hold position.
   */
  private stateAllowsMove(st: StateDef): boolean {
    const n = st.name.toUpperCase();
    if (/(WALK|DASH|JUMP|RUN|ESCAPE|PATROL|FLY)/.test(n)) return true;
    const spx = st.raw.SPEED_X;
    if (typeof spx === "number" && spx !== 0) return true;
    return st.passiveSpeedX !== undefined;
  }

  /**
   * Should this EVENT_PROCESS entry fire?
   *
   * Each entry has its own re-check interval, `EVENT_INTERVAL_TIME{n}` (seconds,
   * default 2), which the engine uses as a per-event cooldown.  SCT_CONDITION_TABLE
   * (7) names a `CT_*` table the Lua corpus does not define (see npc.ts); in the
   * original it gated the transition on target distance / probability, so we
   * approximate that intent from the destination state name — which is how the
   * scripts are written (`…_ATTACK_A_COMBO1`, `…_WALK`, `…_DASH`, `…_JUMP_UP`).
   */
  private eventFires(
    room: Room,
    npc: Npc,
    st: StateDef,
    ev: { type: number; next: string },
    index: number,
  ): boolean {
    const next = ev.next;
    if (!next) return false;
    const raw = st.raw as Record<string, unknown>;
    const interval = num(raw[`EVENT_INTERVAL_TIME${index}`], 2);
    if (npc.stateAnimTime < interval) return false;
    switch (ev.type) {
      case SCT.MOTION_END:
        return npc.stateAnimTime >= (st.animWaitTime ?? DEFAULT_ANIM_TIME);
      case SCT.FOOT_ON_LINE_FALSE_DOWN:
        return !npc.onGround;
      case SCT.FOOT_ON_LINE_TRUE:
        return npc.onGround;
      case SCT.POSITIVE_Y_SPEED:
        return npc.speedY > 0;
      case SCT.NEGATIVE_Y_SPEED:
        return npc.speedY <= 0;
      case SCT.AI_WAIT:
        return npc.moveWish == null;
      case SCT.AI_WALK:
      case SCT.AI_JUMP:
      case SCT.AI_JUMP_DIR:
      case SCT.AI_DIR_CHANGE:
        return npc.moveWish != null;
      case SCT.AI_DASH:
        return npc.moveWish != null && npc.input.run;
      case SCT.AI_DOWN:
      case SCT.AI_DOWN_DIR:
        return !npc.onGround;
      case SCT.CONDITION_TABLE:
      case SCT.CONDITION_FUNCTION:
      case SCT.AI_SELF_COMMAND_TRANSIT:
        return this.aiWants(npc, next);
      default:
        return false;
    }
  }

  /** Approximate the missing `CT_*` condition tables from the destination name. */
  private aiWants(npc: Npc, next: string): boolean {
    const n = next.toUpperCase();
    const hasTarget = npc.targetId != null;
    const wantsMove = npc.moveWish != null;
    if (n.includes("ATTACK") || n.includes("COMBO")) return hasTarget;
    if (n.includes("GUARD")) return hasTarget;
    if (n.includes("DASH")) return wantsMove;
    if (n.includes("JUMP")) return wantsMove || npc.targetId != null;
    if (n.includes("WALK")) return wantsMove;
    if (n.includes("WAIT")) return !wantsMove;
    if (n.includes("DAMAGE") || n.includes("DYING") || n.includes("WIN") || n.includes("START")) return true;
    return hasTarget;
  }

  /**
   * Play the NPC's damage reaction — the `INIT_STATE` table maps a hit class
   * (`SMALL_DAMAGE_LAND_FRONT`, `FLY_DAMAGE_BACK`, …) to a state.
   */
  npcReact(room: Room, npc: Npc, attacker: Unit | null, big: boolean): void {
    if (npc.dead || npc.reactCooldown > 0) return;
    const init = npc.script.initState;
    const fromFront = attacker ? attacker.pos.x >= npc.pos.x : true;
    const key = npc.onGround
      ? big
        ? fromFront
          ? "BIG_DAMAGE_LAND_FRONT"
          : "BIG_DAMAGE_LAND_BACK"
        : fromFront
          ? "SMALL_DAMAGE_LAND_FRONT"
          : "SMALL_DAMAGE_LAND_BACK"
      : fromFront
        ? "FLY_DAMAGE_FRONT"
        : "FLY_DAMAGE_BACK";
    const next = init[key];
    if (!next || !npc.script.states.has(next)) return;
    npc.setState(next, physicOf(npc.script, next), damageOf(npc.script, next));
    npc.stateAnimTime = 0;
    npc.reactCooldown = 0.6;
  }

  private findUnit(room: Room, id: number): Unit | null {
    for (const n of room.npcs) if (n.id === id) return n;
    for (const p of room.players.values()) if (p.unit.id === id) return p.unit;
    return null;
  }

  // -------------------------------------------------------------- snapshot

  snapshot(room: Room, _playerId: number, full: boolean): ServerMessage {
    const units = [
      ...[...room.players.values()].map((p) => p.unit.snapshot()),
      ...room.npcs.map((n) => n.snapshot()),
    ];
    const msg: WorldSnapshot = {
      t: "snapshot",
      tick: room.tick,
      time: round3(room.time),
      worldId: room.worldId,
      worldName: room.worldName,
      landHeight: room.lineMap.landHeight,
      units,
    };
    if (full) {
      msg.lineMap = {
        file: room.lineMap.file,
        landHeight: room.lineMap.landHeight,
        segments: room.lineMap.segments,
        startPositions: room.lineMap.startPositions,
        teamStartPositions: room.lineMap.teamStartPositions,
      };
    }
    return msg;
  }

  handle(player: Player, room: Room, msg: ClientMessage): void {
    switch (msg.t) {
      case "input": {
        player.unit.input.move = msg.move ? { ...msg.move } : null;
        player.unit.input.run = msg.run;
        player.unit.input.jump = msg.jump;
        if (msg.jump) player.unit.onGround = true; // let frameMove perform the jump
        break;
      }
      case "skill": {
        const res = castSkill(player, room, msg.skillId, 1);
        if (typeof res === "string") {
          player.send({ t: "event", kind: "skill", text: res });
        } else {
          for (const h of res) {
            const npc = room.npcs.find((n) => n.id === h.target);
            if (npc) this.npcReact(room, npc, player.unit, h.damage > npc.maxHp * 0.2);
          }
          this.reportHits(room, res);
          if (!res.length) player.send({ t: "event", kind: "skill", text: `skill ${msg.skillId} (no target in range)` });
        }
        break;
      }
      case "chat":
        for (const p of room.players.values()) p.send({ t: "event", kind: "chat", text: `${player.name}: ${msg.text}` });
        break;
      case "dialog": {
        const target = this.findUnit(room, msg.targetId);
        const npc = target ? room.npcs.find((n) => n.id === target.id) : undefined;
        if (!npc) break;
        this.talkToNpc(player, npc, room);
        break;
      }
      case "quest": {
        const npc = room.npcs.find((n) => n.npcId === (msg as { npcId?: number }).npcId);
        const text = this.handleQuest(player, msg.action, msg.questId, npc?.npcId ?? 0);
        player.send({ t: "event", kind: "info", text });
        break;
      }
      case "interact": {
        const target = this.findUnit(room, msg.targetId);
        if (!target) break;
        player.unit.target = { ...target.pos };
        const npc = room.npcs.find((n) => n.id === target.id);
        if (npc) this.talkToNpc(player, npc, room);
        break;
      }
      case "shop": {
        const npc = room.npcs.find((n) => n.npcId === msg.npcId);
        if (npc) this.sendShop(player, npc);
        break;
      }
      case "craftlist": {
        const village = msg.villageId >= 10000 ? craftVillageForShop(msg.villageId) : msg.villageId;
        const recipes = recipesForVillage(village);
        player.send({
          t: "craftlist",
          villageId: village,
          recipes: recipes.map((r) => ({
            id: r.id,
            cost: r.cost,
            type: r.type,
            resultItemId: r.resultItemId,
            materials: r.materials,
          })),
        });
        break;
      }
      case "equip": {
        const held = player.inventory.find((s) => s.itemId === msg.itemId);
        const def = held ? item(msg.itemId) : undefined;
        if (!held || !def || def.equipPosition === 0) {
          player.send({ t: "event", kind: "info", text: "cannot equip that" });
          break;
        }
        this.equip(player, msg.itemId);
        break;
      }
      case "unequip": {
        this.unequip(player, msg.slot);
        break;
      }
      case "use": {
        const held = player.inventory.find((s) => s.itemId === msg.itemId);
        const def = held ? item(msg.itemId) : undefined;
        if (!held || !def) break;
        if (def.itemType === 5) {
          // consumable: the original effect table is not in the client data, so
          // restore HP/MP proportionally to the item grade.
          const amount = 100 + def.itemGrade * 60;
          player.unit.heal(amount);
          player.unit.mp = Math.min(player.unit.maxMp, player.unit.mp + amount / 2);
          held.count -= 1;
          if (held.count <= 0) player.inventory.splice(player.inventory.indexOf(held), 1);
          player.send({ t: "event", kind: "info", text: `used ${def.name}` });
          this.sendInventory(player);
        } else {
          this.equip(player, msg.itemId);
        }
        break;
      }
      case "buy": {
        const stock = shopForNpc(msg.npcId).length ? shopForNpc(msg.npcId) : defaultShop();
        const def = item(msg.itemId);
        if (!def || !stock.includes(msg.itemId)) {
          player.send({ t: "event", kind: "info", text: "not for sale here" });
          break;
        }
        if (player.ed < def.price) {
          player.send({ t: "event", kind: "info", text: `need ${def.price} ED` });
          break;
        }
        player.ed -= def.price;
        this.grantItem(player, msg.itemId, 1, true);
        player.send({ t: "event", kind: "info", text: `bought ${def.name}` });
        break;
      }
      case "enchant": {
        const text = this.enchantItem(player, msg.itemId);
        player.send({ t: "event", kind: "info", text });
        break;
      }
      case "craft": {
        const text = this.craftItem(player, msg.recipeId);
        player.send({ t: "event", kind: "info", text });
        break;
      }
      case "learn": {
        const msg2 = this.learnSkill(player, msg.skillId);
        player.send({ t: "event", kind: "info", text: msg2 });
        if (!msg2.startsWith("learned")) break;
        player.send(this.skillTreeMessage(player));
        this.sendInventory(player);
        break;
      }
      case "setclass": {
        player.unit.unitClass = msg.unitClass;
        this.recalcStats(player);
        player.send({ t: "event", kind: "info", text: `class ${msg.unitClass}` });
        player.send(this.skillTreeMessage(player));
        break;
      }
      case "sell": {
        const held = player.inventory.find((s) => s.itemId === msg.itemId);
        const def = held ? item(msg.itemId) : undefined;
        if (!held || !def) break;
        if (player.equipped.has(def.equipPosition) && player.equipped.get(def.equipPosition) === def.id) {
          player.send({ t: "event", kind: "info", text: "unequip it first" });
          break;
        }
        held.count -= 1;
        if (held.count <= 0) player.inventory.splice(player.inventory.indexOf(held), 1);
        player.ed += Math.max(1, Math.round(def.price * 0.4));
        player.send({ t: "event", kind: "info", text: `sold ${def.name}` });
        this.sendInventory(player);
        break;
      }
      case "ping":
        player.send({ t: "pong", ts: msg.ts });
        break;
      default:
        break;
    }
  }
}

/** Experience needed to leave `level` (a simple curve; the original tables live in
 *  the DB, not the client). */
/** ED cost of going from `lvl` to `lvl + 1`. */
export function enchantCost(lvl: number): number {
  return Math.round(150 * Math.pow(lvl + 1, 1.8));
}

/** Success chance (percent) of going from `lvl` to `lvl + 1`. */
export function enchantChance(lvl: number): number {
  return Math.max(25, Math.round(100 - lvl * 7));
}

export function expForLevel(level: number): number {
  return Math.round(120 * Math.pow(level, 1.6));
}

/** The level-1 basic armor/weapon set for a unit type (`m_UnitType`). */
export function starterItems(unitType: number): number[] {
  const out: number[] = [];
  for (const it of items()) {
    if (it.useLevel > 1 || it.unitType !== unitType) continue;
    if (it.equipPosition === 0) continue;
    out.push(it.id);
    if (out.length >= 8) break;
  }
  return out;
}

function physicOf(script: NpcScript, state: string | undefined): Record<string, number> {
  if (!state) return {};
  const s = script.states.get(state);
  if (!s) return {};
  const out: Record<string, number> = {};
  if (s.speedX !== undefined) out.speedX = s.speedX;
  if (s.speedY !== undefined) out.speedY = s.speedY;
  if (s.passiveSpeedX !== undefined) out.passiveSpeedX = s.passiveSpeedX;
  if (s.passiveSpeedY !== undefined) out.passiveSpeedY = s.passiveSpeedY;
  if (s.downAccel !== undefined) out.downAccel = s.downAccel;
  if (s.gAccel !== undefined) out.gAccel = s.gAccel;
  return out;
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Ground height helper re-exported for the debug API. */
export { groundHeight };
