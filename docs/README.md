# Elsword NA 2012-01-10 — Client Reverse Engineering

This directory documents the reverse engineering of the Elsword NA client build
`2012-01-10` (`kaze170/Els_NA_2012-01-10`). The client is KOG's **KTDG** framework,
a 32-bit MSVC / Direct3D9 / Lua 5.1 game engine.

## Repository layout

| Path | Contents |
|---|---|
| `data/` | The original distribution: `x2.exe` (8.5 MB client), 129 `dataNNN.kom` asset packages (3.5 GB), DX9 runtime DLLs, `fmodex.dll`, fonts, `*.fx` HLSL sources, `*.ess`. |
| `extracted/` | All 54,289 files decompressed from the KOM packages (untracked). |
| `decrypted/` | The 3,025 Lua/text files after XOR de-encryption (untracked). **Use this tree for Lua analysis.** |
| `tools/` | Python 3 tooling (untracked): KOM parser, Lua 5.1 interpreter/disassembler, decompilers helpers, vtable dumper. |
| `docs/` | This documentation plus machine-readable JSON indexes. |

## Documents

| File | Subject |
|---|---|
| [architecture.md](architecture.md) | Engine structure, class hierarchy, vtables, per-frame (`FrameMove`) pipeline, memory layouts. |
| [formats.md](formats.md) | KOM package format, Lua byte-code encryption, XET/TET scripts, DirectX `.X` / KME / KSM mesh containers, textures. |
| [lua_binding.md](lua_binding.md) | Lua 5.1 integration: load chain, registration helpers, the 1,354-entry API, Lua-exposed unit methods. |
| [data_families.md](data_families.md) | The Lua data scripts (unit/NPC/skill/item/world/line-map/quest/dungeon/…) and their JSON dumps. |
| [unit_physics.md](unit_physics.md) | `CX2GameUnit` physics/state field map and the per-frame integration model. |
| [server.md](server.md) | The TypeScript/Bun headless server + browser client: layout, API, protocol, deviations. |

## Machine-readable indexes

| File | Content |
|---|---|
| `kom_inventory.json` | All 54,289 KOM entries with source package. |
| `lua_api_full.json` | 1,354 Lua registrations from `sub_43FB30` + `sub_6545D0` (165 class names). |
| `cx2_api.json` | 148 game classes / 653 methods+members from `sub_6545D0`. |
| `lua_classes.json`, `lua_api.json`, `lua_api_raw.json` | Derived Lua API views. |
| `lua_dump.json` | Per-file string/number/local/upvalue inventory for all 2,999 Lua scripts. |
| `x2_c_index.json` | 653 Hex-Rays declarations and 88 vftable addresses extracted from `x2.exe.c`. |
| `vtables.json` | Primary vtable slot tables for `CKTDGObject`, `CX2GameUnit`, `CX2GUNPC`, `CX2GUUser`, `CX2GUElsword_SwordMan`. |
| `npc_data.json` | 983 NPC/unit scripts → `INIT_PHYSIC`, `INIT_STATE`, `INIT_AI`, per-state tables. |
| `unit_templet.json` | 31 `AddUnitTemplet` records. |
| `npc_templet.json` | 1,060 `AddNPCTemplet`, 1,023 `AddNPCStat`, 8 `AddNPCExtraAbility_LUA`. |
| `skill_templet.json` | 2,110 `AddSkillTemplet_LUA`, 686 `AddSkillTreeTemplet_LUA`, 8 guild trees. |
| `item_templet.json` | 29,424 `AddItemTemplet` records. |
| `random_item.json` | 2,664 `AddRandomItemTemplet(groupId, itemId, rate)` loot-group entries. |
| `shop_item.json` | 20 `AddShopItemList_LUA` village shop lists (`VILLIAGE_ID` → NPC → item list). |
| `effect_set.json` | 849 `AddEffectSetTemplet_LUA` records. |
| `world_data.json` | 467 `AddWorldData` records. |
| `worlds.json` | 505 world stage scripts (layers, object meshes, sky domes, BGM, fog). |
| `line_maps.json` | 444 line-map scripts (12,442 lines, start positions, cameras, triggers). |
| `quest_data.json` | 591 `AddQuestTemplet_LUA`, 2,872 `AddSubQuestTemplet_LUA`. |
| `dungeon_data.json` | 231 `AddDungeonData`, 10 room titles. |
| `cash_item_data.json` | 3,346 `AddPackageItemData`. |
| `set_item_data.json` | 5,841 `AddSetItemData_LUA`. |
| `manufacture_item.json` | 3,742 manufacture templates + villages + result groups. |
| `guild_data.json` | Guild level/EXP/factor tables. |
| `pet_templet.json` | 25 `AddPetTemplet`. |
| `enum.json` | 250 enums/globals defined by `Enum.lua`. |
| `enum_string.json` | 421 world + 896 NPC enum strings. |
| `dungeon_stages.json` | 220 `Dungeon_*.lua` scripts → `STAGE_LIST` (stages, sub-stages, NPC spawn groups, clear conditions). |

## Key facts at a glance

* **Executable**: `data/x2.exe`, 32-bit PE, `.text` at VA `0x401000` (file offset `0x400`,
  size `0x7426E5`), `.rdata` at `0xB44000`/`0x742C00`, `.data` at `0xC67000`/`0x864E00`.
  VA→file offset: `off = va - 0x401000 + 0x400` inside `.text`.
* **Decompile**: `data/x2.exe.c` — Hex-Rays 9.5 output, 1,387,626 lines, MSVC, with
  `PyClassInformer` comments that reveal C++ class names and inheritance.
* **Assets**: 129 KOM packages listed by `Komfiles.xml`; 54,289 files, 2,991 MiB.
* **Lua**: XOR-encrypted Lua 5.1 byte-code, 12-byte repeating key
  `02 aa f8 c6 dc ab 47 26 ef bb 00 98`.
* **Frame update**: primary vtable slot **1** (`vptr+4`) is
  `FrameMove(double fTime, float fElapsedTime)`.
  `CX2GameUnit` = `0x77AE60`, `CX2GUNPC` = `0x7AB7B0`, `CX2GUUser` = `0x8A3E80`.
* **Primary vtables**: `CKTDGObject 0xB6A52C`, `CX2GameUnit 0xB98274`,
  `CX2GUNPC 0xB9AA5C`, `CX2GUUser 0xBB573C`.
* **Sandbox limits**: 2 cores, 3 GB RAM, ~13 GB free disk. Do not load whole KOMs at once.

## Tooling quick reference

```bash
python3 tools/kom_extract.py                 # extract all KOMs -> extracted/
python3 tools/lua_decrypt.py                 # XOR-decrypt .lua/.txt -> decrypted/
python3 tools/run_lua_data.py decrypted/data036/Enum.lua
python3 tools/c_func.py addr 0077AE60        # slice a function body out of x2.exe.c
python3 tools/c_func.py name sub_77AE60
python3 tools/vtbl_dump.py 0xB98274 120      # dump a vtable with resolved names
python3 tools/extract_data_family.py out.json data036/UnitTemplet.lua ...
```
