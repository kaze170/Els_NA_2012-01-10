# Lua binding (lua_tinker)

The engine embeds **Lua 5.1** plus **lua_tinker** (a C++ binding library) and
**KLuaManager / KLuabinder** (KOG's wrapper). Lua is statically linked, so the usual
`lua_load` / `luaL_loadfile` symbols do not appear in the binary; the load chain is
`sub_467CF0 → sub_478BB0 → sub_466870 → sub_A9CC80` with `sub_A9F0B0` as the
encrypted/plain gate.

## 1. Package search path

```
.\?.lua
!\lua\?.lua
!\lua\?\init.lua
!\?\.lua
!?\init.lua
```

`!` is a virtual-file prefix for the KOM archive. Scripts live under `lua/` (encrypted)
and `lua/common/`, `lua/unit/`, `lua/world/`, `lua/ui/`, ….

## 2. Manager objects and hook keys

| Global | Purpose |
|---|---|
| `g_pMain` | `CX2Main` singleton |
| `g_pWorldManager`, `g_pWorld` | world / stage data |
| `g_pUnitManager`, `g_pNpcExtraAbility` | units, NPC stats |
| `g_pItemManager`, `g_pCashItemManager`, `g_pCX2SetItemManager` | items |
| `g_pSkillTree`, `g_pQuestManager`, `g_pDungeonManager`, `g_pPetManager`, `g_pGuildManager` | progression data |
| `g_pEffectSet`, `g_pSoundManager`, `g_pXET`, `g_pFontManager`, `g_pEnumManager` | effects / resources |
| `g_pUIMajorParticle` / `g_pUIMinorParticle` / `g_pUIMajorXMeshPlayer` / `g_pUIMinorXMeshPlayer` | UI renderers |
| `g_pKTCamera`, `g_pKTDurant` | camera / misc |

Hook strings consumed by `KLuaManager`:

`LUA_STATE_START_FUNC`, `LUA_FRAME_MOVE_FUNC`, `LUA_CAMERA_MOVE_FUNC`,
`LUA_EVENT_PROCESS_FUNC`, `LUA_STATE_END_FUNC`, `LUA_FILE_NAME`, `LUA_FILE_NAME_UI`.

## 3. Binding helpers

`tools/lua_api_full.py` scans the `lua_tinker::` call sites in `x2.exe.c` and produces
`docs/lua_api_full.json` (1,354 entries). `tools/parse_cx2_api.py` extracts the
`CX2*` class/method table into `docs/cx2_api.json` (148 classes / 653 methods).

Three registration helpers dominate:

| Helper | Called from | Meaning |
|---|---|---|
| `lua_tinker::class_add<C>(L, "C")` (`sub_42F9A0` family) | `sub_43FB30` | declare a class |
| `lua_tinker::class_def<C>(L, "method", fn)` (`sub_438E90` family) | `sub_43FB30`, `sub_6545D0` | declare a method |
| `lua_tinker::mem_var<C,T>(L, "field", offset)` | — | expose a member variable |

Two registration sites:

* **`sub_43FB30`** — engine and UI globals (KTDG classes, math types, UI state).
* **`sub_6545D0`** — game classes: `CX2State`, `CX2Room`, `CX2DungeonRoom`,
  `CX2PVPRoom`, `CX2Data`, `CX2Unit`, `CX2User`, `CX2World`, `CX2WorldObject`,
  `CX2WorldObjectMesh`, `CX2WorldObjectSkinMesh`, `CX2WorldLayer`,
  `CX2ItemManager`, `CX2QuestManager`, `CX2RewardTable`, `CX2UIUnitManager`, …

Inherited methods are registered under the literal class name `__parent`, e.g.
`CX2DungeonRoom` and `CX2PVPRoom` both register `__parent` methods that are inherited
from `CX2Room`.

## 4. Registered C++ types

Exposed value types and their layouts:

| Type | Layout |
|---|---|
| `D3DXVECTOR2` | `x` @ 0, `y` @ 4 |
| `D3DXVECTOR3` | `x` @ 0, `y` @ 4, `z` @ 8 |
| `D3DXVECTOR4` | `x,y,z,w` @ 0,4,8,12 |
| `D3DXCOLOR` | `r` @ 0, `g` @ 4, `b` @ 8, `a` @ 12 |
| `D3DXMATRIX` | 16 floats, row-major, `@ 0,4,…,60` |
| `D3DXQUATERNION` | `x,y,z,w` @ 0,4,8,12 |
| `D3DVIEWPORT9` | `X` @ 0, `Y` @ 4, `Width` @ 8, `Height` @ 12, `MinZ` @ 16, `MaxZ` @ 20 |
| `CKTDGMatrix` | `_11.._44` @ 0,4,…,60 |
| `CPoint` | `x` @ 0, `y` @ 4 |
| `CRect` | `left` @ 0, `top` @ 4, `right` @ 8, `bottom` @ 12 |
| `ID3DXEffect` | `GetByName`, `SetFloat`, `SetFloatArray`, `SetMatrix`, `SetTechnique`, `Begin`, `BeginPass`, `EndPass`, `End` |
| `ID3DXFont` | `DrawTextA`, `DrawTextW` |
| `CX2WorldObjectMesh` | `SetXMesh`, `SetXMeshLOD`, `SetOriginalTexOffset`, `SetRenderParam`, `SetLayer`, `SetPos`, `SetRotate`, `SetScale`, `SetCanHide`, `SetNotRenderWhenHidden`, `SetAlphaObject`, `SetAlphaValue`, `SetFog`, `SetTex0UVSpeed`, `SetTex1UVSpeed`, `SetForceShow`, `SetTrackAni`, `SetTrackPlaySpeed`, `PlayTrack`, `SetChangeTexXET`, `SetCanAddBound`, `SetShowObject`, `GetRenderParam`, `SetCartoonTexType`, `SetOutlineWidth`, `SetColorFactor`, `SetOriginalColorFactor`, `SetBillBoardType`, `SetZOffset`, `SetCartoonOutlineType`, `SetHideXET`, `SetCanLookAtCamera`, `SetScaleByScreen`, `SetUseUnitScale`, `SetMeshCamera` |

## 5. Running data scripts

`tools/run_lua_data.py` is the working harness:

* `decrypt` XORs the file, `load(path)` returns a Python `Function`, and
  `Function.run(**kwargs)` executes it in the interpreter.
* `init_env()` installs the stub registry with every `Add*`/`Set*` method used by the
  corpus (`g_pUnitManager`, `g_pWorld`, `g_pEffectSet`, …).
* `TEXTOBJ` / `VEC3` are stand-ins for the lua_tinker vector constructors.
* `run_data_script(path)` loads `Enum.lua` first, runs the script, and returns the
  `recorder` dict.

```
python3 tools/run_lua_data.py decrypted/data036/UnitTemplet.lua
```

## 6. Lua ↔ native boundary conventions

* `mem_var` entries expose C++ members by byte offset; the interpreter's `MEMVAR` table
  mirrors these exactly so Lua-side field writes land on the right offsets.
* Methods registered with `class_def` take `self` as the first argument; the recorder
  strips it before storing arguments.
* `lua_tinker` functions visible in Lua are mostly `*_LUA` variants
  (`AddUnitTemplet_LUA`, `AddSkillTemplet_LUA`, `AddEffectSetTemplet_LUA`,
  `AddWorldEnumData_LUA`, `AddNpcEnumData_LUA`, `AddNPCExtraAbility_LUA`,
  `AddSubQuestTemplet_LUA`, `AddQuestTemplet_LUA`, `AddDefaultRoomTitle_LUA`,
  `AddLine_LUA`, `AddCameraData_LUA`, `AddTrigger_LUA`, `AddStartPos`,
  `SetTeamStartPos`, `SetLandHeight`, `AddSetItemData_LUA`).
