/**
 * World / dungeon data.
 *
 * Three sources:
 *   docs/world_data.json     467 worlds: worldID -> dataFileName
 *   docs/worlds.json         505 world-stage scripts: line map, light, BGM, meshes
 *   docs/dungeon_stages.json 220 dungeon scripts: STAGE_LIST with NPC spawn groups
 *   docs/npc_templet.json    1,060 NPC templates (LUA_FILE_NAME -> NPC script)
 *   docs/npc_data.json       983 NPC behaviour scripts
 */
import { family, num, str } from "./data";
import { findLineMap, type LineMap } from "./linemap";

export interface WorldDef {
  worldID: number;
  worldName: string;
  dataFileName: string;
}

export interface NpcTemplet {
  npcId: number;
  name: string;
  desc: string;
  luaFile: string;
  model: string;
  motion: string;
  classType: number;
  isNpc: boolean;
  /** `NPC_FACE_TEXTURE_KEY` — the name on the dialogue portrait ("Anne", …) */
  faceKey: string;
}

export interface NpcStat {
  npcId: number;
  maxHp: number;
  atkPhysic: number;
  atkMagic: number;
  defPhysic: number;
  defMagic: number;
  damageType: number;
  hardLevel: number;
  accuracy: number;
  avoidance: number;
  scanNearRange: number;
  scanRate: number;
}

export interface Spawn {
  npcId: number;
  startPos: number[];
  active: boolean;
  gageBar: boolean;
  keyCode: number;
  isRight: boolean;
  siegeMode: boolean;
  noDrop: boolean;
}

export interface SubStage {
  name: string;
  startLineSet: number;
  mainLineSet: number;
  endLineSet: number;
  goType: number;
  clearCond: Record<string, unknown>[];
  npcGroup: Spawn[];
  raw: Record<string, unknown>;
}

export interface Stage {
  name: string;
  worldId: number;
  startMotion: number;
  readyNpc: number[];
  subStages: Map<string, SubStage>;
  raw: Record<string, unknown>;
}

export interface DungeonScript {
  file: string;
  /** DUNGEON_MAP.STAGE{n}.SUB_STAGE{m} = {1: worldID, 2: lineSet} */
  dungeonMap: Record<string, Record<string, Record<string, unknown>>>;
  stages: Map<string, Stage>;
  /** the first stage of the room, in the order the script declares it */
  entryStage: string | null;
  /** stages reachable from the entry stage's first sub-stage, in order */
  flow: {
    stage: string;
    subStage: string;
    worldId: number;
    kind: number;
    killNpc: number[];
    keyCode: number;
    keyCodeCount: number;
    time: number;
    portalLine: number;
    lineSets: LineSets;
  }[];
  /** `dungeonID` from `AddDungeonData` (the same id quests use in `m_eDungeonID`) */
  dungeonId: number | null;
}

/** Line-set indexes a sub-stage declares. */
export interface LineSets {
  start: number;
  main: number;
  end: number;
}

/** One stage reachable from a sub-stage's clear condition. */
export interface NextStage {
  toStage: number;
  subStage: number;
  lineSet: number;
  /** percent of the party required to agree, 0 = nobody */
  agree: number;
}

/**
 * Clear-condition kinds, from the `1:` field of `CLEAR_COND{n}`:
 * 0 = reach the end line, 1 = activate an `NPC_KEYCODE`, 3 = kill `NPC_ID`,
 * 4 = `NPC_KEYCODE_AND_COUNT`, 5 = use `PORTAL_LINE_INDEX`, 6 = `CLEAR_TIME`.
 */
export const CLEAR_KIND = { REACH_END: 0, KEYCODE: 1, KILL: 3, KEYCODE_COUNT: 4, PORTAL: 5, CLEAR_TIME: 6 } as const;

/** Clear condition of a sub-stage. */
export interface ClearCond {
  kind: number;
  /** NPC ids that must be defeated (empty = just reach the end) */
  killNpc: number[];
  next: NextStage[];
  /** `CLEAR_TIME` in seconds (kind 6) */
  time: number;
  /** `PORTAL_LINE_INDEX` (kind 5) */
  portalLine: number;
  /** `NPC_KEYCODE` / count (kind 1 / 4) */
  keyCode: number;
  keyCodeCount: number;
}

export interface StageFlow {
  worldId: number;
  lineSets: LineSets;
  clear: ClearCond;
}

export interface WorldStage {
  file: string;
  lineMapFile: string | null;
  bgm: string | null;
  lightPos: [number, number, number] | null;
  lightColor: [number, number, number] | null;
  originColor: [number, number, number] | null;
  fog: Record<string, unknown> | null;
  meshes: { name: string; xmesh: string; pos: [number, number, number]; layer: number }[];
  layers: { name: string; layer: number }[];
  raw: Record<string, unknown[][]>;
}

// ---------------------------------------------------------------------- index

const worldDefs = new Map<number, WorldDef>();
const npcTemplets = new Map<number, NpcTemplet>();
const npcStats = new Map<number, NpcStat>();
const npcByLuaFile = new Map<string, NpcTemplet>();
const dungeons: DungeonScript[] = [];
const worldStages = new Map<string, WorldStage>();
const worldStageByLineMap = new Map<string, WorldStage>();

export function loadWorldDefs(): void {
  if (worldDefs.size) return;
  for (const f of family("world_data").files) {
    for (const a of f.calls["g_pWorldManager.AddWorldData"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const w = {
        worldID: num(t.worldID),
        worldName: str(t.worldName),
        dataFileName: str(t.dataFileName),
      };
      worldDefs.set(w.worldID, w);
    }
  }
}

export function worlds(): WorldDef[] {
  loadWorldDefs();
  return [...worldDefs.values()].sort((a, b) => a.worldID - b.worldID);
}

export function worldByID(id: number): WorldDef | undefined {
  loadWorldDefs();
  return worldDefs.get(id);
}

export function loadNpcTemplets(): void {
  if (npcTemplets.size) return;
  for (const f of family("npc_templet").files) {
    for (const a of f.calls["g_pUnitManager.AddNPCTemplet"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const n: NpcTemplet = {
        npcId: num(t.NPC_ID),
        name: str(t.NAME),
        desc: str(t.DESC),
        luaFile: str(t.LUA_FILE_NAME),
        model: str(t.MODEL0),
        motion: str(t.MOTION),
        classType: num(t.CLASS_TYPE),
        isNpc: num(t.IS_NPC) === 1,
        faceKey: str(t.NPC_FACE_TEXTURE_KEY),
      };
      npcTemplets.set(n.npcId, n);
      if (n.luaFile) npcByLuaFile.set(n.luaFile.replace(/\.lua$/i, ""), n);
    }
    for (const a of f.calls["g_pUnitManager.AddNPCStat"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const s: NpcStat = {
        npcId: num(t.NPC_ID),
        maxHp: num(t.MAX_HP),
        atkPhysic: num(t.ATK_PHYSIC),
        atkMagic: num(t.ATK_MAGIC),
        defPhysic: num(t.DEF_PHYSIC),
        defMagic: num(t.DEF_MAGIC),
        damageType: num(t.DAMAGE_TYPE),
        hardLevel: num(t.HARD_LEVEL),
        accuracy: num(t.ACCURACY),
        avoidance: num(t.AVOIDANCE),
        scanNearRange: num(t.SCAN_NEAR_RANGE),
        scanRate: num(t.SCAN_RATE),
      };
      npcStats.set(s.npcId, s);
    }
  }
}

export function npcTemplet(id: number): NpcTemplet | undefined {
  loadNpcTemplets();
  return npcTemplets.get(id);
}

export function npcTempletList(): NpcTemplet[] {
  loadNpcTemplets();
  return [...npcTemplets.values()];
}

export function npcStat(id: number): NpcStat | undefined {
  loadNpcTemplets();
  return npcStats.get(id);
}

export function npcCount(): number {
  loadNpcTemplets();
  return npcTemplets.size;
}

// ------------------------------------------------------------------ world stage

export function loadWorldStages(): void {
  if (worldStages.size) return;
  for (const f of family("worlds").files) {
    const raw = f.calls as Record<string, unknown[][]>;
    const ws: WorldStage = {
      file: f.file,
      lineMapFile: null,
      bgm: null,
      lightPos: null,
      lightColor: null,
      originColor: null,
      fog: null,
      meshes: [],
      layers: [],
      raw,
    };
    for (const a of raw["g_pWorld.SetLineMap"] ?? []) {
      const v = a[0];
      if (typeof v === "string") ws.lineMapFile = v;
    }
    for (const a of raw["g_pWorld.SetBGM"] ?? []) {
      const v = a[0];
      if (typeof v === "string") ws.bgm = v;
    }
    for (const a of raw["g_pWorld.SetLightPos"] ?? []) {
      if (Array.isArray(a)) ws.lightPos = [num(a[0]), num(a[1]), num(a[2])];
    }
    for (const a of raw["g_pWorld.SetLightColor_LUA"] ?? []) {
      if (Array.isArray(a)) ws.lightColor = [num(a[0]), num(a[1]), num(a[2])];
    }
    for (const a of raw["g_pWorld.SetOriginColor_LUA"] ?? []) {
      if (Array.isArray(a)) ws.originColor = [num(a[0]), num(a[1]), num(a[2])];
    }
    for (const a of raw["g_pWorld.SetFogWorld"] ?? []) {
      if (a[0] && typeof a[0] === "object") ws.fog = a[0] as Record<string, unknown>;
    }
    // Object meshes are created then configured; the recorder interleaves the calls.
    let current = "";
    for (const [name, list] of Object.entries(raw)) {
      if (name === "g_pWorld.CreateObjectMesh" || name === "g_pWorld.CreateObjectSkinMesh") {
        for (const a of list) if (typeof a[0] === "string") current = a[0];
      } else if (name === "g_pObjectMesh.SetXMesh" || name === "g_pObjectSkinMesh.AddXSkinModel") {
        for (const a of list) {
          if (typeof a[0] === "string") {
            ws.meshes.push({ name: current, xmesh: a[0], pos: [0, 0, 0], layer: 0 });
            current = "";
          }
        }
      } else if (name === "g_pObjectMesh.SetPos" || name === "g_pObjectSkinMesh.SetPos") {
        const m = ws.meshes[ws.meshes.length - 1];
        if (m && Array.isArray(list[0])) {
          const p = list[0];
          m.pos = vecOf(p);
        }
      } else if (name === "g_pWorld.CreateWorldLayer") {
        for (const a of list) if (typeof a[0] === "string") ws.layers.push({ name: a[0], layer: 0 });
      }
    }
    worldStages.set(f.file, ws);
    if (ws.lineMapFile) worldStageByLineMap.set(ws.lineMapFile.replace(/^data\d+\//, ""), ws);
  }
}

function vecOf(v: unknown): [number, number, number] {
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return [num(o.x), num(o.y), num(o.z)];
  }
  if (Array.isArray(v)) return [num(v[0]), num(v[1]), num(v[2])];
  return [0, 0, 0];
}

/** number of loaded world-stage scripts (diagnostics) */
export function worldStageCount(): number {
  loadWorldStages();
  return worldStages.size;
}

export function worldStage(file: string): WorldStage | undefined {
  loadWorldStages();
  const hit = worldStages.get(file);
  if (hit) return hit;
  const bare = file.replace(/^data\d+\//, "").toLowerCase();
  return [...worldStages.values()].find((w) => w.file.replace(/^data\d+\//, "").toLowerCase() === bare);
}

export function worldStageForLineMap(lineMapFile: string): WorldStage | undefined {
  loadWorldStages();
  const bare = lineMapFile.replace(/^data\d+\//, "");
  return worldStageByLineMap.get(bare);
}

// -------------------------------------------------------------------- dungeons

export function loadDungeons(): void {
  if (dungeons.length) return;
  for (const f of family("dungeon_stages").files) {
    const g = (f.globals ?? {}) as Record<string, unknown>;
    const sl = g.STAGE_LIST as Record<string, unknown> | undefined;
    if (!sl) continue;
    const d: DungeonScript = {
      file: f.file,
      dungeonMap: (sl.DUNGEON_MAP as Record<string, Record<string, Record<string, unknown>>>) ?? {},
      stages: new Map(),
      entryStage: null,
      flow: [],
      dungeonId: null,
    };
    for (const [stageName, raw] of Object.entries(sl)) {
      if (stageName === "DUNGEON_MAP") continue;
      if (!raw || typeof raw !== "object") continue;
      const t = raw as Record<string, unknown>;
      const stage: Stage = {
        name: stageName,
        worldId: num(t.WORLD_ID),
        startMotion: num(t.START_MOTION),
        readyNpc: Array.isArray(t.READY_NPC)
          ? (t.READY_NPC as unknown[]).map((x) => num(x))
          : [],
        subStages: new Map(),
        raw: t,
      };
      // Sub-stages are flat keys on the stage: STAGE0.SUB_STAGE0, .SUB_STAGE1, …
      for (const [subName, sub] of Object.entries(t)) {
        if (!subName.startsWith("SUB_STAGE")) continue;
        if (!sub || typeof sub !== "object") continue;
        const s = sub as Record<string, unknown>;
          const spawns: Spawn[] = [];
          const ng = s.NPC_GROUP as Record<string, unknown> | undefined;
          if (ng) {
            for (const v of Object.values(ng)) {
              if (!v || typeof v !== "object") continue;
              const n = v as Record<string, unknown>;
              if (n.NPC_ID === undefined) continue;
              const sp = n.START_POS as Record<string, unknown> | undefined;
              spawns.push({
                npcId: num(n.NPC_ID),
                startPos: sp ? Object.keys(sp).sort((a, b) => Number(a) - Number(b)).map((k) => num(sp[k])) : [],
                active: num(n.ACTIVE, 1) === 1,
                gageBar: num(n.GAGE_BAR, 0) === 1,
                keyCode: num(n.KEY_CODE, 0),
                isRight: num(n.IS_RIGHT, 0) === 1,
                siegeMode: num(n.SIEGE_MODE, 0) === 1,
                noDrop: num(n.NO_DROP, 0) === 1,
              });
            }
          }
          stage.subStages.set(subName, {
            name: subName,
            startLineSet: num(s.START_LINE_SET, -1),
            mainLineSet: num(s.MAIN_LINE_SET, 0),
            endLineSet: num(s.END_LINE_SET, -1),
            goType: num(s.GO_TYPE, 1),
            // clear conditions are flat: SUB_STAGE0.CLEAR_COND0, CLEAR_COND1, …
            clearCond: Object.entries(s)
              .filter(([k]) => k.startsWith("CLEAR_COND"))
              .sort((a, b) => Number(a[0].replace(/\D/g, "")) - Number(b[0].replace(/\D/g, "")))
              .map(([, v]) => v)
              .filter((x): x is Record<string, unknown> => !!x && typeof x === "object"),
            npcGroup: spawns,
            raw: s,
          });
      }
      d.stages.set(stageName, stage);
      if (!d.entryStage) d.entryStage = stageName;
    }
    const meta = loadDungeonMeta().get(f.file.replace(/^data\d+\//i, "").replace(/\.lua$/i, "").toLowerCase());
    if (meta != null) d.dungeonId = meta;
    // the linear chain of sub-stages the room actually walks through
    if (d.entryStage) {
      const first = d.stages.get(d.entryStage);
      let stageName = d.entryStage;
      let subName = first?.subStages.get("SUB_STAGE0") ? "SUB_STAGE0" : [...(first?.subStages.keys() ?? [])][0];
      const guard = new Set<string>();
      while (stageName && subName && !guard.has(`${stageName}/${subName}`)) {
        guard.add(`${stageName}/${subName}`);
        const flow = stageFlow(d, stageName, subName);
        if (!flow) break;
        d.flow.push({
          stage: stageName,
          subStage: subName,
          worldId: flow.worldId,
          kind: flow.clear.kind,
          killNpc: flow.clear.killNpc,
          keyCode: flow.clear.keyCode,
          keyCodeCount: flow.clear.keyCodeCount,
          time: flow.clear.time,
          portalLine: flow.clear.portalLine,
          lineSets: flow.lineSets,
        });
        const nx = flow.clear.next[0];
        if (!nx) break;
        stageName = `STAGE${nx.toStage}`;
        subName = `SUB_STAGE${nx.subStage}`;
      }
    }
    dungeons.push(d);
  }
}

/** stage/sub-stage flow: `STAGE{n}.SUB_STAGE{m}` → `DUNGEON_MAP.STAGE{n}.SUB_STAGE{m}` */
export function stageFlow(dungeon: DungeonScript, stageName: string, subName: string): StageFlow | null {
  const stage = dungeon.stages.get(stageName);
  const sub = stage?.subStages.get(subName);
  if (!stage || !sub) return null;
  // CLEAR_COND{n} = { 1: type, NPC_ID{…}, NEXT_STAGE{m} = {1: stage, 2: subStage, 3: lineSet, 4: agree%} }
  const cond = sub.clearCond[0];
  const next: NextStage[] = [];
  if (cond) {
    for (const [key, v] of Object.entries(cond)) {
      if (!key.startsWith("NEXT_STAGE")) continue;
      const n = v as Record<string, unknown>;
      if (!n || typeof n !== "object") continue;
      next.push({
        toStage: num(n["1"], 0),
        subStage: num(n["2"], 0),
        lineSet: num(n["3"], 0),
        agree: num(n["4"], 0),
      });
    }
  }
  const killNpc = cond?.NPC_ID ? Object.values(cond.NPC_ID as Record<string, unknown>).map((x) => num(x)) : [];
  // `DUNGEON_MAP.STAGE{n}.SUB_STAGE{m} = {1: worldID, 2: lineSet}`
  const mapSub = (dungeon.dungeonMap[stageName] ?? {})[subName] ?? {};
  const mapWorld = num(mapSub["1"], Number.NaN);
  const kc = (cond?.NPC_KEYCODE_AND_COUNT ?? cond?.NPC_KEYCODE ?? {}) as Record<string, unknown>;
  return {
    worldId: Number.isFinite(mapWorld) ? mapWorld : stage.worldId,
    lineSets: { start: sub.startLineSet, main: num(mapSub["2"], sub.mainLineSet), end: sub.endLineSet },
    clear: {
      kind: num(cond?.["1"], CLEAR_KIND.REACH_END),
      killNpc,
      next,
      time: num(cond?.CLEAR_TIME, 0),
      portalLine: num((cond?.PORTAL_LINE_INDEX as Record<string, unknown>)?.["1"], 0),
      keyCode: num(kc["1"], 0),
      keyCodeCount: num(kc["2"], 0),
    },
  };
}

/** The `dungeonID` values from `AddDungeonData`, keyed by `dataFileName`. */
export function loadDungeonMeta(): Map<string, number> {
  loadDungeonMetaCache();
  return dungeonMeta;
}

const dungeonMeta = new Map<string, number>();
let dungeonMetaLoaded = false;
function loadDungeonMetaCache(): void {
  if (dungeonMetaLoaded) return;
  dungeonMetaLoaded = true;
  for (const f of family("dungeon_data").files) {
    for (const a of f.calls["g_pDungeonManager.AddDungeonData"] ?? []) {
      const t = (a[0] ?? {}) as Record<string, unknown>;
      const name = str(t.dataFileName).replace(/\.lua$/i, "").toLowerCase();
      if (name) dungeonMeta.set(name, num(t.dungeonID));
    }
  }
}

export function dungeonScripts(): DungeonScript[] {
  loadDungeons();
  return dungeons;
}

/** All stages across all dungeons whose WORLD_ID matches. */
export function stagesForWorld(worldId: number): { dungeon: DungeonScript; stage: Stage }[] {
  loadDungeons();
  const out: { dungeon: DungeonScript; stage: Stage }[] = [];
  for (const d of dungeons) for (const s of d.stages.values()) if (s.worldId === worldId) out.push({ dungeon: d, stage: s });
  return out;
}

/**
 * Pick a line map for a world.
 *
 * `AddWorldData{worldID, worldName, dataFileName}` names the world-stage script
 * (`dataFileName`, e.g. `square.lua`); that script's `g_pWorld.SetLineMap` names the
 * line-map script.  465 of the 467 worlds resolve this way.
 */
export function lineMapForWorld(worldId: number): { lineMap: LineMap; stage: WorldStage } | null {
  loadWorldDefs();
  loadWorldStages();
  const def = worldDefs.get(worldId);
  if (!def) return null;
  const bare = def.dataFileName.replace(/^data\d+\//, "").toLowerCase();
  const ws = [...worldStages.values()].find((w) => w.file.replace(/^data\d+\//, "").toLowerCase() === bare);
  if (ws?.lineMapFile) {
    const lm = findLineMap(ws.lineMapFile);
    if (lm) return { lineMap: lm, stage: ws };
  }
  return null;
}
