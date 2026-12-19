/**
 * WebSocket smoke test: join a world, receive snapshots, send input.
 *   bun run tools/ws_smoke.ts [worldId] [name]
 */
const worldId = Number(process.argv[2] ?? 149);
const name = process.argv[3] ?? "Smoke";

const ws = new WebSocket("ws://localhost:3000/ws");
let snapshots = 0;
let first: any = null;
let last: any = null;
let lineMap: any = null;
let timer: any = null;

ws.onopen = () => {
  console.log("open");
  ws.send(JSON.stringify({ t: "join", worldId, name, rich: true }));
};

let mySkills: { id: number; name: string; mpCost: number }[] = [];
let lastInv: any = null;
let lastShop: any = null;
let lastTree: any = null;
let lastDialog: any = null;
let lastLog: any = null;
let lastCraft: any = null;

ws.onmessage = (e: any) => {
  const m = JSON.parse(e.data);
  if (m.t === "welcome") {
    console.log("welcome, worlds:", m.worlds?.length);
    return;
  }
  if (m.t === "joined") {
    mySkills = m.skills ?? [];
    console.log("joined as", m.playerId, "skills:", mySkills.map((s) => `${s.id}:${s.name}`).join(", "));
    return;
  }
  if (m.t === "inventory") {
    lastInv = m;
    const eq = (m.equipped ?? []).map((e: any) => `${e.slotName}=${e.name}`).join(" ");
    console.log(`inventory: ${m.items?.length ?? 0} stacks, ED=${m.ed}, Lv${m.level} | ${eq}`);
    return;
  }
  if (m.t === "dialog") {
    lastDialog = m;
    const qs = (m.quests ?? []).map((q: any) => `${q.id}:${q.state}`).join(" ");
    console.log(`dialog ${m.npcName} (#${m.npcId}): ${qs || "no quests"}`);
    return;
  }
  if (m.t === "questlog") {
    lastLog = m;
    const s = (m.quests ?? []).map((q: any) => `${q.id}:${q.state}`).join(" ");
    console.log(`questlog: ${(m.quests ?? []).length} active, ${(m.completed ?? []).length} completed | ${s}`);
    return;
  }
  if (m.t === "skilltree") {
    lastTree = m;
    const avail = (m.nodes ?? []).filter((n: any) => n.available);
    console.log(`skilltree: SP=${m.sp} class=${m.unitClass} nodes=${m.nodes?.length} available=${avail.length}`);
    return;
  }
  if (m.t === "shop") {
    lastShop = m;
    const first = (m.items ?? [])[0];
    console.log(`shop from ${m.npcName} (#${m.npcId}): ${(m.items ?? []).length} items, first ${first?.name} (${first?.price} ED)`);
    return;
  }
  if (m.t === "craftlist") {
    lastCraft = m;
    console.log(`craftlist village ${m.villageId}: ${m.recipes?.length} recipes`);
    return;
  }
  if (m.t === "snapshot") {
    snapshots++;
    if (!first) first = m;
    last = m;
    if (m.lineMap) {
      lineMap = m.lineMap;
      console.log(
        `lineMap ${lineMap.file}: ${lineMap.segments.length} segments, ${lineMap.startPositions.length} starts, landHeight=${lineMap.landHeight}`,
      );
      const seg = lineMap.segments[0];
      console.log("  first segment", JSON.stringify(seg));
      // move toward the middle of the first segment
      const tx = (seg.start.x + seg.end.x) / 2;
      const tz = (seg.start.z + seg.end.z) / 2;
      const ty = (seg.start.y + seg.end.y) / 2;
      setTimeout(() => ws.send(JSON.stringify({ t: "input", move: { x: tx, y: ty, z: tz }, run: true, jump: false })), 300);
      // walk up to the nearest NPC, then cast the first active skill at it
      setTimeout(() => {
        const npc = (last?.units ?? []).find((u: any) => u.kind === "npc" && !u.dead);
        if (!npc) return;
        console.log("approaching npc", npc.name, JSON.stringify(npc.pos));
        ws.send(JSON.stringify({ t: "input", move: { ...npc.pos }, run: true, jump: false }));
      }, 1200);
      setTimeout(() => {
        const npc = (last?.units ?? []).find((u: any) => u.kind === "npc" && !u.dead);
        if (npc) ws.send(JSON.stringify({ t: "input", move: { ...npc.pos }, run: false, jump: false }));
        const id = mySkills[0]?.id ?? 1000;
        console.log("casting skill", id);
        ws.send(JSON.stringify({ t: "skill", skillId: id }));
      }, 2600);
      setTimeout(() => ws.send(JSON.stringify({ t: "chat", text: "hello" })), 3200);
      // inventory: equip the first equippable stack, then trade with the nearest NPC
      setTimeout(() => {
        const inv = (lastInv?.items ?? []).find((i: any) => i.equipPosition !== 0);
        if (inv) {
          console.log("equipping", inv.name);
          ws.send(JSON.stringify({ t: "equip", itemId: inv.itemId }));
        }
      }, 3400);
      setTimeout(() => {
        // prefer a quest-giving NPC (a named village NPC) over the nearest monster
        const npcs = (last?.units ?? []).filter((u: any) => u.kind === "npc" && !u.dead);
        const giver = npcs.find((u: any) => /^[A-Z][a-z]+$/.test(u.name)) ?? npcs[0];
        if (giver) {
          console.log("talking to", giver.name);
          ws.send(JSON.stringify({ t: "interact", targetId: giver.id }));
        }
      }, 3800);
      // learn the first available skill-tree node
      setTimeout(() => {
        const avail = (lastTree?.nodes ?? []).filter((n: any) => n.available);
        if (avail.length) {
          console.log("learning skill", avail[0].skillId, avail[0].name);
          ws.send(JSON.stringify({ t: "learn", skillId: avail[0].skillId }));
        }
      }, 4000);
      // keep hitting the weakest NPC so the kill / loot / EXP path is exercised
      setTimeout(() => {
        const weak = (last?.units ?? [])
          .filter((u: any) => u.kind === "npc" && !u.dead)
          .sort((a: any, b: any) => a.hp - b.hp)[0];
        if (!weak) return;
        ws.send(JSON.stringify({ t: "input", move: { ...weak.pos }, run: true, jump: false }));
        castAffordable(1);
      }, 5200);
      setTimeout(() => castAffordable(2), 5800);
      setTimeout(() => castAffordable(3), 6400);
      setTimeout(() => {
        if (lastDialog?.npcId) ws.send(JSON.stringify({ t: "shop", npcId: lastDialog.npcId }));
      }, 4100);
      setTimeout(() => {
        const q = (lastDialog?.quests ?? []).find((x: any) => x.state === "available");
        if (q) {
          console.log("accepting quest", q.id, q.title);
          ws.send(JSON.stringify({ t: "quest", action: "accept", questId: q.id, npcId: lastDialog.npcId }));
        }
      }, 4300);
      // accept a pure TALK quest too, then talk again to finish it
      setTimeout(() => {
        const q = (lastDialog?.quests ?? []).find(
          (x: any) => x.state === "available" && x.subs.every((s: any) => s.clearType === 1),
        );
        if (q) {
          console.log("accepting talk quest", q.id, q.title);
          ws.send(JSON.stringify({ t: "quest", action: "accept", questId: q.id, npcId: lastDialog.npcId }));
        }
      }, 4600);
      // talk to every named (village) NPC so TALK sub-quests complete
      for (let i = 0; i < 8; i++) {
        setTimeout(() => {
          const npcs = (last?.units ?? []).filter((u: any) => u.kind === "npc" && !u.dead && /^[A-Z][a-z]+$/.test(u.name));
          if (npcs[i]) ws.send(JSON.stringify({ t: "interact", targetId: npcs[i].id }));
        }, 4900 + i * 250);
      }
      setTimeout(() => {
        for (const q of lastLog?.quests ?? []) {
          if (q.state !== "completable") continue;
          console.log("completing quest", q.id, q.title);
          ws.send(JSON.stringify({ t: "quest", action: "complete", questId: q.id, npcId: q.endNpc || undefined }));
        }
      }, 7000);
      setTimeout(() => {
        const want = (lastShop?.items ?? []).find((i: any) => i.name === "Fried egg") ?? (lastShop?.items ?? [])[0];
        if (want) {
          console.log("buying", want.name, "from", lastShop.npcId);
          ws.send(JSON.stringify({ t: "buy", npcId: lastShop.npcId, itemId: want.itemId }));
        }
      }, 4400);
      // crafting: Lenpad (#10007) runs the village 20001 shop
      setTimeout(() => {
        const npc = (last?.units ?? []).find((u: any) => u.kind === "npc" && u.npcId === 10007);
        if (npc) ws.send(JSON.stringify({ t: "shop", npcId: 10007 }));
      }, 4500);
      setTimeout(() => {
        const vid = lastShop?.villageId ?? (lastCraft?.villageId || 20001);
        ws.send(JSON.stringify({ t: "craftlist", villageId: vid }));
      }, 4700);
      setTimeout(() => {
        const r = (lastCraft?.recipes ?? [])[0];
        if (r) {
          console.log("crafting recipe", r.id, "→", r.resultItemId);
          ws.send(JSON.stringify({ t: "craft", recipeId: r.id }));
        } else {
          console.log("no craft recipes received");
        }
      }, 5000);
      timer = setTimeout(finish, 9000);
    }
    return;
  }
  if (m.t === "event") console.log("event:", m.kind, m.text);
  if (m.t === "pong") console.log("pong");
};

ws.onerror = (e: any) => console.log("error", e?.message ?? e);
ws.onclose = () => console.log("closed");

/** Cast a skill the player can actually afford, closest to the preferred slot. */
function castAffordable(prefer: number) {
  const me = (last?.units ?? []).find((u: any) => u.kind === "user");
  const mp = me?.mp ?? 0;
  const pick = [prefer, 0, 1, 2, 3, 4, 5].map((i) => mySkills[i]).find((s) => s && s.mpCost <= mp);
  if (!pick) return;
  console.log("casting skill", pick.id, pick.name, `(mp ${mp})`);
  ws.send(JSON.stringify({ t: "skill", skillId: pick.id }));
}

function finish() {
  clearTimeout(timer);
  const units = last?.units ?? [];
  console.log(`snapshots=${snapshots} tick=${last?.tick} time=${last?.time} units=${units.length}`);
  for (const u of units.slice(0, 8)) {
    console.log(
      `  #${u.id} ${u.kind} ${u.name} state=${u.state} hp=${u.hp}/${u.maxHp} pos=${u.pos.x.toFixed(1)},${u.pos.y.toFixed(1)},${u.pos.z.toFixed(1)} vel=${u.vel.x.toFixed(1)},${u.vel.y.toFixed(1)}`,
    );
  }
  const me = units.find((u: any) => u.kind === "user");
  if (me) {
    console.log("player:", `state=${me.state} hp=${me.hp}/${me.maxHp} mp=${me.mp}/${me.maxMp} dead=${me.dead}`);
    console.log("player moved:", JSON.stringify(me.pos), "target:", JSON.stringify(me.target));
  }
  const hurt = units.filter((u: any) => u.kind === "npc" && u.hp < u.maxHp);
  console.log(`npcs damaged: ${hurt.length}`, hurt.slice(0, 5).map((u: any) => `${u.name}#${u.id} ${u.hp}/${u.maxHp}`).join(" "));
  ws.close();
  process.exit(0);
}
