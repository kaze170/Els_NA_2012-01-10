/**
 * NPC scripts — the Lua-authored state machine.
 *
 * Source of truth: docs/npc_data.json (983 scripts) plus docs/unit_physics.md.
 *
 * Each script defines
 *   INIT_PHYSIC   7 speed/gravity fields
 *   INIT_STATE    START_STATE / WAIT_STATE / damage-state mapping
 *   INIT_AI       TARGET / CHASE_MOVE / PATROL_MOVE / ESCAPE_MOVE parameters
 *   <UNIT>_<STATE>  per-state table with ANIM_NAME, SPEED_X/Y, EVENT_PROCESS, …
 *
 * EVENT_PROCESS entries are `{ SCT_type, next_state, condition_table }` where the
 * type is a STATE_CHANGE_TYPE enum value:
 *   0 NONE, 1 MOTION_END, 2 FOOT_ON_LINE_FALSE_DOWN, 3 FOOT_ON_LINE_TRUE,
 *   4 POSITIVE_Y_SPEED, 5 NEGATIVE_Y_SPEED, 6 CONDITION_FUNCTION, 7 CONDITION_TABLE,
 *   8 AI_MESSAGE_BEGIN, 9 AI_WAIT, 10 AI_WALK, 11 AI_DASH, 12 AI_JUMP,
 *   13 AI_DOWN, 14 AI_JUMP_DIR, 15 AI_DOWN_DIR, 16 AI_DIR_CHANGE,
 *   17..24 AI_FLY_*, 25 AI_SELF_COMMAND_TRANSIT, 26 AI_MESSAGE_END
 *
 * NOTE: the `CT_*` condition tables named by SCT_CONDITION_TABLE are looked up as
 * globals by `sub_55A7E0`, but no `CT_` global is defined anywhere in the decrypted
 * Lua corpus (verified by scanning all 2,999 scripts).  The engine therefore sees a
 * missing table and skips the transition.  For the reimplementation we treat
 * SCT_CONDITION_TABLE as an unconditional transition so the AI still functions.
 */
import { family, num, str } from "./data";

export const SCT = {
  NONE: 0,
  MOTION_END: 1,
  FOOT_ON_LINE_FALSE_DOWN: 2,
  FOOT_ON_LINE_TRUE: 3,
  POSITIVE_Y_SPEED: 4,
  NEGATIVE_Y_SPEED: 5,
  CONDITION_FUNCTION: 6,
  CONDITION_TABLE: 7,
  AI_MESSAGE_BEGIN: 8,
  AI_WAIT: 9,
  AI_WALK: 10,
  AI_DASH: 11,
  AI_JUMP: 12,
  AI_DOWN: 13,
  AI_JUMP_DIR: 14,
  AI_DOWN_DIR: 15,
  AI_DIR_CHANGE: 16,
  AI_FLY_FRONT: 17,
  AI_FLY_FRONT_UP: 18,
  AI_FLY_FRONT_DOWN: 19,
  AI_FLY_BACK: 20,
  AI_FLY_BACK_UP: 21,
  AI_FLY_BACK_DOWN: 22,
  AI_FLY_UP: 23,
  AI_FLY_DOWN: 24,
  AI_SELF_COMMAND_TRANSIT: 25,
  AI_MESSAGE_END: 26,
} as const;

export interface StateEvent {
  type: number;
  next: string;
  conditionTable: string;
  /** raw condition table entry, when present */
  cond: Record<string, unknown> | null;
}

export interface StateDef {
  name: string;
  anim: string;
  playType: number;
  transition: boolean;
  speedX: number | undefined;
  speedY: number | undefined;
  passiveSpeedX: number | undefined;
  passiveSpeedY: number | undefined;
  downAccel: number | undefined;
  gAccel: number | undefined;
  animSpeed: number | undefined;
  animWaitTime: number | undefined;
  events: StateEvent[];
  raw: Record<string, unknown>;
}

export interface AiParams {
  target: Record<string, number>;
  chase: Record<string, number>;
  patrol: Record<string, number>;
  escape: Record<string, number>;
}

export interface NpcScript {
  file: string;
  unitName: string;
  physic: Record<string, number>;
  initState: Record<string, string>;
  ai: AiParams;
  states: Map<string, StateDef>;
  /** globals that are not state tables (INIT_*, CT_*, …) */
  extra: Record<string, unknown>;
}

const cache = new Map<string, NpcScript>();

export function npcScripts(): NpcScript[] {
  const out: NpcScript[] = [];
  for (const f of family("npc_data").files) out.push(load(f.file, f.globals as Record<string, unknown>));
  return out;
}

export function npcScript(file: string): NpcScript | undefined {
  const hit = cache.get(file);
  if (hit) return hit;
  const entry = family("npc_data").files.find((f) => f.file === file);
  if (!entry) return undefined;
  return load(file, entry.globals as Record<string, unknown>);
}

/** Find a script by its bare file name (e.g. "ANCIENT_CRAB.lua"). */
export function findNpcScript(name: string): NpcScript | undefined {
  const bare = name.replace(/^data\d+\//, "");
  for (const f of family("npc_data").files) {
    if (f.file.replace(/^data\d+\//, "") === bare) return npcScript(f.file);
  }
  return undefined;
}

/**
 * A stand-in script for NPCs that have a template but no Lua state machine
 * (the village quest givers only carry `LUA_FILE_NAME_UI`).  They just stand at
 * their start position, which is all a dialogue/trade interaction needs.
 */
export function npcStubScript(unitName: string): NpcScript {
  const wait: StateDef = {
    name: "WAIT",
    anim: "Wait",
    playType: 0,
    transition: false,
    speedX: 0,
    speedY: 0,
    passiveSpeedX: undefined,
    passiveSpeedY: undefined,
    downAccel: undefined,
    gAccel: undefined,
    animSpeed: undefined,
    animWaitTime: undefined,
    events: [],
    raw: { ANIM_NAME: "Wait", SPEED_X: 0, SPEED_Y: 0 },
  };
  return {
    file: `<stub>/${unitName}.lua`,
    unitName,
    physic: {},
    initState: { START_STATE: "WAIT", WAIT_STATE: "WAIT" },
    ai: { target: {}, chase: {}, patrol: {}, escape: {} },
    states: new Map([["WAIT", wait]]),
    extra: {},
  };
}

function load(file: string, globals: Record<string, unknown>): NpcScript {
  const hit = cache.get(file);
  if (hit) return hit;

  const physic: Record<string, number> = {};
  const initState: Record<string, string> = {};
  const ai: AiParams = { target: {}, chase: {}, patrol: {}, escape: {} };
  const states = new Map<string, StateDef>();
  const extra: Record<string, unknown> = {};

  const p = globals.INIT_PHYSIC as Record<string, unknown> | undefined;
  if (p) for (const [k, v] of Object.entries(p)) physic[k] = num(v);

  const is = globals.INIT_STATE as Record<string, unknown> | undefined;
  if (is) for (const [k, v] of Object.entries(is)) initState[k] = str(v);

  const a = globals.INIT_AI as Record<string, unknown> | undefined;
  if (a) {
    for (const key of ["TARGET", "CHASE_MOVE", "PATROL_MOVE", "ESCAPE_MOVE"] as const) {
      const o = (a[key] ?? {}) as Record<string, unknown>;
      const dst = key === "TARGET" ? ai.target : key === "CHASE_MOVE" ? ai.chase : key === "PATROL_MOVE" ? ai.patrol : ai.escape;
      for (const [k, v] of Object.entries(o)) dst[k] = num(v);
    }
  }

  for (const [name, raw] of Object.entries(globals)) {
    if (!name.includes("_") || name.startsWith("INIT_")) continue;
    if (name === "INIT_PHYSIC" || name === "INIT_STATE" || name === "INIT_AI") continue;
    if (name === "INIT_SYSTEM" || name === "INIT_DEVICE" || name === "INIT_MOTION" || name === "INIT_COMPONENT") continue;
    if (name === "INIT_COMMON_RANDOM_STATE") continue;
    if (!raw || typeof raw !== "object") continue;
    const t = raw as Record<string, unknown>;
    // A state table must carry at least one recognised state key.
    if (t.ANIM_NAME === undefined && t.EVENT_PROCESS === undefined && t.SPEED_X === undefined) {
      extra[name] = t;
      continue;
    }
    states.set(name, buildState(name, t));
  }

  const unitName = file.replace(/^data\d+\//, "").replace(/\.lua$/, "");
  const script: NpcScript = { file, unitName, physic, initState, ai, states, extra };
  cache.set(file, script);
  return script;
}

function buildState(name: string, t: Record<string, unknown>): StateDef {
  const events: StateEvent[] = [];
  const ep = t.EVENT_PROCESS as Record<string, unknown> | undefined;
  if (ep) {
    for (const key of Object.keys(ep).sort((x, y) => Number(x) - Number(y))) {
      const e = ep[key] as Record<string, unknown> | undefined;
      if (!e) continue;
      const type = num(e["1"], SCT.NONE);
      const next = str(e["2"]);
      const conditionTable = str(e["3"]);
      let cond: Record<string, unknown> | null = null;
      if (conditionTable) {
        // The named table is not present in the Lua corpus; keep the raw entry.
        cond = { name: conditionTable };
      }
      events.push({ type, next, conditionTable, cond });
    }
  }
  return {
    name,
    anim: str(t.ANIM_NAME),
    playType: num(t.PLAY_TYPE),
    transition: num(t.TRANSITION) === 1,
    speedX: numOrNull(t.SPEED_X),
    speedY: numOrNull(t.SPEED_Y),
    passiveSpeedX: numOrNull(t.PASSIVE_SPEED_X),
    passiveSpeedY: numOrNull(t.PASSIVE_SPEED_Y),
    downAccel: numOrNull(t.DOWN_ACCEL),
    gAccel: numOrNull(t.G_ACCEL),
    animSpeed: numOrNull(t.ANIM_SPEED),
    animWaitTime: numOrNull(t.ANIM_WAIT_TIME),
    events,
    raw: t,
  };
}

function numOrNull(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** Default animation length used when a state has no explicit timing. */
export const DEFAULT_ANIM_TIME = 0.8;

/** Parse a state's `DAMAGE_DATA` + `ATTACK_TIME{n}` into the combat model. */
export function damageOf(script: NpcScript, state: string | undefined): import("./unit").DamageData | null {
  if (!state) return null;
  const s = script.states.get(state);
  if (!s) return null;
  const d = s.raw.DAMAGE_DATA as Record<string, unknown> | undefined;
  if (!d) return null;
  const dmg = (d.DAMAGE ?? {}) as Record<string, unknown>;
  let start = 0.2;
  let end = 0.6;
  for (const [k, v] of Object.entries(s.raw)) {
    if (!k.startsWith("ATTACK_TIME")) continue;
    if (v && typeof v === "object") {
      const t = v as Record<string, unknown>;
      start = num(t["1"], start);
      end = num(t["2"], end);
      break;
    }
  }
  const back = (d.BACK_SPEED_X as number | undefined) ?? 0;
  return {
    damageType: num(d.DAMAGE_TYPE),
    hitType: num(d.HIT_TYPE),
    reactType: num(d.REACT_TYPE),
    physic: num(dmg.PHYSIC),
    magic: num(dmg.MAGIC),
    attackStart: start,
    attackEnd: end,
    backSpeedX: back,
    backSpeedY: num(d.BACK_SPEED_Y),
  };
}
