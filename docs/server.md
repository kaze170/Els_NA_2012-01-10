# Headless server + browser client

A TypeScript/Bun reimplementation of the game's server-side simulation, driven entirely
by the data extracted in `docs/*.json`. It does not re-run Lua — the Python pipeline in
`tools/` already executed every script and recorded the registration calls.

```
bun run server/src/main.ts        # http://localhost:3000
bun run dev                       # same, with --watch
bunx tsc --noEmit                 # typecheck
bun run tools/ws_smoke.ts 149     # headless protocol smoke test
```

## Layout

| Path | Role |
|---|---|
| `shared/protocol.ts` | Wire types shared by server and client |
| `server/src/main.ts` | Bun HTTP + WebSocket server, static client, JSON API |
| `server/src/engine/data.ts` | Lazy loader for `docs/*.json` |
| `server/src/engine/linemap.ts` | `CKTDGLineMap` analogue + nearest-point projection |
| `server/src/engine/unit.ts` | `CX2GameUnit` analogue (physics fields at their real offsets) |
| `server/src/engine/npc.ts` | NPC scripts: `INIT_PHYSIC` / `INIT_STATE` / `INIT_AI` / per-state tables |
| `server/src/engine/world.ts` | worlds, world stages, NPC templates/stats, dungeon stages |
| `server/src/engine/skills.ts` | 2,110 skill templates |
| `server/src/engine/items.ts` | 29,424 item templates, loot groups, NPC shops |
| `server/src/engine/skilltree.ts` | 686 skill-tree nodes (class/tier/prerequisites) |
| `server/src/engine/quests.ts` | 591 quests / 2,872 sub-quests, clear conditions |
| `server/src/engine/craft.ts` | 3,136 recipes, 15 crafting villages |
| `server/src/engine/setitem.ts` | 373 set-item groups, set bonuses |
| `server/src/engine/combat.ts` | damage model, NPC attack boxes, skill casting |
| `server/src/engine/game.ts` | rooms, target selection, AI, inventory, tick loop, snapshots |
| `client/index.html` | UI shell |
| `client/src/main.ts` | canvas renderer + WebSocket client (transpiled on the fly) |

## Data flow

```
KOM (data/dataNNN.kom)
  → tools/kom_extract.py      → extracted/
  → tools/lua_decrypt.py      → decrypted/
  → tools/extract_data_family.py / extract_npc_data.py / extract_dungeon_stages.py
                              → docs/*.json
  → server/src/engine/data.ts → simulation → WebSocket snapshots → canvas
```

## HTTP API

| Endpoint | Returns |
|---|---|
| `GET /api/health` | `{ok, rooms, tickRate}` |
| `GET /api/worlds` | 467 worlds |
| `GET /api/worlds/:id` | one world + resolved line map |
| `GET /api/linemaps` | 444 line maps with line/start counts |
| `GET /api/linemap/:file` | segments, start positions, team starts, cameras |
| `GET /api/npcs` | NPC templates (1,060) |
| `GET /api/skills` | 104 active skills (of 2,110 templates) |
| `GET /api/items` | first 2,000 of 29,424 items |
| `GET /api/items/:id` | one item template (stats, slot, price) |
| `GET /api/shops` | authored NPC shop stock by village |
| `GET /api/random-items` | loot-group entries |
| `GET /api/skilltree?class=N` | skill-tree nodes for a class |
| `GET /api/quests?npc=N` | quest count, or the quests an NPC gives |
| `GET /api/craft?village=N` | recipe count, or a village's recipes |
| `GET /api/sets` | set-item groups and their thresholds |
| `GET /api/dungeons` | 220 dungeon scripts, stages, sub-stages, spawn groups |
| `GET /api/vtables` | vtable slot tables |
| `GET /api/family/:name` | call census of any `docs/<name>.json` |
| `GET /api/docs` | documentation index |

## WebSocket protocol (`/ws`)

Client → server:

```json
{"t":"join","worldId":149,"name":"Elsword"}
{"t":"input","move":{"x":5076,"y":1100,"z":-1128},"run":true,"jump":false}
{"t":"skill","skillId":1000}
{"t":"chat","text":"hello"}
{"t":"interact","targetId":7}
{"t":"equip","itemId":7}
{"t":"unequip","slot":2}
{"t":"use","itemId":72000}
{"t":"buy","npcId":10000,"itemId":72000}
{"t":"sell","itemId":72000}
{"t":"learn","skillId":3}
{"t":"craftlist","villageId":20001}
{"t":"craft","recipeId":99840}
{"t":"enchant","itemId":7}
{"t":"setclass","unitClass":1}
{"t":"quest","action":"accept","questId":12000,"npcId":10001}
{"t":"quest","action":"complete","questId":12000}
{"t":"dialog","targetId":25}
{"t":"shop","npcId":10001}
{"t":"ping","ts":1234}
```

Server → client: `welcome`, `joined` (skill bar + class list), `skilltree`,
`inventory` (equipment + bag + ED, resent on every change), `dialog` (the NPC's
quests), `questlog`, `shop` (stock of the talked-to NPC), `snapshot` (60 Hz),
`event` (`join` / `chat` / `hit` / `skill` / `info` / `loot` / `level`), `pong`.

`hit` events are packed as `attacker:target:damage:crit:killed`.

## Simulation

* 60 Hz fixed step (`TICK_DT = 1/60`), catch-up capped at 8 steps per interval.
* `Room` = one world instance: line map + spawned NPCs + connected players.
* `Unit.frameMove(dt, lineMap)` mirrors `CX2GameUnit::FrameMove`:
  passive-speed override (`+700/+704` when `+6848 <= 0`) → intent → gravity/jump →
  integrate → line-map projection and ground clamp.
* NPC spawning comes from the dungeon `STAGE_LIST` data: `SUB_STAGE{n}.NPC_GROUP`
  gives `NPC_ID` + `START_POS` (an index into the line map's `AddStartPos` table).
  Only the entry stage's first sub-stage is spawned, one difficulty variant per
  world. `NO_DROP` spawns are escort/quest NPCs (they are not credited as kills).
* Stage flow: `CLEAR_COND{n}` on each sub-stage (`1:` = 0 reach-the-end, 1 keycode,
  3 kill `NPC_ID`, 4 keycode+count, 5 portal, 6 clear time) gates the step; clearing
  advances `dungeonStep` and credits every accepted `DUNGEON_CLEAR` sub-quest. A
  step only waits for NPCs the room actually spawned.
* NPC AI: `INIT_AI.TARGET` picks the nearest player in `TARGET_NEAR_RANGE`;
  `CHASE_MOVE`/`PATROL_MOVE` drive the move intent; `EVENT_PROCESS` drives state
  transitions (see below).
* Combat: NPC `DAMAGE_DATA` + `ATTACK_TIME{n}` windows, player skills by
  `m_fPowerRate`, mitigated by `100/(100+def)`.
* State changes are gated per event by `EVENT_INTERVAL_TIME{n}` and by whether the
  state carries motion (`SPEED_X`/`PASSIVE_SPEED_X` or a `WALK|DASH|JUMP|…` name) —
  in the engine a `WAIT`/`ATTACK_*` state holds the unit still.
* Items: `m_EqipPosition` picks the slot, `m_Stat` aggregates into the unit's
  HP/ATK/MATK/DEF/MDEF, `m_ItemType` 5 consumables restore HP/MP, `AddRandomItemTemplet`
  groups drive drops, `AddShopItemList_LUA` drives the NPC shop.
* Kills grant EXP (`15 + 6·npcLevel`), ED and a rolled loot-group drop; EXP uses a
  `120·level^1.6` curve because the real curve lives in the online DB, not the client.
  Defeated NPCs respawn at their start position after `RESPAWN_SECONDS` (3 s), as do
  dead players.
* Set items: `AddSetItemData_LUA` rows share a name across `m_SetID` tiers (10..14),
  so sets are keyed by name. Items are matched to a set by name ("Red Giant Set" owns
  "Red Giant's Sword"). The `m_Option1/2` ids resolve against the online DB and are
  absent from the client, so `setBonuses` applies a deterministic per-piece bonus
  instead of the real option table.
* Enchant: the client has no enchant table (online DB only), so `enchantItem` uses an
  approximation — `cost = 150·(lvl+1)^1.8` ED, success `max(25, 100 − 7·lvl)` %, failure
  keeps the level, cap +10. Weapons give `+40 atk/level`, armour `+25 def/level`.
* Crafting: `AddManufactureTemplet` recipes check `m_MaterialTable` + `m_Cost` ED and
  grant the `AddManufactureResultGroup` item. Shop villages (`AddShopItemList_LUA`,
  ids 20000+) and crafting villages (`AddManufactureVillageData`, ids 400xx) are
  mapped by index (`craftVillageForShop`).
* Skill tree: `AddSkillTreeTemplet_LUA` nodes are keyed by `(UNIT_CLASS, SKILL_ID)`;
  a node unlocks when its `m_vecPrecedingSkill` ids are learned and costs 1 SP.
  Learned skills add their `m_Stat` to the unit. Players get 5 SP + 2 per level.
* Quests: 591 quests / 2,872 sub-quests. Supported clear types are `TALK` (1),
  `KILL` (2), `COLLECT`/`COLLECT_ITEM` (3/4) and `DUNGEON_CLEAR` (8, driven by the
  stage-flow clears above); rank/time/damage/PVP types are reported as unsupported.
  Rewards are `m_iEXP` / `m_iED` / `m_iSP` / `m_vecItem`. `GET /api/quests` returns
  the raw sub-quest conditions too (`killNpc`, `killNum`, `item`, `dropRate`,
  `dungeon`, `clearCount`, `talkNpc`).
* The 2012-01-10 world list contains only dungeon stages (no village hub), so every
  room also spawns the eight lowest-level quest-giver NPCs (`questGivers`).

## Known deviations from the original

1. **`CT_*` condition tables are missing.** `EVENT_PROCESS` entries of type
   `SCT_CONDITION_TABLE` (7) name a global condition table (`CT_ANCIENT_CRAB_WAIT`, …)
   that `sub_55A7E0` looks up. No `CT_` global is defined anywhere in the 2,999
   decrypted scripts (verified by scanning every file), and the engine skips the
   transition when the lookup fails. The server approximates the condition from the
   destination state name (`…_ATTACK*` → target in range, `…_WALK` → wants to move,
   `…_WAIT` → idle, …). See `server/src/engine/npc.ts`.
2. **Damage model is simplified.** The original resolves hit reactions
   (`REACT_TYPE`), guard, groggy, extra damage and bone-attached attack spheres. The
   reimplementation uses a single range check and `100/(100+def)` mitigation.
3. **Animation timing** uses `ANIM_WAIT_TIME` when present, else 0.8 s; the original
   derives it from the `.x`/`.KSM` animation length.
4. **Rendering is schematic.** The client draws the line-map graph and unit positions,
   not the `.X`/`.KSM` meshes (those are still undecoded — see `formats.md`).
5. **Persistence is in-memory.** Rooms, inventories and EXP live only while the
   server runs; the original stores characters server-side in a DB.
6. **Only one difficulty variant is spawned** per world: the Normal/Hard/Expert
   scripts share a `WORLD_ID`, and the room takes the first script's sub-stages.
7. **`NPC.ai.target` acquisition uses `TARGET_RANGE`** (the outer radius), while
   `TARGET_NEAR_RANGE` is the radius inside which a target is never dropped.
8. **Stage progression is schematic.** The room walks the dungeon's sub-stage chain
   (spawning only the entry stage's first sub-stage) and advances on `CLEAR_COND`
   kinds 0/3/1/4; `PORTAL` (5), `CLEAR_TIME` (6) and the `NEXT_STAGE` vote are not
   modelled. NPCs defeated in other rooms/difficulties are not credited.
9. **Set-option and enchant values are approximations.** Both tables
   (`m_Option1/2`, enchant costs) are resolved server-side in the original and are not
   in the client; the reimplementation derives deterministic values.
10. **Village hubs are absent.** The 2012-01-10 world list contains only dungeon
   stages, so quest-giver NPCs are spawned near the stage start and shop stock comes
   from `AddShopItemList_LUA` only.
