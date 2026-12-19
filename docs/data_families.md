# Lua data families

All game data is authored as Lua 5.1 scripts and registered through manager singletons
(`g_pUnitManager`, `g_pItemManager`, …). Because the registration calls are plain Lua
calls with table literals, they can be captured by running the scripts under the stub
environment in `tools/run_lua_data.py` and recording the arguments.

**Extractor**: `tools/extract_data_family.py <out.json> <file.lua> …`
(files relative to `decrypted/`; `Enum.lua` is preloaded automatically). Only the calls
made by each script are recorded (per-file deltas), so shared recorders are not
re-counted.

```
python3 tools/extract_data_family.py docs/unit_templet.json data036/UnitTemplet.lua
```

## Inventory

| Dump | Source script(s) | Registrations |
|---|---|---|
| `unit_templet.json` | `data036/UnitTemplet.lua` | 31 `g_pUnitManager.AddUnitTemplet` |
| `npc_templet.json` | `data037/NPCTemplet.lua`, `data037/NPCStat.lua`, `data036/NpcExtraAbility.lua` | 1,060 `AddNPCTemplet`, 1,023 `AddNPCStat`, 8 `AddNPCExtraAbility_LUA` |
| `skill_templet.json` | `data036/NewSkillTemplet.lua` | 2,110 `AddSkillTemplet_LUA`, 686 `AddSkillTreeTemplet_LUA`, 8 `AddGuildSkillTreeTemplet_LUA` |
| `item_templet.json` | `data036/Item.lua` (20 MB) | 29,424 `g_pItemManager.AddItemTemplet` |
| `random_item.json` | `data036/RandomItem.lua` | 2,664 `g_pItemManager.AddRandomItemTemplet` |
| `shop_item.json` | `data036/ShopItem.lua` | 1 `AddShopItemGroup_LUA`, 20 `AddShopItemList_LUA` |
| `effect_set.json` | `data036/EffectSet.lua` | 849 `g_pEffectSet.AddEffectSetTemplet_LUA` |
| `world_data.json` | `data040/WorldData.lua` | 467 `g_pWorldManager.AddWorldData` |
| `worlds.json` | 505 `data040/*.lua` world stages | layers, object meshes, sky domes, BGM, fog |
| `line_maps.json` | 444 `*LineMap*.lua` / `*linemap*.lua` | 12,442 `AddLine_LUA`, 23,893 `AddStartPos`, 2,164 `SetTeamStartPos`, 158 `AddCameraData_LUA`, 11 `AddTrigger_LUA`, 444 `SetLandHeight` |
| `quest_data.json` | `data036/Quest.lua`, `data036/SubQuest.lua` | 591 `AddQuestTemplet_LUA`, 2,872 `AddSubQuestTemplet_LUA` |
| `random_item.json` / `shop_item.json` | `data036/RandomItem.lua`, `data036/ShopItem.lua` | see the Inventory section above |
| `dungeon_data.json` | `data035/DungeonData.lua` | 231 `AddDungeonData`, 10 `AddDefaultRoomTitle_LUA` |
| `cash_item_data.json` | `data036/PackageItemData.lua` | 3,346 `g_pCashItemManager.AddPackageItemData` |
| `set_item_data.json` | `data036/SetItem.lua` | 5,841 `g_pCX2SetItemManager.AddSetItemData_LUA` |
| `manufacture_item.json` | `data036/ManufactureItem.lua` | 3,742 `AddManufactureTemplet`, 2,144 `AddManufactureVillageData`, 14,606 `AddManufactureResultGroup` |
| `guild_data.json` | `data036/GuildData.lua` | guild level / EXP / factor tables |
| `pet_templet.json` | `data036/PetTemplet.lua` | 25 `g_pPetManager.AddPetTemplet` |
| `enum.json` | `data036/Enum.lua` | 250 globals |
| `enum_string.json` | `data036/EnumString.lua` | 421 `AddWorldEnumData_LUA`, 896 `AddNpcEnumData_LUA` |
| `npc_data.json` | 983 NPC/unit scripts (`data037` …) | `INIT_PHYSIC`, `INIT_STATE`, `INIT_SYSTEM`, `INIT_AI`, per-state tables |

## Schemas

### `AddUnitTemplet` (31 records — one per playable character / base unit)

`unitType`, `unitClass`, `name`, `description`, `basicWeaponItemID`, `basicHairItemID`,
`basicFaceItemID`, `basicBodyItemID`, `basicLegItemID`, `basicHandItemID`,
`basicFootItemID`, `m_RavenLeftArmItemID`, `m_CommonMotion`, `m_FieldMotion`,
`m_LobbyMotion`, `m_EmotionMotion`, `m_GameMotion0..2`.

First record: `unitType 1`, `unitClass 1`, `basicWeaponItemID 7`, basic item IDs 1–6,
motions `Motion_Elsword_Common.x`, `Motion_Elsword_Field.x`, `Motion_Elsword_Lobby.x`,
`Motion_Elsword_Emotion.x`, `Motion_Elsword.x`.

### `AddNPCTemplet` (1,060) / `AddNPCStat` (1,023)

* Templet: `NPC_ID`, `NAME`, `DESC`, `IS_NPC`, `CLASS_TYPE`, `LUA_FILE_NAME`,
  `LUA_FILE_NAME_UI`, `MODEL0`, `MOTION`, `NPC_FACE_TEXTURE`, `NPC_FACE_TEXTURE_KEY`.
* Stat: `NPC_ID`, `MAX_HP`, `ATK_PHYSIC`, `ATK_MAGIC`, `DEF_PHYSIC`, `DEF_MAGIC`,
  `DEF_RED/GREEN/BLUE/LIGHT/DARK/WIND`, `ACCURACY`, `AVOIDANCE`, `DAMAGE_TYPE`,
  `HARD_LEVEL`, `SCAN_NEAR_RANGE`, `SCAN_RATE`.

### `AddItemTemplet` (29,424)

`m_ItemID`, `m_ItemType`, `m_ItemGrade`, `m_Name`, `m_Description`,
`m_DescriptionInShop`, `m_Price`, `m_PricePvPPoint`, `m_PeriodType`, `m_Endurance`,
`m_EnduranceDamageMin/Max`, `m_RepairED`, `m_EqipPosition`, `m_ModelName`,
`m_ModelName1`, `m_AniXETName`, `m_AttachFrameName`, `m_AttachFrameName1`,
`m_ShopImage`, `m_DropViewer`, `m_SpecialAbilityList`, `m_Stat`, `ATTACHED_MESH`,
`SOCKET_OPTION`.

`m_ItemType`: 1 weapon, 2 armour/fashion, 3 accessory, 5 consumable, 6 material,
7 monster card, 8 pet, 9 costume, 11 etc. `m_UnitType`/`m_UnitClass` restrict who can
equip it (1 = Elsword, 2 = Aisha, 3 = Rena, 4 = Raven, 5 = Eve).

`m_EqipPosition` (slot index — the client has no name table for this enum, so the
mapping was read off the item names): 2 weapon, 6 hair, 7 face, 8 top, 9 bottom,
10 gloves, 11 shoes, 17 head, 18 face accessory, 19 arm, 20 back, 21 tail,
22 shoulder, 23 ring, 24 necklace, 25 weapon ornament, 36 Raven's left arm,
0 not equippable.

### `AddRandomItemTemplet` (2,664) — `docs/random_item.json`

`AddRandomItemTemplet(RANDOM_ITEM_ID, ITEM_ID, RATE)`; `sub_660F80` stores
`{groupId, itemId, rate}` and `sub_660FE0` keeps the entries whose rate is `<=` the
roll, i.e. the rates are cumulative weights. Group `61206` maps item `0` (no drop).

### `AddShopItemList_LUA` (20) — `docs/shop_item.json`

`VILLIAGE_ID`, `SALE_GROUP`, `SALE_ITEM`, and `SALE_ITEM_NPC = { npcId → ITEM_LIST }`
— the NPC shop stock, keyed by the NPC template id (e.g. village `20000`, NPC
`10000` → 69 items).

### `AddSkillTemplet_LUA` (2,110)

`m_eID`, `m_eType`, `m_Name`, `m_Desc`, `m_iSkillLevel`, `m_fSkillCoolTime`,
`m_fMPConsumption`, `m_fPowerRate`, `m_bBornSealed`, `m_bShowSkillLevel`,
`m_eActiveSkillUseCondtion`, `m_wstrTextureName`, `m_wstrTexturePieceName`, `m_Stat`,
plus `SA_*` special-ability fields (`SA_ATK_PHYSIC_TO_ATK_MAGIC`, `SA_MOVE_SPEED`,
`SA_MP_CONSUME_REL`, `SA_EFFECTIVE_TIME`, …).

### `AddSkillTreeTemplet_LUA` (686) / `AddGuildSkillTreeTemplet_LUA` (8)

`SKILL_ID`, `UNIT_CLASS`, `MAX_SKILL_LEVEL`, `TIER_INDEX`, `INDEX_IN_TIER`,
`m_vecPrecedingSkill` (a `;`-separated list of skill ids that must already be
learned). `UNIT_CLASS` covers the base characters (1 Elsword, 2 Aisha, 3 Rena,
4 Raven, 5 Eve) and every job advancement (10–19, 100–109). The same `SKILL_ID`
can appear under several classes, so the tree must be keyed by `(class, skill)`.

### `AddSetItemData_LUA` (5,841)

`{m_SetID, m_SetName, m_NeedPartsNum, m_Option1, m_Option2, …}`. Set ids come in
tiers of five that share one name (`10..14` = "Red Giant Set"), so the meaningful
grouping is by `m_SetName`; `m_NeedPartsNum` (2/4/5) are the option thresholds. The
`m_Option*` ids are **not** defined anywhere in the decrypted scripts — no option
table exists in the client — so they are resolved by the online server DB. Items are
linked to a set only by name (`Red Giant's Sword` → "Red Giant Set").

### `AddManufactureTemplet` (3,742) / `AddManufactureVillageData` (2,144) / `AddManufactureResultGroup` (14,606)

`AddManufactureTemplet` = `{m_ManufactureID, m_iServerGroupID, m_Cost, m_ResultGroupID,
m_ManufactureType, m_MaterialTable{n} = {m_MaterialID, m_MaterialCount}}`.
`AddManufactureVillageData` is positional: `(recipeId, villageId, {m_iServerGroupID})`, so
the 15 crafting villages (ids 400xx) are only recoverable by pairing the two call lists in
file order. `AddManufactureResultGroup` maps a result group to the item it produces.
The shop data uses a different village id range (20000+/10000+), so the server maps the two
by index.

### `AddQuestTemplet_LUA` (591) / `AddSubQuestTemplet_LUA` (2,872)

Quest: `m_iID`, `m_eQuestType`, `m_eStartNPCID`, `m_eEndNPCID`, `m_iFairLevel`,
`m_wstrTitle`, `m_wstrMainText`, `m_wstrThanksText`, `m_bRepeat`,
`QuestCondition` (`m_iLevel`, `m_iLimitLevel`, `m_eUnitType`, `m_eUnitClass`,
`m_iConditionItemID`, `m_vecBeforeQuestID`), `m_vecSubQuest`, and `Reward`
(`m_iEXP`, `m_iED`, `m_iSP`, `m_vecItem`).

Sub-quest: `m_iID`, `m_wstrDescription`, `m_eClearType`, `m_ClearCondition`.
Observed clear types: 1 `TALK` (`m_eTalkNPCID`), 2 `KILL` (`m_eKillNPCID{n}`,
`m_iKillNum`), 3/4 `COLLECT` (`m_iCollectionItemID`, `m_iCollectionItemNum`),
5 `RANK`, 6 `TIME`, 7 `DAMAGE`, 8 `DUNGEON_CLEAR` (`m_eDungeonID`,
`m_iDungeonClearCount`), 9 `PVP` (`m_ePVPType`, `m_iPVPPlay`, `m_iPVPWin`,
`m_iPVPKill`), 10–16 misc.

### `AddEffectSetTemplet_LUA` (849)

`NAME`, `EFFECT0..N` each with `EFFECT_TYPE`, `NAME`, `HYPER_NAME`, `START_TIME`,
`POSITION_OFFSET_X/Y/Z`, `TRACE`.

### `AddLine_LUA` (12,442)

`LINE_NUM`, `LINE_TYPE`, `POTAL_GROUP`, `STOP_FACTOR`, `FOOT_DUST_NAME`, `BEFORE_LINE`,
`NEXT_LINE`, `CAMERA_INDEX`, plus **string-encoded vectors**:

```lua
"1": "START_POS \t\t = D3DXVECTOR3(488.117, 151.576, -802.246)",
"2": "END_POS \t\t = D3DXVECTOR3(753.641, 151.576, -630.586)"
```

The engine's line-map loader evaluates those snippets, so the geometry is only
available by running the script (which the extractor does).

### World stages

`g_pWorld.SetLightPos / SetLightColor_LUA / SetOriginColor_LUA / SetLineMap / SetBGM /
AddEffectBGM_LUA / Add3DEffectBGM_LUA / SetFogWorld / CreateWorldLayer /
CreateObjectMesh / CreateSkyDome`; then per-object `g_pObjectMesh.SetXMesh /
SetXMeshLOD / SetLayer / SetPos / SetOriginalColorFactor / SetColorFactor / SetCanHide /
SetNotRenderWhenHidden / GetRenderParam / SetAlphaObject / SetFog / SetTex0UVSpeed /
SetForceShow`, and per-layer `g_pWorldLayer.Set*`.

## NPC behaviour scripts (`npc_data.json`)

983 scripts (one per NPC/monster) define global tables. Extracted with
`tools/extract_npc_data.py` → `docs/npc_data.json`:

* `INIT_PHYSIC` — 7 speed/gravity fields on all 983 templates.
* `INIT_STATE` (977), `INIT_SYSTEM` / `INIT_DEVICE` / `INIT_MOTION` / `INIT_COMPONENT`
  (952), `INIT_AI` (931: `TARGET`, `CHASE_MOVE`, `PATROL_MOVE`, `ESCAPE_MOVE`).
* One global per state, named `<UNIT>_<STATE>`, with `ANIM_NAME`, `PLAY_TYPE`,
  `TRANSITION`, `CAN_PUSH_UNIT`, `CAN_PASS_UNIT`, `LAND_CONNECT`, `SPEED_X/Y`,
  `PASSIVE_SPEED_X/Y`, `GUARD_DEFENCE*`, `EVENT_PROCESS` (numbered
  `{frame, state, condition-table}`), `DAMAGE_DATA` (`DAMAGE_TYPE`, `HIT_TYPE`,
  `REACT_TYPE`, `DAMAGE{PHYSIC,MAGIC}`), `ATTACK_TIME`, `SOUND_PLAY`, `VIEW_TARGET`,
  `SUPER_ARMOR`, `DEFENCE`, `INVINCIBLE`, `DYING_END`, `ALLOW_DIR_CHANGE`,
  `IMMADIATE_PACKET_SEND`, `ADD_POS_Y`, `ANIM_SPEED`, `DISABLE_ATTACK_BOX`.

Sample: `ANCIENT_CRAB_WALK` `SPEED_X = 300`, `ANCIENT_CRAB_JUMP_UP` `SPEED_Y = 1300`,
`ANCIENT_CRAB_ATTACK_A_COMBO1` `DAMAGE{PHYSIC: 1.4}`, `HIT_TYPE 9`.

## Notes / gotchas

* The recorder stubs every unknown global, so `D3DXVECTOR3` / `D3DXCOLOR` appear as
  recorded calls in the dumps. They are constructors, not data registrations.
* `name` / `description` fields in `AddUnitTemplet` come back as `{}` because the
  scripts pass an empty table that is filled from the string table at load time.
* `.xet` / `.tet` files are **not** in `decrypted/` (they are not XOR-encrypted); read
  them from `extracted/`.
