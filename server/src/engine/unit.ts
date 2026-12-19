/**
 * Unit — the TS analogue of `CX2GameUnit` / `CX2GUNPC` / `CX2GUUser`.
 *
 * Field names carry the original object offsets so the mapping back to
 * docs/unit_physics.md and the Hex-Rays dump stays obvious:
 *
 *   speedX        +692      target        +12252/+12256/+12260
 *   speedY        +696      computed      +12220/+12224/+12228
 *   passiveSpeedX +700      addPos        +12224/+12228/+12232
 *   passiveSpeedY +704      rotation      +12184/+12188/+12192 (degrees)
 *   downAccel     +708      pos           +12200/+12204/+12208
 *   gAccel        +716      nearTarget    +12216
 *   speedMul      +740      elapsed       +340
 */
import type { UnitSnapshot, Vec3 } from "../../../shared/protocol";
import { groundHeight, project, type LineMap } from "./linemap";

export interface UnitTemplate {
  unitType: number;
  unitClass: number;
  name: string;
  walkSpeed: number;
  runSpeed: number;
  jumpSpeed: number;
  dashJumpSpeed: number;
  maxGSpeed: number;
  reloadAccel: number;
  gAccel: number;
}

export interface StatePhysic {
  speedX?: number;
  speedY?: number;
  passiveSpeedX?: number;
  passiveSpeedY?: number;
  downAccel?: number;
  gAccel?: number;
  animSpeed?: number;
  animWaitTime?: number;
}

/** `DAMAGE_DATA` from a `<UNIT>_<STATE>` Lua table. */
export interface DamageData {
  damageType: number;
  hitType: number;
  reactType: number;
  physic: number;
  magic: number;
  /** ATTACK_TIME{n} = {1: start, 2: end} in seconds */
  attackStart: number;
  attackEnd: number;
  backSpeedX: number;
  backSpeedY: number;
}

export interface Input {
  /** desired move target in line-map space; null = stand still */
  move: Vec3 | null;
  run: boolean;
  jump: boolean;
}

let nextId = 1;

export class Unit {
  readonly id = nextId++;
  kind: "user" | "npc" = "npc";
  name = "";
  level = 1;
  /** NPC template id (`NPC_ID`), 0 for players */
  npcId = 0;

  // --- template (INIT_PHYSIC) -------------------------------------------
  unitType = 1;
  unitClass = 1;
  walkSpeed = 300;
  runSpeed = 600;
  jumpSpeed = 900;
  dashJumpSpeed = 1200;
  maxGSpeed = 800;
  reloadAccel = 0;
  gAccel = 2000;

  // --- runtime physics ---------------------------------------------------
  pos: Vec3 = { x: 0, y: 0, z: 0 };
  target: Vec3 = { x: 0, y: 0, z: 0 };
  computed: Vec3 = { x: 0, y: 0, z: 0 };
  addPos: Vec3 = { x: 0, y: 0, z: 0 };
  rotation: Vec3 = { x: 0, y: 0, z: 0 };

  speedX = 0; // +692
  speedY = 0; // +696
  passiveSpeedX = -1; // +700
  passiveSpeedY = -1; // +704
  downAccel = 0; // +708
  speedMul = 1; // +740

  /** +6848 — while > 0 the passive-speed override is suppressed */
  passiveBlock = 0;

  nearTarget = true; // +12216
  onGround = true;
  facing = 1;

  // --- resources ---------------------------------------------------------
  hp = 1000;
  maxHp = 1000;
  mp = 200;
  maxMp = 200;
  dead = false;

  // --- combat stats (NPCStat / skill m_Stat) -----------------------------
  atkPhysic = 100;
  atkMagic = 100;
  defPhysic = 0;
  defMagic = 0;
  criticalRate = 5;
  criticalDamage = 200;

  /** set when the current state's attack box has already applied its hit */
  attackFired = false;
  /** skill id -> tick when the cooldown ends */
  cooldowns = new Map<number, number>();
  /** active buffs: skill id -> tick when they expire */
  buffs = new Map<number, number>();

  // --- state machine -----------------------------------------------------
  state = "WAIT";
  anim = "";
  stateAge = 0;
  /** per-state physics from the `<UNIT>_<STATE>` Lua table */
  statePhysic: StatePhysic = {};
  /** per-state `DAMAGE_DATA`, when the state has an attack box */
  stateDamage: DamageData | null = null;

  /** +336 / +340 */
  frameTime = 0;
  elapsed = 0;

  input: Input = { move: null, run: false, jump: false };

  applyTemplate(t: Partial<UnitTemplate>): void {
    if (t.walkSpeed !== undefined) this.walkSpeed = t.walkSpeed;
    if (t.runSpeed !== undefined) this.runSpeed = t.runSpeed;
    if (t.jumpSpeed !== undefined) this.jumpSpeed = t.jumpSpeed;
    if (t.dashJumpSpeed !== undefined) this.dashJumpSpeed = t.dashJumpSpeed;
    if (t.maxGSpeed !== undefined) this.maxGSpeed = t.maxGSpeed;
    if (t.reloadAccel !== undefined) this.reloadAccel = t.reloadAccel;
    if (t.gAccel !== undefined) this.gAccel = t.gAccel;
    if (t.unitType !== undefined) this.unitType = t.unitType;
    if (t.unitClass !== undefined) this.unitClass = t.unitClass;
    if (t.name !== undefined) this.name = t.name;
  }

  setState(name: string, physic: StatePhysic = {}, damage: DamageData | null = null): void {
    if (this.state === name) return;
    this.state = name;
    this.stateAge = 0;
    this.statePhysic = physic;
    this.stateDamage = damage;
    this.attackFired = false;
    if (physic.speedX !== undefined) this.speedX = physic.speedX;
    if (physic.speedY !== undefined) this.speedY = physic.speedY;
    if (physic.passiveSpeedX !== undefined) this.passiveSpeedX = physic.passiveSpeedX;
    if (physic.passiveSpeedY !== undefined) this.passiveSpeedY = physic.passiveSpeedY;
    if (physic.downAccel !== undefined) this.downAccel = physic.downAccel;
    if (physic.gAccel !== undefined) this.gAccel = physic.gAccel;
  }

  /** One simulation step. `dt` is `+340`, the elapsed seconds since last frame. */
  frameMove(dt: number, lm: LineMap | null): void {
    this.elapsed = dt;
    this.frameTime += dt;
    this.stateAge += dt;
    if (this.dead) return;

    // 1. passive-speed override (CX2GUNPC::sub_797900)
    if (this.passiveBlock <= 0) {
      if (this.passiveSpeedX !== -1) this.speedX = this.passiveSpeedX * this.speedMul;
      if (this.passiveSpeedY !== -1) this.speedY = this.passiveSpeedY * this.speedMul;
    } else {
      this.passiveBlock = Math.max(0, this.passiveBlock - dt);
    }

    // 2. user / AI intent -> target position
    if (this.input.move) {
      this.target = { ...this.input.move };
      const dx = this.target.x - this.pos.x;
      const dz = this.target.z - this.pos.z;
      const len = Math.hypot(dx, dz);
      if (len > 1e-3) {
        const spd = (this.input.run ? this.runSpeed : this.walkSpeed) * this.speedMul;
        this.speedX = (dx / len) * spd;
        this.speedZ = (dz / len) * spd;
        this.facing = dx >= 0 ? 1 : -1;
      }
    } else {
      this.speedX = 0;
      this.speedZ = 0;
    }

    // 3. jump / gravity
    if (this.input.jump && this.onGround) {
      this.speedY = this.jumpSpeed;
      this.onGround = false;
    }
    if (!this.onGround) {
      this.speedY -= this.gAccel * dt;
    }

    // 4. integrate
    this.pos.x += this.speedX * dt;
    this.pos.y += this.speedY * dt;
    this.pos.z += this.speedZ * dt;

    // 5. ground / line-map constraint
    if (lm) {
      const ground = groundHeight(lm, this.pos);
      if (this.pos.y <= ground) {
        this.pos.y = ground;
        if (!this.onGround && this.speedY < -this.maxGSpeed) this.speedY = -this.maxGSpeed;
        this.speedY = 0;
        this.onGround = true;
      } else {
        this.onGround = this.pos.y - ground < 1.0;
      }
      const pr = project(lm, this.pos);
      if (pr) {
        this.computed = { ...pr.point };
        this.nearTarget = Math.abs(this.target.y - this.computed.y) < 30.0;
      }
    }

    // 6. facing rotation (degrees)
    if (this.speedX !== 0) this.rotation.y = this.speedX > 0 ? 90 : -90;
  }

  // `speedZ` is not a real engine field — the engine folds x/z into the line-map
  // position — but keeping it separate makes the integration readable.
  speedZ = 0;

  takeDamage(amount: number): boolean {
    if (this.dead) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp === 0) {
      this.dead = true;
      this.setState("DYING");
      return true;
    }
    return false;
  }

  heal(amount: number): void {
    this.hp = Math.min(this.maxHp, this.hp + amount);
  }

  snapshot(): UnitSnapshot {
    return {
      id: this.id,
      kind: this.kind,
      name: this.name,
      ...(this.kind === "npc" && this.npcId ? { npcId: this.npcId } : {}),
      pos: { ...this.pos },
      target: { ...this.target },
      rot: { ...this.rotation },
      hp: Math.round(this.hp),
      maxHp: Math.round(this.maxHp),
      mp: Math.round(this.mp),
      maxMp: Math.round(this.maxMp),
      level: this.level,
      state: this.state,
      anim: this.anim,
      vel: { x: this.speedX, y: this.speedY, z: this.speedZ },
      dead: this.dead,
    };
  }
}
