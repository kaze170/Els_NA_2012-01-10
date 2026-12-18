# Unit physics

All offsets are byte offsets into the `CX2GameUnit` object. `this + 340` is the
per-frame elapsed time in seconds (`fElapsedTime`), refreshed by
`CX2GameUnit::FrameMove` (`0x77AE60`) at its first statement:

```c
*(float *)(this + 336) = fTime;      // double, truncated
*(float *)(this + 340) = fElapsedTime;
```

## 1. Where the numbers come from

Physics values originate in two places.

### 1.1 Template `INIT_PHYSIC` — parsed by `0x77D030` (CX2GameUnit slot 84)

```c
sub_A9D010(this+344, "INIT_PHYSIC");
  "RELOAD_ACCEL"     -> this+548
  "G_ACCEL"          -> this+552
  "MAX_G_SPEED"      -> this+556
  "WALK_SPEED"       -> this+560
  "RUN_SPEED"        -> this+564
  "JUMP_SPEED"       -> this+568
  "DASH_JUMP_SPEED"  -> this+572
sub_77CB80(this+692, this+528);   // default SPEED_X
sub_A9D1E0(this+344, "IGNORE_LINE_SPEED", this+9740);
sub_77CB80(this+364, this+528);
```

`this + 344` is the current Lua state table (`KLuaManager`); `sub_A9D540` reads a
float key, `sub_A9D1E0` a bool, `sub_A9D010` a nested table.

### 1.2 Per-state table `<UNIT>_<STATE>` — parsed by `0x7A23F0` (CX2GUNPC slot 124)

The authoritative field→offset map (all verified in the decompiled body):

| Lua key | Offset | Type |
|---|---|---|
| `SPEED_X` | `+692` | float |
| `SPEED_Y` | `+696` | float |
| `PASSIVE_SPEED_X` | `+700` | float (default `-1` = unset) |
| `PASSIVE_SPEED_Y` | `+704` | float (default `-1` = unset) |
| `DOWN_ACCEL` | `+708` | float |
| `G_ACCEL` | `+716` | float |
| `ANIM_WAIT_TIME` | `+13476` | float |
| `ANIM_SPEED` | `+13624` | float |
| `ADD_ROTATE_X/Y/Z` | `+13428 / +13432 / +13436` | float |
| `SWAP_UNIT_WIDTH_HEIGHT` | `+13440` | bool |
| `DYING_END` | `+12892` | bool |
| `ESCAPE_END` | `+12893` | bool |
| `USE_MIND_FLAG` | `+12895` | bool |
| `NEVER_MOVE` | `+12898` | bool |
| `IGNORE_LINE_SPEED` | `+9740` | bool |
| `LAND_CONNECT` | `+11940` | bool |
| `NOTUSE_LANDCONNECT` | `+12124` | bool |
| `FALL_DOWN` | `+12077` | bool |
| `AFTER_IMAGE` | `+12036 / +12040` | — |
| `SUPER_ARMOR` / `SUPER_ARMOR_NOT_RED` | — | bool |
| `INVINCIBLE`, `DEFENCE`, `REVENGE`, `REFLECT_MAGIC`, `SLASH_TRACE` | — | sub-tables |
| `GUARD_DEFENCE_FRONT` / `GUARD_DEFENCE_BACK` | `+12089 / +12090` | bool |
| `DAMAGE_DOWN` | `+12096` | bool |
| `ATTACK_FOLLOW_HITTER` | `+13472` | bool |
| `ATTACK_FOLLOW_HITTER_POS_FRONT` | `+13473` | bool |
| `DISABLE_GRAVITY_TIME_START/END` | `+9788 / +9792` | float |
| `IGNORE_LINE_TIME_START/END` | `+9796 / +9800` | float |
| `SLASH_TRACE_TIP_WIDE` | `+12060` | float |
| `ENABLE_HEIGHT_FIX` | `+13904` | bool |
| `DYING_SPEED` | — | float |
| `CUSTOM_STATE_DELETE_EFFECT_SET`, `TALK_BOX`, `ENABLE_WEAPON`, `DISABLE_WEAPON`, `ENABLE_ATTACK_BOX`, `DISABLE_ATTACK_BOX`, `ENABLE_COLLISION_BOX`, `DISABLE_COLLISION_BOX`, `PARTICLE_SEQ`, `MESH_PLAYER`, `CAMERA_CRASH`, `AFTER_IMAGE` | — | sub-tables |

`EVENT_PROCESS` is an array of `{frame, state, condition-table}` triples; the condition
table keys are `DISTANCE_TO_TARGET_NEAR`, `DISTANCE_OVER_TARGET_NEAR`,
`TARGET_ABOVE_ME`, `TARGET_BELOW_ME`, `SMALL_THEN_Y_SPEED`, `STATE_TIME_OVER`,
`ANIM_EVENT_TIMER`, `MY_HP_LESS_THAN_PERCENT`, `MY_HP_MORE_THAN_PERCENT`,
`MY_MP_LESS_THAN_PERCENT`, `MY_MP_MORE_THAN_PERCENT`, `MY_MP_MORE_THAN`,
`ATTACK_SUCCESS`, `SAME_LINE_WITH_TARGET`, `ESCAPE_CHECK`, `HIGHER_THEN_POS_Y`,
`TIMER_ELAPSED0..9`, `CHECK_TARGET_DIRECTION`, `TARGET_RIGHT`, `FOOT_ON_LINE`.

## 2. Runtime speed/velocity fields

| Offset | Field | Notes |
|---|---|---|
| `+692` | `SPEED_X` | horizontal velocity (units/s) |
| `+696` | `SPEED_Y` | vertical velocity |
| `+700` | `PASSIVE_SPEED_X` | external force velocity; `-1` = unused |
| `+704` | `PASSIVE_SPEED_Y` | external force velocity; `-1` = unused |
| `+708` | `DOWN_ACCEL` | |
| `+716` | `G_ACCEL` | gravity acceleration, copied from template `+552` |
| `+740` | speed multiplier | scales `SPEED_X/Y` and `PASSIVE_SPEED_*` |
| `+748`, `+764`, `+780`, `+796` | per-channel cooldown timers | decremented by `fElapsedTime` in `FrameMove` |
| `+12144` | | accumulates `fElapsedTime` |

### 2.1 Passive speed is applied only when `+6848 <= 0`

`CX2GUNPC::sub_797900` (`0x797900`, slot 126):

```c
if ( *(float *)(this + 6848) <= 0.0 ) {
    if ( *(float *)(this + 700) != -1.0 ) *(float *)(this + 692) = *(float *)(this + 700) * *(float *)(this + 740);
    if ( *(float *)(this + 704) != -1.0 ) *(float *)(this + 696) = *(float *)(this + 704) * *(float *)(this + 740);
}
```

### 2.2 Speed multiplier is recomputed from buffs

`0x788F70` / `0x7C0B50` / `0x641550` iterate the 16-byte buff records and scale
`+692/+696`; `CX2GUUser::sub_897700` writes the result back to `+740`:

```c
if ( v554 != *(float *)(this + 740) ) *(float *)(this + 740) = v554;
```

### 2.3 Clamping

`CX2GUNPC` slot 112 (`0x7893F0`) clamps `+692/+696/+700` against `a2+644` and `800.0`.
`CX2GameUnit` slot 84's `sub_77CB80` is the "copy with clamp" helper.

### 2.4 Ground / line interaction

* `CX2GUNPC` slot 122 (`0x78A060`, 1,517 lines) — line-map collision, land/connect
  resolution.
* `IGNORE_LINE_SPEED` (`+9740`) suppresses line-derived speed.
* `LAND_CONNECT` (`+11940`) / `NOTUSE_LANDCONNECT` (`+12124`) control snapping.
* `FOOT_ON_LINE` is a transition condition.

## 3. Position

| Offset | Field |
|---|---|
| `+12164/+12168/+12172` | render-object position (x,y,z) |
| `+12176/+12180/+12184` | secondary position |
| `+12184/+12188/+12192` | rotation in **degrees** (`0.01745329238474369` converts to radians in `sub_897700`) |
| `+12200/+12204/+12208` | line-map position (x,y,z) |
| `+12216` | byte: `fabs(target_y - computed_y) < 30.0` |
| `+12220/+12224/+12228` | computed (line-map projected) position |
| `+12224/+12228/+12232` | `ADD_POS_X/Y/Z` (world position) |
| `+12236` | line-map index byte |
| `+12252/+12256/+12260` | **target position** (user input / AI destination) |
| `+12264` | line-map segment index used by the projection |
| `+12668/+12672/+12676` | fallback position source |
| `+12644…+12664` | six floats integrated into `+2728…+2748` each frame |
| `+2808` | render object; `sub_AE5790(obj, pos, linemap_pos, rot)` applies it |

### 3.1 Target position override

`CX2GUUser::sub_897700` picks the target from two optional sources, in order:

```c
if ( *(BYTE *)(this + 13452) == 1 ) {          // target set by skill/AI helper
    *(f32*)(this+12252) = *(f32*)(this+13456);
    *(f32*)(this+12256) = *(f32*)(this+13460);
    *(f32*)(this+12260) = *(f32*)(this+13464);
}
if ( *(BYTE *)(this + 13968) == 1 ) {          // target set by the second helper
    *(f32*)(this+12252) = *(f32*)(this+13984);
    *(f32*)(this+12256) = *(f32*)(this+13988);
    *(f32*)(this+12260) = *(f32*)(this+13992);
}
```

then it writes the render object:

```c
v33 = (v32 = *(this+12964)[+20]) ? sub_4044D0(v32) : *(this+12964)[+24];
sub_45B720(v33, target_x, target_y, target_z);
```

### 3.2 Line-map projection

```c
sub_47C5A0(linemap, out, target_x, target_y, target_z, /*tol*/30.0, &lineIndex);
*(this+12220..+12228) = out;                    // computed position
*(BYTE*)(this+12216) = fabs(target_y - out_y) < 30.0;
```

`sub_47C2C0(linemap, index)` fetches a line record; `sub_404FF0` and `sub_491340`
handle the render-side position. The render object at `+2808` is updated by
`sub_AE5790` with the computed position and the rotation triple `+12164/+12168/+12172`.

## 4. Per-frame integration order

`CX2GUUser::FrameMove` (`0x8A3E80`) → base `CX2GameUnit::FrameMove` (`0x77AE60`) →
then, back in the user override:

```c
(*(void (__thiscall **)(int))(*(_DWORD *)this + 648))(this);   // slot 162 -> 0x897700
```

Inside `0x897700` the order is roughly:

1. `sub_88D570(this, fElapsedTime)` and the `+13104`-scaled camera/UI updates.
2. Cooldown timers (`+10304`, `+13400`, `+13468`, `+13472`, `+9908`, `+13720`, …).
3. Rotation decay: `+12164 += fElapsedTime` unless `+10412 == 0`.
4. Target-position selection (§3.1) and render-object write.
5. Buff timers (`sub_76E080` on ~20 offsets) and `+740` recompute.
6. Line-map projection (§3.2) and the `30.0` near-target test.
7. `sub_45B720` / `sub_404FF0` for the camera and UI-attached objects.
8. `+692 / 20.0` used as a per-step displacement when the unit is in the
   "camera crash / knockback" path.

`CX2GUNPC::sub_797900` (slot 126) follows the same shape without the user-input target
block; it uses `+12224/+12228/+12232` and `+12200/+12204/+12208` directly.

## 5. Helper functions

| Address | Role |
|---|---|
| `0x77CB80(dst, src)` | copy/clamp a float field |
| `0x77D030` | parse template `INIT_PHYSIC` |
| `0x7A23F0` | parse per-state physics/flags (slot 124) |
| `0x787570` | reset `+692/+696 = 0`, `+700/+704 = -1` |
| `0x7893F0` | clamp speeds (slot 112) |
| `0x78A060` | line-map / ground collision (slot 122) |
| `0x79D840` | copy template `G_ACCEL` (`+552`) to `+716` |
| `0x788F70`, `0x7C0B50`, `0x641550` | buff-driven speed scale |
| `0x896B20` | user slot 161: passive speeds, `+10432` records |
| `0x8901F0` | user slot 166: Lua frame update |
| `0x45B720(obj,x,y,z)` | set position |
| `0x45B750(obj,rx,ry,rz)` | set rotation (radians) |
| `0x47C5A0(linemap,out,x,y,z,tol,flag)` | project onto line map |
| `0x47C2C0(linemap,index)` | line record lookup |
| `0x47D750` | extended line-map query |
| `0xAE5790(obj,pos,linemap_pos,rot)` | apply transform to render object |
