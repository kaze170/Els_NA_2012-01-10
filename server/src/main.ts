/**
 * Elsword NA 2012-01-10 — headless game server.
 *
 * Bun HTTP + WebSocket server.  Serves:
 *   /                     the browser client (transpiled on the fly from TS)
 *   /app.js               the client bundle
 *   /api/worlds           world table
 *   /api/npcs             NPC template table
 *   /api/linemaps         line-map index
 *   /api/linemap/:file    one line map with segments and start positions
 *   /api/vtables          vtable slot tables
 *   /api/docs             the documentation index
 *   /ws                   WebSocket game protocol
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Game, type Player, type Room } from "./engine/game";
import { worlds, npcCount, npcTemplet, lineMapForWorld, dungeonScripts, stageFlow } from "./engine/world";
import { lineMaps, describe } from "./engine/linemap";
import { family } from "./engine/data";
import { TICK_RATE, type ClientMessage, type ServerMessage } from "../../shared/protocol";
import { activeSkills, skill, skillCount } from "./engine/skills";
import { item, items, itemCount, shopForNpc, shopVillages } from "./engine/items";
import { skillTreeClasses, skillTreeFor } from "./engine/skilltree";
import { craftCount, craftRecipes, craftVillageLinks, recipesForVillage } from "./engine/craft";
import { setCount, setList } from "./engine/setitem";
import { quests, questsForNpc, questCount, subQuestCount, subQuest } from "./engine/quests";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLIENT_TS = resolve(ROOT, "client", "src", "main.ts");
const CLIENT_HTML = resolve(ROOT, "client", "index.html");

const PORT = Number(process.env.PORT ?? 3000);
const game = new Game();

// ------------------------------------------------------------------ tick loop

const rooms = new Set<Room>();
let last = Date.now();
const interval = setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  // Fixed-step simulation with a catch-up cap.
  for (const room of rooms) {
    let acc = dt;
    let steps = 0;
    while (acc > 0 && steps < 8) {
      game.tick(room);
      acc -= 1 / TICK_RATE;
      steps++;
    }
    broadcast(room, game.snapshot(room, 0, false));
  }
}, 1000 / TICK_RATE);

function broadcast(room: Room, msg: ServerMessage): void {
  for (const p of room.players.values()) p.send(msg);
}

// ------------------------------------------------------------------ rooms

const sockets = new Map<any, { player: Player; room: Room }>();

function joinRoom(ws: any, worldId: number, name: string, rich = false): void {
  const room = game.roomFor(worldId);
  if (!room) {
    ws.send(JSON.stringify({ t: "event", kind: "error", text: `unknown world ${worldId}` }));
    return;
  }
  const player = game.addPlayer(room, name || "User", (m) => ws.send(JSON.stringify(m)));
  sockets.set(ws, { player, room });
  rooms.add(room);
  ws.send(
    JSON.stringify({
      t: "joined",
      playerId: player.id,
      unitClass: player.unit.unitClass,
      classes: skillTreeClasses(),
      skills: player.skills.map((id) => {
        const s = skill(id, 1);
        return { id, name: s?.name ?? `#${id}`, level: 1, coolTime: s?.coolTime ?? 0, mpCost: s?.mpCost ?? 0 };
      }),
    } satisfies ServerMessage),
  );
  ws.send(JSON.stringify(game.skillTreeMessage(player) satisfies ServerMessage));
  ws.send(JSON.stringify(game.questLogMessage(player) satisfies ServerMessage));
  if (rich) {
    // test/GM hook: enough materials and ED to exercise crafting
    for (const it of items()) {
      if (it.itemType === 6 || it.itemGrade > 0) game.grantItem(player, it.id, 99, false, false);
    }
    player.ed += 10_000_000;
    game.grantItem(player, 1, 1, false);
  }
  // inventory + equipment (the game sends this on every change too)
  ws.send(JSON.stringify(game.inventoryMessage(player) satisfies ServerMessage));
  ws.send(JSON.stringify(game.snapshot(room, player.id, true)));
  for (const p of room.players.values()) {
    if (p.id !== player.id) p.send({ t: "event", kind: "join", text: `${player.name} joined` });
  }
  console.log(`[room ${room.id}] ${player.name} joined world ${worldId} (${room.lineMap.segments.length} lines)`);
}

// ------------------------------------------------------------------ server

const transpiler = new Bun.Transpiler({ loader: "ts", target: "browser" });

let server: ReturnType<typeof Bun.serve>;

server = Bun.serve({
  port: PORT,
  hostname: "0.0.0.0",
  fetch(req, srv) {
    const url = new URL(req.url);
    const path = url.pathname;

    // WebSocket upgrade for the game protocol.
    if (path === "/ws" && srv.upgrade(req, { data: { playerId: 0 } })) return;

    if (path === "/" || path === "/index.html") {
      return html(readFileSync(CLIENT_HTML, "utf8"));
    }
    if (path === "/app.js") {
      const src = readFileSync(CLIENT_TS, "utf8");
      return new Response(transpiler.transformSync(src), {
        headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" },
      });
    }

    if (path === "/api/worlds") {
      return json(worlds().map((w) => ({ id: w.worldID, name: w.worldName, file: w.dataFileName })));
    }
    const worldMatch = path.match(/^\/api\/worlds\/(\d+)$/);
    if (worldMatch) {
      const id = Number(worldMatch[1]);
      const w = worlds().find((x) => x.worldID === id);
      if (!w) return notFound();
      const lm = lineMapForWorld(id);
      return json({
        id: w.worldID,
        name: w.worldName,
        file: w.dataFileName,
        lineMap: lm ? describe(lm.lineMap) : null,
        lineMapFile: lm?.lineMap.file ?? null,
      });
    }
    if (path === "/api/npcs") {
      const limit = Number(url.searchParams.get("limit") ?? 500);
      const all: Record<string, unknown>[] = [];
      const fam = family("npc_templet");
      for (const f of fam.files) {
        for (const a of f.calls["g_pUnitManager.AddNPCTemplet"] ?? []) {
          const t = (a[0] ?? {}) as Record<string, unknown>;
          all.push({ npcId: t.NPC_ID, name: t.NAME, desc: t.DESC, luaFile: t.LUA_FILE_NAME, model: t.MODEL0 });
          if (all.length >= limit) break;
        }
        if (all.length >= limit) break;
      }
      return json({ total: npcCount(), items: all });
    }
    if (path === "/api/linemaps") {
      return json(lineMaps().map((l) => ({ file: l.file, lines: l.segments.length, starts: l.startPositions.length })));
    }
    const lmMatch = path.match(/^\/api\/linemap\/(.+)$/);
    if (lmMatch) {
      const file = decodeURIComponent(lmMatch[1]);
      const lm = lineMaps().find((l) => l.file.replace(/^data\d+\//, "") === file.replace(/^data\d+\//, ""));
      if (!lm) return notFound();
      return json(lm);
    }
    // Generic accessor for any docs/<family>.json artifact.
    const famMatch = path.match(/^\/api\/family\/([a-z0-9_]+)$/);
    if (famMatch) {
      const name = famMatch[1];
      try {
        const f = family(name);
        const calls: Record<string, number> = {};
        for (const file of f.files) {
          for (const [k, v] of Object.entries(file.calls ?? {})) calls[k] = (calls[k] ?? 0) + v.length;
        }
        return json({
          family: name,
          files: f.files.length,
          errors: f.errors?.length ?? 0,
          calls,
          globals: f.files.filter((x) => x.globals).length,
        });
      } catch {
        return notFound();
      }
    }
    if (path === "/api/items") {
      const items: Record<string, unknown>[] = [];
      for (const f of family("item_templet").files) {
        for (const a of f.calls["g_pItemManager.AddItemTemplet"] ?? []) {
          const t = (a[0] ?? {}) as Record<string, unknown>;
          items.push({
            id: t.m_ItemID,
            type: t.m_ItemType,
            grade: t.m_ItemGrade,
            name: t.m_Name,
            desc: t.m_Description,
            price: t.m_Price,
            model: t.m_ModelName,
            equip: t.m_EqipPosition,
          });
          if (items.length >= 2000) break;
        }
        if (items.length >= 2000) break;
      }
      return json({ total: itemCount(), items });
    }
    const itemMatch = /^\/api\/items\/(\d+)$/.exec(path);
    if (itemMatch) {
      const d = item(Number(itemMatch[1]));
      return d ? json(d) : notFound();
    }
    if (path === "/api/sets") {
      return json({ total: setCount(), items: setList(400) });
    }
    if (path === "/api/craft") {
      const village = Number(url.searchParams.get("village") ?? 0);
      const all = village ? recipesForVillage(village) : craftRecipes(400);
      return json({
        total: craftCount(),
        villages: craftVillageLinks().length,
        items: all.map((r) => ({
          id: r.id,
          cost: r.cost,
          type: r.type,
          resultItemId: r.resultItemId,
          materials: r.materials,
        })),
      });
    }
    if (path === "/api/skilltree") {
      const cls = Number(url.searchParams.get("class") ?? 1);
      return json({ classes: skillTreeClasses(), nodes: skillTreeFor(cls) });
    }
    if (path === "/api/shops") {
      return json({ villages: shopVillages() });
    }
    if (path === "/api/random-items") {
      return json(family("random_item"));
    }
    if (path === "/api/quests") {
      const npc = Number(url.searchParams.get("npc") ?? 0);
      const all = npc ? questsForNpc(npc) : quests();
      return json({
        total: questCount(),
        subQuests: subQuestCount(),
        items: all.slice(0, 200).map((q) => ({
          id: q.id,
          title: q.title,
          startNpc: q.startNpcId,
          endNpc: q.endNpcId,
          level: q.condition.level,
          beforeQuests: q.condition.beforeQuests,
          repeat: q.repeat,
          subQuests: q.subQuests.map((id) => {
            const s = subQuest(id);
            return s
              ? { id: s.id, desc: s.desc, clearType: s.clearType, talkNpc: s.talkNpcId, killNpc: s.killNpcIds, killNum: s.killNum, item: s.collectionItemId, itemNum: s.collectionItemNum, dropRate: s.dropRate, dungeon: s.dungeonId, clearCount: s.dungeonClearCount }
              : { id };
          }),
          reward: q.reward,
        })),
      });
    }
    if (path === "/api/dungeons") {
      return json(
        dungeonScripts().map((d) => ({
          file: d.file,
          dungeonId: d.dungeonId,
          entryStage: d.entryStage,
          stages: [...d.stages.values()].map((s) => ({
            name: s.name,
            worldId: s.worldId,
            subStages: [...s.subStages.values()].map((sub) => ({
              name: sub.name,
              spawns: sub.npcGroup.length,
              npcs: sub.npcGroup.map((n) => n.npcId),
              flow: stageFlow(d, s.name, sub.name),
            })),
          })),
        })),
      );
    }
    if (path === "/api/skills") {
      const all = activeSkills();
      const limit = Number(url.searchParams.get("limit") ?? all.length);
      return json({
        total: skillCount(),
        active: all.length,
        items: all.slice(0, limit).map((s) => ({
          id: s.id,
          name: s.name,
          level: s.level,
          powerRate: s.powerRate,
          coolTime: s.coolTime,
          mpCost: s.mpCost,
          texture: s.texture,
        })),
      });
    }
    if (path === "/api/vtables") {
      return json(family("vtables"));
    }
    if (path === "/api/docs") {
      return json({ documents: ["architecture", "formats", "lua_binding", "data_families", "unit_physics"], artifacts: docsList() });
    }
    if (path === "/api/health") {
      return json({ ok: true, rooms: rooms.size, tickRate: TICK_RATE });
    }
    return notFound();
  },
  websocket: {
    open(ws) {
      ws.send(JSON.stringify({ t: "welcome", playerId: 0, worlds: worlds().map((w) => ({ id: w.worldID, name: w.worldName })) }));
    },
    message(ws, raw) {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      const ctx = sockets.get(ws);
      if (!ctx) {
        if (msg.t === "hello" || msg.t === "join") {
          joinRoom(
            ws,
            (msg as { worldId?: number }).worldId ?? 0,
            (msg as { name?: string }).name ?? "User",
            (msg as { rich?: boolean }).rich === true,
          );
        }
        return;
      }
      game.handle(ctx.player, ctx.room, msg);
    },
    close(ws) {
      const ctx = sockets.get(ws);
      if (ctx) {
        game.removePlayer(ctx.room, ctx.player.id);
        sockets.delete(ws);
        if (ctx.room.players.size === 0) rooms.delete(ctx.room);
      }
    },
  },
});

function html(body: string): Response {
  return new Response(body, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
function json(v: unknown): Response {
  return new Response(JSON.stringify(v), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function notFound(): Response {
  return new Response("not found", { status: 404 });
}
function docsList(): string[] {
  try {
    return readFileSync(resolve(ROOT, "docs", "README.md"), "utf8") ? [] : [];
  } catch {
    return [];
  }
}

console.log(`els-server listening on http://0.0.0.0:${server.port} (tick ${TICK_RATE} Hz)`);
process.on("SIGINT", () => {
  clearInterval(interval);
  server.stop(true);
  process.exit(0);
});
