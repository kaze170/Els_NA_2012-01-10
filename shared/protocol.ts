/**
 * Wire protocol shared between the Bun game server and the browser client.
 *
 * The server is authoritative: it runs the fixed-timestep simulation and pushes
 * snapshots. The client sends only intents (move target, skill, chat, …).
 */

export type Vec3 = { x: number; y: number; z: number };

// ---------------------------------------------------------------- client → server

export type ClientMessage =
  | { t: "hello"; name: string; unitType?: number }
  | { t: "join"; worldId: number }
  | { t: "input"; move: Vec3 | null; run: boolean; jump: boolean }
  | { t: "skill"; skillId: number }
  | { t: "chat"; text: string }
  | { t: "interact"; targetId: number }
  | { t: "equip"; itemId: number }
  | { t: "unequip"; slot: number }
  | { t: "use"; itemId: number }
  | { t: "buy"; npcId: number; itemId: number }
  | { t: "sell"; itemId: number }
  | { t: "enchant"; itemId: number }
  | { t: "craft"; recipeId: number }
  | { t: "craftlist"; villageId: number }
  | { t: "learn"; skillId: number }
  | { t: "setclass"; unitClass: number }
  | { t: "quest"; action: "accept" | "complete" | "abandon"; questId: number; npcId?: number }
  | { t: "dialog"; targetId: number }
  | { t: "shop"; npcId: number }
  | { t: "ping"; ts: number };

// ---------------------------------------------------------------- server → client

export type UnitSnapshot = {
  id: number;
  kind: "user" | "npc";
  name: string;
  /** `NPC_ID` of the spawn, present on NPCs (matches `npc_templet`) */
  npcId?: number;
  /** object offset +12200/+12204/+12208 — line-map position */
  pos: Vec3;
  /** object offset +12252/+12256/+12260 — target position */
  target: Vec3;
  /** object offset +12184/+12188/+12192 — degrees */
  rot: Vec3;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  level: number;
  state: string;
  anim: string;
  /** object offset +692/+696 */
  vel: Vec3;
  dead: boolean;
};

export type LineSegment = {
  lineNum: number;
  start: Vec3;
  end: Vec3;
  lineType: number;
  potalGroup: number;
  stopFactor: number;
  speed: number;
  beforeLine: number;
  nextLine: number;
};

export type WorldSnapshot = {
  t: "snapshot";
  tick: number;
  time: number;
  worldId: number;
  worldName: string;
  landHeight: number;
  units: UnitSnapshot[];
  /** only sent on join / world change */
  lineMap?: {
    file: string;
    landHeight: number;
    segments: LineSegment[];
    startPositions: Vec3[];
    teamStartPositions: { team: number; pos: Vec3 }[];
  };
};

export type InventoryItem = {
  itemId: number;
  count: number;
  name: string;
  enchant: number;
  itemType: number;
  equipPosition: number;
  price: number;
  grade: number;
  stat: { hp: number; atkPhysic: number; atkMagic: number; defPhysic: number; defMagic: number };
};

export type EquippedItem = {
  slot: number;
  slotName: string;
  itemId: number;
  name: string;
  setId?: number;
  setName?: string;
  enchant?: number;
};

export type ActiveSet = {
  id: number;
  name: string;
  pieces: number;
  thresholds: number[];
  /** highest reached option tier, 0-based, -1 = none */
  tier: number;
};

export type SetBonus = {
  atkPhysic: number;
  atkMagic: number;
  defPhysic: number;
  defMagic: number;
  hp: number;
};

export type InventoryState = {
  t: "inventory";
  ed: number;
  level: number;
  exp: number;
  items: InventoryItem[];
  equipped: EquippedItem[];
  sets: ActiveSet[];
  setBonus: SetBonus;
};

export type QuestState = "available" | "active" | "completable" | "done" | "unsupported";

export type DialogQuest = {
  id: number;
  title: string;
  state: QuestState;
  startNpc: number;
  endNpc: number;
  text: string;
  subs: { id: number; desc: string; clearType: number; progress: number; need: number; done: boolean; supported: boolean }[];
};

export type ServerMessage =
  | WorldSnapshot
  | InventoryState
  | { t: "shop"; npcId: number; npcName: string; villageId: number; items: InventoryItem[] }
  | { t: "dialog"; npcId: number; npcName: string; quests: DialogQuest[] }
  | {
      t: "questlog";
      completed: number[];
      quests: {
        id: number;
        title: string;
        state: QuestState;
        startNpc: number;
        endNpc: number;
        subs: { id: number; desc: string; clearType: number; progress: number; need: number; done: boolean; supported: boolean }[];
      }[];
    }
  | {
      t: "skilltree";
      unitClass: number;
      sp: number;
      learned: { skillId: number; level: number; name: string; maxLevel: number }[];
      nodes: {
        skillId: number;
        name: string;
        desc: string;
        tier: number;
        index: number;
        maxLevel: number;
        preceding: number[];
        learned: number;
        available: boolean;
      }[];
    }
  | {
      t: "craftlist";
      villageId: number;
      recipes: {
        id: number;
        cost: number;
        type: number;
        resultItemId: number;
        materials: { itemId: number; count: number }[];
      }[];
    }
  | { t: "welcome"; playerId: number; worlds: { id: number; name: string }[] }
  | {
      t: "joined";
      playerId: number;
      unitClass: number;
      classes: number[];
      skills: { id: number; name: string; level: number; coolTime: number; mpCost: number }[];
    }
  | { t: "event"; kind: string; text: string }
  | { t: "pong"; ts: number };

export const TICK_RATE = 60;
export const TICK_DT = 1 / TICK_RATE;
