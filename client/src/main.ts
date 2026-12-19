/**
 * Browser client for the headless Elsword server.
 *
 * Talks the shared protocol over WebSocket and renders the world on a 2D canvas.
 * The line map is a 3D polyline graph, but the playable plane is (x = horizontal,
 * y = vertical) with z as depth, so the camera looks down -z: a side view, like
 * the original game.
 *
 * This file is transpiled on the fly by the server (Bun.Transpiler), so it must stay
 * self-contained — no imports.
 */

// ------------------------------------------------------------------- protocol

interface Vec3 {
  x: number;
  y: number;
  z: number;
}
interface UnitSnapshot {
  id: number;
  kind: "user" | "npc";
  name: string;
  npcId?: number;
  pos: Vec3;
  target: Vec3;
  rot: Vec3;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  level: number;
  state: string;
  anim: string;
  vel: Vec3;
  dead: boolean;
}
interface LineSegment {
  lineNum: number;
  start: Vec3;
  end: Vec3;
  lineType: number;
  potalGroup: number;
  stopFactor: number;
  speed: number;
  beforeLine: number;
  nextLine: number;
}
interface LineMapData {
  file: string;
  landHeight: number;
  segments: LineSegment[];
  startPositions: Vec3[];
  teamStartPositions: { team: number; pos: Vec3 }[];
}
interface WorldSnapshot {
  t: "snapshot";
  tick: number;
  time: number;
  worldId: number;
  worldName: string;
  units: UnitSnapshot[];
  lineMap?: LineMapData;
}
interface SkillInfo {
  id: number;
  name: string;
  level: number;
  coolTime: number;
  mpCost: number;
}
interface InventoryItem {
  itemId: number;
  count: number;
  name: string;
  enchant?: number;
  itemType: number;
  equipPosition: number;
  price: number;
  grade: number;
  stat: { hp: number; atkPhysic: number; atkMagic: number; defPhysic: number; defMagic: number };
}
interface EquippedItem {
  slot: number;
  slotName: string;
  itemId: number;
  name: string;
  setId?: number;
  setName?: string;
  enchant?: number;
}
interface ServerMessage {
  t: string;
  playerId?: number;
  worlds?: { id: number; name: string }[];
  skills?: SkillInfo[];
  units?: UnitSnapshot[];
  lineMap?: LineMapData;
  tick?: number;
  time?: number;
  worldId?: number;
  worldName?: string;
  landHeight?: number;
  kind?: string;
  text?: string;
  ed?: number;
  level?: number;
  exp?: number;
  items?: InventoryItem[];
  equipped?: EquippedItem[];
  npcId?: number;
  npcName?: string;
  unitClass?: number;
  classes?: number[];
  sp?: number;
  learned?: { skillId: number; level: number; name: string; maxLevel: number }[];
  nodes?: {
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
  quests?: DialogQuest[];
  completed?: number[];
  sets?: { id: number; name: string; pieces: number; thresholds: number[]; tier: number }[];
  setBonus?: { atkPhysic: number; atkMagic: number; defPhysic: number; defMagic: number; hp: number };
  villageId?: number;
  recipes?: { id: number; cost: number; type: number; resultItemId: number; materials: { itemId: number; count: number }[] }[];
}

interface DialogSub {
  id: number;
  desc: string;
  clearType: number;
  progress: number;
  need: number;
  done: boolean;
  supported: boolean;
}

interface DialogQuest {
  id: number;
  title: string;
  state: string;
  startNpc: number;
  endNpc: number;
  text: string;
  subs: DialogSub[];
}

// --------------------------------------------------------------------- state

const cv = document.getElementById("cv") as HTMLCanvasElement;
const ctx = cv.getContext("2d")!;
const el = (id: string) => document.getElementById(id)!;

let ws: WebSocket | null = null;
let myId = 0;
let snap: WorldSnapshot | null = null;
let events: string[] = [];
let cam = { x: 0, y: 0, scale: 0.5, follow: true };
let drag: { x: number; y: number; camX: number; camY: number } | null = null;
let skillBar: SkillInfo[] = [];
let cooldowns = new Map<number, number>();
let lastLog: ServerMessage | null = null;
let castFlash = 0;
let chatBox: HTMLInputElement | null = null;

// ------------------------------------------------------------------ websocket

function connect(): void {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => setConn("connected");
  ws.onclose = () => {
    setConn("offline");
    setTimeout(connect, 1500);
  };
  ws.onerror = () => setConn("error");
  ws.onmessage = (e) => {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    if (msg.t === "welcome") {
      setConn("connected");
      const sel = el("worldSel") as HTMLSelectElement;
      sel.innerHTML = '<option value="">— choose —</option>';
      for (const w of msg.worlds ?? []) {
        const o = document.createElement("option");
        o.value = String(w.id);
        o.textContent = `${w.id} · ${w.name}`;
        sel.appendChild(o);
      }
      renderWorldList(msg.worlds ?? []);
    } else if (msg.t === "joined") {
      myId = msg.playerId ?? 0;
      renderSkills(msg.skills ?? []);
      const cs = el("classSel") as HTMLSelectElement;
      cs.innerHTML = "";
      for (const c of msg.classes ?? []) {
        const o = document.createElement("option");
        o.value = String(c);
        o.textContent = `class ${c}`;
        cs.appendChild(o);
      }
      cs.value = String(msg.unitClass ?? 1);
      pushEvent(`joined world as #${myId} (class ${msg.unitClass})`);
    } else if (msg.t === "inventory") {
      renderInventory(msg);
    } else if (msg.t === "shop") {
      renderShop(msg);
    } else if (msg.t === "craftlist") {
      renderCraftList(msg);
    } else if (msg.t === "skilltree") {
      renderTree(msg);
    } else if (msg.t === "dialog") {
      renderDialog(msg);
    } else if (msg.t === "questlog") {
      lastLog = msg;
      renderQuestLog(msg);
    } else if (msg.t === "snapshot") {
      snap = msg as WorldSnapshot;
      if (msg.lineMap) centerOnMap(msg.lineMap);
      updateHud();
    } else if (msg.t === "event") {
      pushEvent(msg.text ?? "");
      if (msg.kind === "hit") {
        const p = String(msg.text).split(":").map(Number);
        if (p[1] === myId) castFlash = 0.25;
      }
    } else if (msg.t === "pong") {
      pushEvent(`pong ${Date.now() - Number(msg.text ?? 0)}ms`);
    }
  };
}

function send(o: unknown): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o));
}

function renderWorldList(worlds: { id: number; name: string }[]): void {
  const box = el("worlds");
  box.innerHTML = "";
  for (const w of worlds.slice(0, 400)) {
    const d = document.createElement("div");
    d.textContent = `${w.id} · ${w.name}`;
    d.onclick = () => {
      (el("worldSel") as HTMLSelectElement).value = String(w.id);
      join();
    };
    box.appendChild(d);
  }
}

function renderSkills(skills: SkillInfo[]): void {
  skillBar = skills;
  const box = el("skillbar");
  box.innerHTML = "";
  skills.forEach((s, i) => {
    const d = document.createElement("div");
    d.className = "skill";
    d.id = `skill${i}`;
    d.innerHTML = `<kbd>${i + 1}</kbd><span class="sname">${s.name}</span><span class="dim">MP ${s.mpCost} · ${s.coolTime}s</span>`;
    d.onclick = () => send({ t: "skill", skillId: s.id });
    box.appendChild(d);
  });
}

let bag: InventoryItem[] = [];
let gear: EquippedItem[] = [];
let ed = 0;
let shopNpc = 0;
let shopVillage = 0;

function statLine(s: InventoryItem["stat"]): string {
  const parts: string[] = [];
  if (s.atkPhysic) parts.push(`ATK+${s.atkPhysic}`);
  if (s.atkMagic) parts.push(`MATK+${s.atkMagic}`);
  if (s.defPhysic) parts.push(`DEF+${s.defPhysic}`);
  if (s.defMagic) parts.push(`MDEF+${s.defMagic}`);
  if (s.hp) parts.push(`HP+${s.hp}`);
  return parts.join(" ");
}

function renderInventory(msg: ServerMessage): void {
  bag = msg.items ?? [];
  gear = msg.equipped ?? [];
  ed = msg.ed ?? 0;
  const eq = el("equip");
  eq.innerHTML = "";
  for (const g of gear) {
    const d = document.createElement("div");
    d.className = "eq";
    d.innerHTML = `<span class="dim">${g.slotName}</span> ${g.name}${g.enchant ? ` <span class="ok">+${g.enchant}</span>` : ""}`;
    d.title = "click to unequip";
    d.onclick = () => send({ t: "unequip", slot: g.slot });
    eq.appendChild(d);
  }
  if (!gear.length) eq.innerHTML = '<div class="dim">nothing equipped</div>';
  // set items: which `m_SetID` groups are partially/fully worn
  const sets = msg.sets ?? [];
  if (sets.length) {
    const d = document.createElement("div");
    d.className = "sets";
    d.innerHTML =
      `<div class="dim">sets</div>` +
      sets
        .map(
          (s) =>
            `<div class="setrow">${s.name} <span class="${s.tier >= 0 ? "ok" : "dim"}">${s.pieces}pc${s.tier >= 0 ? ` · +${s.tier + 1}` : ""}</span></div>`,
        )
        .join("");
    eq.appendChild(d);
  }
  const bonus = msg.setBonus;
  if (bonus && (bonus.atkPhysic || bonus.defPhysic || bonus.hp)) {
    const d = document.createElement("div");
    d.className = "dim";
    d.textContent = `set bonus +${bonus.atkPhysic} atk · +${bonus.defPhysic} def · +${bonus.hp} HP`;
    eq.appendChild(d);
  }
  const inv = el("inv");
  inv.innerHTML = "";
  for (const it of bag) {
    const d = document.createElement("div");
    d.className = "it";
    d.innerHTML =
      `<span class="nm">${it.name}</span>` +
      (it.enchant ? `<span class="ok">+${it.enchant}</span>` : "") +
      (it.count > 1 ? `<span class="dim">×${it.count}</span>` : "") +
      `<span class="dim">${it.equipPosition ? "equip" : "use"} · ${it.price} ED</span>` +
      (statLine(it.stat) ? `<span class="dim">${statLine(it.stat)}</span>` : "");
    d.onclick = () => send({ t: it.equipPosition ? "equip" : "use", itemId: it.itemId });
    if (it.equipPosition) {
      const en = document.createElement("button");
      en.className = "qbtn";
      en.textContent = `Enchant (${enchantCostText(it.itemId)})`;
      en.onclick = (ev) => {
        ev.stopPropagation();
        send({ t: "enchant", itemId: it.itemId });
      };
      d.appendChild(en);
    }
    inv.appendChild(d);
  }
  if (!bag.length) inv.innerHTML = '<div class="dim">empty</div>';
  el("ed").textContent = `${ed} ED`;
}

/** ED cost of the next enchant level, mirroring `enchantCost`. */
function enchantCostText(itemId: number): string {
  const it = (bag ?? []).find((x) => x.itemId === itemId);
  const lvl = it?.enchant ?? 0;
  return `${Math.round(150 * Math.pow(lvl + 1, 1.8))} ED`;
}

function renderShop(msg: ServerMessage): void {
  shopNpc = msg.npcId ?? 0;
  const box = el("shop");
  const talk = document.createElement("button");
  talk.className = "qbtn";
  talk.textContent = "Talk";
  talk.onclick = () => {
    const npc = (snap?.units ?? []).find((u) => u.kind === "npc" && u.name === msg.npcName);
    if (npc) send({ t: "dialog", targetId: npc.id });
  };
  shopVillage = msg.villageId ?? 0;
  box.innerHTML = `<h2>Shop · ${msg.npcName ?? ""}</h2>`;
  box.appendChild(talk);
  if (shopVillage) {
    const craft = document.createElement("button");
    craft.className = "qbtn";
    craft.textContent = "Craft";
    craft.onclick = () => send({ t: "craftlist", villageId: shopVillage });
    box.appendChild(craft);
  }
  const grid = document.createElement("div");
  grid.className = "shopgrid";
  for (const it of msg.items ?? []) {
    const d = document.createElement("div");
    d.className = "it";
    d.innerHTML =
      `<span class="nm">${it.name}</span>` +
      `<span class="dim">${it.price} ED</span>` +
      (statLine(it.stat) ? `<span class="dim">${statLine(it.stat)}</span>` : "");
    d.onclick = () => send({ t: "buy", npcId: shopNpc, itemId: it.itemId });
    grid.appendChild(d);
  }
  box.appendChild(grid);
  box.classList.add("open");
}

/** Crafting panel: the village's `AddManufactureTemplet` recipes. */
function renderCraftList(msg: ServerMessage): void {
  const box = el("craft");
  const inv = new Map<number, number>();
  for (const s of bag ?? []) inv.set(s.itemId, s.count);
  box.innerHTML = `<h2>Craft · village ${msg.villageId}</h2>`;
  const grid = document.createElement("div");
  grid.className = "shopgrid";
  for (const r of msg.recipes ?? []) {
    const d = document.createElement("div");
    d.className = "it";
    const mats = (r.materials ?? [])
      .map((m) => {
        const have = inv.get(m.itemId) ?? 0;
        return `<span class="${have >= m.count ? "ok" : "dim"}">${m.itemId} ${have}/${m.count}</span>`;
      })
      .join(" ");
    d.innerHTML =
      `<span class="nm">#${r.resultItemId}</span>` +
      `<span class="dim">${r.cost} ED</span>` +
      `<span class="dim">${mats}</span>`;
    d.onclick = () => send({ t: "craft", recipeId: r.id });
    grid.appendChild(d);
  }
  box.appendChild(grid);
  box.classList.add("open");
}

/** Talk to / trade with the nearest NPC. */
function interact(): void {
  const me = snap?.units.find((u) => u.id === myId);
  if (!me) return;
  let best: UnitSnapshot | null = null;
  let bd = Infinity;
  for (const u of snap?.units ?? []) {
    if (u.kind !== "npc" || u.dead) continue;
    const d = Math.hypot(u.pos.x - me.pos.x, u.pos.y - me.pos.y, u.pos.z - me.pos.z);
    if (d < bd) {
      bd = d;
      best = u;
    }
  }
  if (!best) {
    pushEvent("no NPC nearby");
    return;
  }
  send({ t: "interact", targetId: best.id });
}

function renderTree(msg: ServerMessage): void {
  const box = el("tree");
  box.innerHTML = `<div class="dim">SP ${msg.sp ?? 0} · class ${msg.unitClass}</div>`;
  const tiers = new Map<number, NonNullable<ServerMessage["nodes"]>>();
  for (const n of msg.nodes ?? []) {
    const arr = tiers.get(n.tier) ?? [];
    arr.push(n);
    tiers.set(n.tier, arr);
  }
  for (const [tier, nodes] of [...tiers.entries()].sort((a, b) => a[0] - b[0])) {
    const h = document.createElement("div");
    h.className = "dim tier";
    h.textContent = `tier ${tier}`;
    box.appendChild(h);
    for (const n of nodes.sort((a, b) => a.index - b.index)) {
      const d = document.createElement("div");
      d.className = "node" + (n.learned ? " learned" : n.available ? " avail" : "");
      d.innerHTML =
        `<span class="nm">${n.name}</span>` +
        `<span class="dim">Lv${n.learned}/${n.maxLevel}${n.preceding.length ? ` · needs ${n.preceding.join(",")}` : ""}</span>`;
      d.title = n.desc;
      d.onclick = () => send({ t: "learn", skillId: n.skillId });
      box.appendChild(d);
    }
  }
}

function renderDialog(msg: ServerMessage): void {
  const box = el("dialog");
  box.innerHTML = `<h2>${msg.npcName ?? "NPC"}</h2>`;
  const list = msg.quests ?? [];
  if (!list.length) box.innerHTML += '<div class="dim">no quests</div>';
  for (const q of list) {
    const d = document.createElement("div");
    d.className = "q";
    const st = q.state === "done" ? "done" : q.state === "completable" ? "turnin" : q.state === "active" ? "active" : "new";
    d.innerHTML =
      `<div class="qhead"><span class="nm">${q.title}</span><span class="dim">${st}</span></div>` +
      `<div class="dim qtext">${q.text}</div>` +
      (q.endNpc && q.endNpc !== msg.npcId ? `<div class="dim qsub">→ turn in at NPC #${q.endNpc}</div>` : "") +
      q.subs
        .map(
          (s) =>
            `<div class="dim qsub${s.done ? " ok" : ""}">${s.done ? "✓" : "·"} ${s.desc} (${s.progress}/${s.need})</div>`,
        )
        .join("");
    const trade = document.createElement("button");
    trade.className = "qbtn";
    trade.textContent = "Trade";
    trade.onclick = () => send({ t: "shop", npcId: msg.npcId ?? 0 });
    d.appendChild(trade);
    const btn = document.createElement("button");
    btn.className = "qbtn";
    if (q.state === "available") {
      btn.textContent = "Accept";
      btn.onclick = () => send({ t: "quest", action: "accept", questId: q.id, npcId: msg.npcId });
    } else if (q.state === "completable") {
      btn.textContent = "Complete";
      btn.onclick = () => send({ t: "quest", action: "complete", questId: q.id, npcId: msg.npcId });
    } else if (q.state === "active") {
      btn.textContent = "Abandon";
      btn.onclick = () => send({ t: "quest", action: "abandon", questId: q.id, npcId: msg.npcId });
    } else {
      btn.textContent = "Done";
      btn.disabled = true;
    }
    d.appendChild(btn);
    box.appendChild(d);
  }
  box.classList.add("open");
}

/** Compact active-quest list pinned to the top-right of the canvas. */
function renderTracker(): void {
  const box = el("tracker");
  const qs = lastLog?.quests ?? [];
  box.innerHTML = qs
    .map((q) => {
      const turn = q.state === "completable";
      const subs = q.subs
        .map((s) => `<span class="${s.done ? "ok" : ""}">${s.done ? "✓" : "·"} ${s.desc} ${s.progress}/${s.need}</span>`)
        .join("<br/>");
      return `<div class="tkq${turn ? " turnin" : ""}"><b>${q.title}</b><br/><span class="tks">${subs}</span></div>`;
    })
    .join("");
}

function renderQuestLog(msg: ServerMessage): void {
  const box = el("questlog");
  const rows = (msg.quests ?? []).map((q) => {
    const st = q.state === "completable" ? "turn-in" : q.state === "active" ? "active" : q.state;
    const subs = q.subs
      .map((s) => `<span class="${s.done ? "ok" : "dim"}">${s.desc} ${s.progress}/${s.need}</span>`)
      .join(" · ");
    return `<div class="qlrow"><span class="nm">${q.title}</span><span class="dim">${st}</span><div class="dim">${subs}</div></div>`;
  });
  const done = (msg.completed ?? []).length;
  box.innerHTML = `<div class="dim">${rows.length} active · ${done} completed</div>` + rows.join("");
}

function join(): void {
  const id = Number((el("worldSel") as HTMLSelectElement).value);
  if (!id) return;
  const name = (el("name") as HTMLInputElement).value || "User";
  send({ t: "join", worldId: id, name });
}

// --------------------------------------------------------------------- input

/** world (x,y) from a screen point; z is taken from the nearest line */
function toWorld(cx: number, cy: number): Vec3 {
  const { x, y, scale } = cam;
  return { x: (cx - cv.width / 2) / scale + x, y: -(cy - cv.height / 2) / scale + y, z: 0 };
}

cv.addEventListener("mousedown", (e) => {
  if (e.button === 1 || e.button === 2) {
    cam.follow = false;
    drag = { x: e.clientX, y: e.clientY, camX: cam.x, camY: cam.y };
    return;
  }
  if (e.button !== 0) return;
  const r = cv.getBoundingClientRect();
  const w = toWorld(e.clientX - r.left, e.clientY - r.top);
  const t = nearestPoint(w);
  send({ t: "input", move: t, run: e.shiftKey, jump: false });
});
cv.addEventListener("mousemove", (e) => {
  if (!drag) return;
  cam.x = drag.camX - (e.clientX - drag.x) / cam.scale;
  cam.y = drag.camY + (e.clientY - drag.y) / cam.scale;
});
window.addEventListener("mouseup", () => (drag = null));
cv.addEventListener("contextmenu", (e) => e.preventDefault());
cv.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const f = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    cam.scale = Math.max(0.05, Math.min(4, cam.scale * f));
  },
  { passive: false },
);

const held = new Set<string>();
window.addEventListener("keydown", (e) => {
  if (document.activeElement === chatBox) return;
  if ((e.target as HTMLElement).tagName === "INPUT") return;
  held.add(e.code);
  if (e.code === "Space") {
    e.preventDefault();
    send({ t: "input", move: null, run: held.has("ShiftLeft"), jump: true });
    setTimeout(() => send({ t: "input", move: null, run: false, jump: false }), 120);
  }
  if (/^Digit[1-9]$/.test(e.code)) {
    const i = Number(e.code.slice(5)) - 1;
    if (skillBar[i] != null) send({ t: "skill", skillId: skillBar[i].id });
  }
  if (e.code === "KeyC") cam.follow = !cam.follow;
  if (e.code === "KeyE") interact();
  if (e.code === "Escape") el("shop").classList.remove("open");
  if (e.code === "Enter") chatBox?.focus();
});
window.addEventListener("keyup", (e) => held.delete(e.code));

/** nearest point on the line-map graph, in the (x,y) plane */
function nearestPoint(p: Vec3): Vec3 {
  if (!snap?.lineMap) return p;
  let best: Vec3 = p;
  let bd = Infinity;
  for (const s of snap.lineMap.segments) {
    const dx = s.end.x - s.start.x;
    const dy = s.end.y - s.start.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((p.x - s.start.x) * dx + (p.y - s.start.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const q = { x: s.start.x + dx * t, y: s.start.y + dy * t, z: s.start.z };
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  return best;
}

function centerOnMap(lm: LineMapData): void {
  if (!lm.segments.length) return;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const s of lm.segments) {
    minX = Math.min(minX, s.start.x, s.end.x);
    maxX = Math.max(maxX, s.start.x, s.end.x);
    minY = Math.min(minY, s.start.y, s.end.y);
    maxY = Math.max(maxY, s.start.y, s.end.y);
  }
  cam.x = (minX + maxX) / 2;
  cam.y = (minY + maxY) / 2;
  cam.scale = Math.max(0.05, Math.min(cv.width / Math.max(1, maxX - minX), cv.height / Math.max(1, maxY - minY)) * 1.1);
}

// -------------------------------------------------------------------- render

function resize(): void {
  const r = cv.parentElement!.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.floor(r.width * dpr));
  cv.height = Math.max(1, Math.floor(r.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resize);

function sx(x: number): number {
  return (x - cam.x) * cam.scale + cv.width / 2;
}
function sy(y: number): number {
  return cv.height / 2 - (y - cam.y) * cam.scale;
}

function draw(): void {
  resize();
  const W = cv.width / (window.devicePixelRatio || 1);
  const H = cv.height / (window.devicePixelRatio || 1);
  const dpr = window.devicePixelRatio || 1;
  ctx.clearRect(0, 0, W, H);

  const me = snap?.units.find((u) => u.id === myId) ?? null;
  if (cam.follow && me) {
    cam.x += (me.pos.x - cam.x) * 0.12;
    cam.y += (me.pos.y + 120 - cam.y) * 0.12;
  }
  if (castFlash > 0) castFlash -= 1 / 60;

  // sky
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#1b2330");
  g.addColorStop(1, "#0d1117");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  if (!snap?.lineMap) {
    ctx.fillStyle = "#8b949e";
    ctx.font = "13px ui-monospace, monospace";
    ctx.fillText("join a world to load its line map", 20, 30);
    requestAnimationFrame(draw);
    return;
  }

  const lm = snap.lineMap;
  const groundAt = (x: number): number => {
    let best = lm.landHeight;
    let bd = Infinity;
    for (const s of lm.segments) {
      const lo = Math.min(s.start.x, s.end.x);
      const hi = Math.max(s.start.x, s.end.x);
      if (x < lo - 400 || x > hi + 400) continue;
      const dx = s.end.x - s.start.x;
      const t = dx !== 0 ? (x - s.start.x) / dx : 0;
      if (t < -0.2 || t > 1.2) continue;
      const y = s.start.y + (s.end.y - s.start.y) * Math.max(0, Math.min(1, t));
      const d = Math.abs(y - (cam.y - H / 2 / cam.scale));
      if (d < bd) {
        bd = d;
        best = y;
      }
    }
    return best;
  };

  // line segments = the walkable ground
  for (const s of lm.segments) {
    const x1 = sx(s.start.x);
    const y1 = sy(s.start.y);
    const x2 = sx(s.end.x);
    const y2 = sy(s.end.y);
    if (Math.max(x1, x2) < -50 || Math.min(x1, x2) > W + 50) continue;
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(2, 10 * cam.scale);
    ctx.strokeStyle = s.lineType === 1 ? "#8a6a3b" : s.lineType === 2 ? "#7a4a8a" : "#3f6f9f";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.lineWidth = Math.max(1, 3 * cam.scale);
    ctx.strokeStyle = "#9fc4e8";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // start positions
  for (const p of lm.startPositions) {
    const x = sx(p.x);
    const y = sy(p.y);
    if (x < -20 || x > W + 20) continue;
    ctx.fillStyle = "#3fb95055";
    ctx.beginPath();
    ctx.arc(x, y, Math.max(3, 14 * cam.scale), 0, Math.PI * 2);
    ctx.fill();
  }

  // units, back to front (z is depth)
  const units = [...snap.units].sort((a, b) => a.pos.z - b.pos.z);
  for (const u of units) {
    const x = sx(u.pos.x);
    const y = sy(u.pos.y);
    if (x < -80 || x > W + 80) continue;
    const gy = sy(groundAt(u.pos.x));
    const h = Math.max(28, 90 * cam.scale);
    const w = Math.max(12, 34 * cam.scale);

    // shadow on the ground line
    ctx.fillStyle = "#00000044";
    ctx.beginPath();
    ctx.ellipse(x, gy, w * 0.8, Math.max(2, 5 * cam.scale), 0, 0, Math.PI * 2);
    ctx.fill();

    // body
    const isMe = u.id === myId;
    ctx.fillStyle = u.dead ? "#4a4a4a" : u.kind === "user" ? "#58a6ff" : "#f0883e";
    ctx.beginPath();
    ctx.ellipse(x, y - h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    // head
    ctx.beginPath();
    ctx.arc(x, y - h - 4 * cam.scale, Math.max(4, 12 * cam.scale), 0, Math.PI * 2);
    ctx.fill();
    if (isMe) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(x, y - h / 2, w / 2 + 3, h / 2 + 3, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // facing tick
    const dir = Math.sign(u.rot.y || u.vel.x || 1) || 1;
    ctx.strokeStyle = "#e6edf3";
    ctx.lineWidth = Math.max(1, 2 * cam.scale);
    ctx.beginPath();
    ctx.moveTo(x, y - h * 0.7);
    ctx.lineTo(x + dir * w * 1.1, y - h * 0.7);
    ctx.stroke();

    // target marker
    if (u.target && Math.hypot(u.target.x - u.pos.x, u.target.y - u.pos.y) > 10) {
      ctx.strokeStyle = "#ffffff33";
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(sx(u.target.x), sy(u.target.y));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // name + hp
    const bw = Math.max(28, 70 * cam.scale);
    ctx.font = `${Math.max(9, 11 * cam.scale)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.fillStyle = u.kind === "user" ? "#bde0ff" : "#ffd9b8";
    ctx.fillText(u.name || u.kind, x, y - h - 22 * cam.scale);
    ctx.fillStyle = "#1a1a1a";
    ctx.fillRect(x - bw / 2, y - h - 18 * cam.scale, bw, 4);
    ctx.fillStyle = u.kind === "user" ? "#3fb950" : "#f0883e";
    ctx.fillRect(x - bw / 2, y - h - 18 * cam.scale, (bw * u.hp) / Math.max(1, u.maxHp), 4);
    if (u.kind === "user") {
      ctx.fillStyle = "#1a1a1a";
      ctx.fillRect(x - bw / 2, y - h - 13 * cam.scale, bw, 3);
      ctx.fillStyle = "#58a6ff";
      ctx.fillRect(x - bw / 2, y - h - 13 * cam.scale, (bw * u.mp) / Math.max(1, u.maxMp), 3);
    }
    if (cam.scale > 0.25) {
      ctx.fillStyle = "#8b949e";
      ctx.font = "9px ui-monospace, monospace";
      ctx.fillText(u.state, x, y - h - 26 * cam.scale);
    }
  }

  // hit flash
  if (castFlash > 0) {
    ctx.fillStyle = `rgba(255,80,80,${castFlash * 0.5})`;
    ctx.fillRect(0, 0, W, H);
  }

  // event log
  ctx.textAlign = "left";
  ctx.font = "11px ui-monospace, monospace";
  let ey = H - 12 - Math.max(0, events.length - 4) * 14;
  for (const e of events.slice(-4)) {
    ctx.fillStyle = "#c9d1d9";
    ctx.fillText(e, 10, ey);
    ey += 14;
  }

  requestAnimationFrame(draw);
}

// ----------------------------------------------------------------------- hud

function updateHud(): void {
  if (!snap) return;
  el("tick").textContent = String(snap.tick ?? 0);
  el("unitCount").textContent = String(snap.units?.length ?? 0);
  el("lineCount").textContent = String(snap.lineMap?.segments.length ?? 0);
  const me = snap.units?.find((u) => u.id === myId);
  if (me) {
    el("hudName").textContent = `${me.name} · Lv${me.level}`;
    (el("hpBar") as HTMLElement).style.width = `${(100 * me.hp) / Math.max(1, me.maxHp)}%`;
    (el("mpBar") as HTMLElement).style.width = `${(100 * me.mp) / Math.max(1, me.maxMp)}%`;
    el("hudHp").textContent = `${Math.round(me.hp)}/${me.maxHp}`;
    el("hudMp").textContent = `${Math.round(me.mp)}/${me.maxMp}`;
    el("hudState").textContent = me.state;
    el("hudPos").textContent = `${me.pos.x.toFixed(0)}, ${me.pos.y.toFixed(0)}, ${me.pos.z.toFixed(0)}`;
  }
  el("stat").textContent = `${snap.worldName} · ${snap.units.length} units · ${snap.lineMap?.segments.length ?? 0} lines · ${snap.time.toFixed(1)}s`;
  renderTracker();
  // skill cooldown sweep
  const now = Date.now();
  skillBar.forEach((s, i) => {
    const d = document.getElementById(`skill${i}`);
    if (!d) return;
    const until = cooldowns.get(s.id) ?? 0;
    const left = Math.max(0, (until - now) / 1000);
    d.classList.toggle("cooling", left > 0);
    const tag = d.querySelector(".dim");
    if (tag) tag.textContent = left > 0 ? `${left.toFixed(1)}s` : `MP ${s.mpCost} · ${s.coolTime}s`;
  });
}

function setConn(s: string): void {
  el("conn").textContent = s;
}

function pushEvent(text: string): void {
  events.push(text);
  if (events.length > 60) events.shift();
}

// ----------------------------------------------------------------------- boot

el("join").addEventListener("click", join);
(el("classSel") as HTMLSelectElement).addEventListener("change", (e) => {
  const v = Number((e.target as HTMLSelectElement).value);
  if (v) send({ t: "setclass", unitClass: v });
});
chatBox = el("chat") as HTMLInputElement;
chatBox.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const v = chatBox!.value.trim();
    if (v) send({ t: "chat", text: v });
    chatBox!.value = "";
    chatBox!.blur();
  } else if (e.key === "Escape") {
    chatBox!.blur();
  }
});
// track cooldowns client-side for the sweep animation
setInterval(() => {
  const now = Date.now();
  for (const s of skillBar) {
    const until = cooldowns.get(s.id);
    if (until == null) {
      // optimistically start the sweep when the key is pressed
    }
  }
  updateHud();
}, 100);
const keyHandler = (e: KeyboardEvent) => {
  if (!/^Digit[1-9]$/.test(e.code)) return;
  const i = Number(e.code.slice(5)) - 1;
  const s = skillBar[i];
  if (s) cooldowns.set(s.id, Date.now() + s.coolTime * 1000);
};
window.addEventListener("keydown", keyHandler);

connect();
requestAnimationFrame(draw);
