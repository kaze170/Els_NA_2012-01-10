# Architecture

## 1. Executable

| Item | Value |
|---|---|
| File | `data/x2.exe` (8,913,408 bytes) |
| Type | 32-bit PE, MSVC, Direct3D9 |
| `.text` | VA `0x401000`, file offset `0x400`, size `0x7426E5` |
| `.rdata` | VA `0xB44000`, file offset `0x742C00`, size `0x12218B` |
| `.data` | VA `0xC67000`, file offset `0x864E00`, size `0x16200` |
| Decompile | `data/x2.exe.c` — Hex-Rays 9.5, 1,387,626 lines |

VA→file offset inside `.text`: `off = va - 0x400C00`.

The Hex-Rays output carries `// [PyClassInformer] …` comments that leak the original
C++ class names, base-class lists and member names; they are the primary source for
the class hierarchy below. `grep "PyClassInformer" data/x2.exe.c` is the fastest way
to answer "which class does this function belong to".

Symbol census: 54 `CKTD*` classes, 69 `CX2*` classes, 2,073 `CKTDGObject` symbols,
1,706 `CKTDXDeviceHolder`, 421 `CKTDGXMeshPlayer`, 405 `CKTDGParticleSystem`,
37 `CKTDGLineMap`, 7 `CKTDXCollision`.

## 2. Class hierarchy (game objects)

```
CKTDGObject                              (engine object, boost::enable_shared_from_this)
├── CKTDGLineMap
├── CKTDGXMeshPlayer / CKTDGSkinMesh
├── CKTDGParticleSystem
└── CX2GameUnit : CKTDGObject, enable_shared_from_this<CKTDGObject>, CKTDXDeviceHolder
    ├── CX2GUNPC
    │   └── CX2GUNPCFunc
    └── CX2GUUser
        ├── CX2GUElsword_SwordMan
        ├── CX2GUArme_VioletMage
        ├── CX2GULire_ElvenRanger
        ├── CX2GURaven
        ├── CX2GUEve
        └── CX2GUChung
```

`CKTDXDeviceHolder` is a secondary base stored at object offset **+104**; it owns the
Direct3D device-resource handling (device-lost / reset). Its vtable is a 3-slot
structure that the compiler places **12 bytes before** the primary vtable.

### Object layout (CX2GameUnit)

| Offset | Meaning |
|---|---|
| `+0` | primary vptr (CKTDGObject-derived vtable) |
| `+20`, `+24` | render object back-pointer pair (`sub_4044D0(+20)` or `+24`) |
| `+104` | CKTDXDeviceHolder vptr |
| `+336` | `fTime` (double stored as float) — set every `FrameMove` |
| `+340` | `fElapsedTime` (float, seconds) — set every `FrameMove` |
| `+692/+696` | `SPEED_X` / `SPEED_Y` |
| `+700/+704` | `PASSIVE_SPEED_X` / `PASSIVE_SPEED_Y` (default `-1` = unset) |
| `+708` | `DOWN_ACCEL` |
| `+716` | `G_ACCEL` (runtime copy of template `G_ACCEL`) |
| `+740` | speed multiplier |
| `+12184/+12188/+12192` | rotation (degrees) |
| `+12200/+12204/+12208` | line-map position (x,y,z) |
| `+12216` | "near target position" flag |
| `+12220/+12224/+12228` | computed position |
| `+12224/+12228/+12232` | `ADD_POS_X/Y/Z` |
| `+12252/+12256/+12260` | target position (user input / AI destination) |

See [unit_physics.md](unit_physics.md) for the full field map.

## 3. Vtables

Primary vtables (the address stored at object offset 0):

| Class | Primary vtable | Slots | CKTDXDeviceHolder vtable (+104) |
|---|---|---|---|
| `CKTDGObject` | `0xB6A52C` | 10 | — |
| `CKTDGMatrix` | `0xB6A524` | 1 | — |
| `CX2GameUnit` | `0xB98274` | 110 | `0xB98268` |
| `CX2GUNPC` | `0xB9AA5C` | 132 | `0xB9AA50` |
| `CX2GUUser` | `0xBB573C` | ~177 | `0xBB5730` |
| `CX2GUElsword_SwordMan` | `0xB9CAD4` | ~177 | `0xB9CACC` |

`docs/vtables.json` contains the full slot tables with resolved `sub_*` names and the
`PyClassInformer` class for every entry. `tools/vtbl_dump.py <va> [count]` prints the
same information for an arbitrary vtable.

> Note: the slot count is detected by scanning until the first non-`.text` dword, so a
> handful of trailing slots may actually be adjacent `.rdata` string constants that
> happen to look like code addresses. Slots whose `is_func_start` flag is `false`
> point at compiler thunks (e.g. `0xA9A6A4`) or at string data.

### CKTDGObject virtuals (base layout)

| Slot | Offset | Implementation | Role |
|---|---|---|---|
| 0 | `+0` | `sub_45C130` | scalar deleting destructor |
| 1 | `+4` | `sub_6FDBA0` | **`FrameMove` (no-op in the base)** |
| 2 | `+8` | `sub_45C110` | field reset |
| 3 | `+12` | `sub_466790` | — |
| 4–6 | `+16..+24` | `0x412370` | pure-call stubs |
| 7 | `+28` | `sub_412380` | — |
| 8 | `+32` | `sub_466790` | — |
| 9 | `+36` | `sub_42CE00` | — |

## 4. The per-frame pipeline

### 4.1 `FrameMove(double fTime, float fElapsedTime)` — vtable slot 1

Slot 1 of the primary vtable is the per-frame entry point. The signature is revealed by
the derived overrides, which are `(int this, double a2, float a3)`:

| Class | `FrameMove` address | Evidence |
|---|---|---|
| `CKTDGObject` | `0x6FDBA0` (no-op) | base slot 1 |
| `CX2GameUnit` | **`0x77AE60`** | 357-line body: stores `+336 = fTime`, `+340 = fElapsedTime`, then updates buffs, timers and components |
| `CX2GUNPC` | **`0x7AB7B0`** | calls `CX2GameUnit::sub_77AE60(a1, a3, a4)` at `x2.exe.c:713624` |
| `CX2GUUser` | **`0x8A3E80`** | calls `CX2GameUnit::sub_77AE60(this, a2, a3)` at `x2.exe.c:889326` |
| `CX2GUChung` | `0x8C45C0` | calls `CX2GUUser::sub_8A3E80(this, a2, a3)` at `x2.exe.c:913533` |
| `CX2GUElsword_SwordMan` | inherits `CX2GUUser` | slot 1 of `0xB9CAD4` = `0x8A3E80` |

The generic dispatcher that walks a container of objects and invokes slot 1 is
**`sub_411150`** (`x2.exe.c:16277`):

```c
(*(void (__thiscall **)(int, _DWORD, _DWORD, int))(*(_DWORD *)v8 + 4))(v8, LODWORD(a2), HIDWORD(a2), a3);
```

It iterates a `std::vector` of object pointers at `this+132`; objects whose byte
`+1102` is set are destroyed (`sub_45C390`) instead of updated. Direct callers:
`0x53bd78`, `0x53bd93`, `0x54481d`, `0x544838`, `0x687b8d`, `0x687ba9`.

> This resolves an earlier open question: `grep FrameMove` finds nothing in
> `x2.exe.c` because the name was never in the binary. The slot was identified from
> the `(double, float)` signature shared by every override and from the base-chain
> calls, not from a symbol.

### 4.2 Secondary per-frame virtuals (unit simulation step)

`FrameMove` is only the outer tick. Each family also declares a **parameterless**
per-frame virtual that integrates the unit (reads `+340` for the elapsed time):

| Class | Slot | Address | Notes |
|---|---|---|---|
| `CX2GUNPC` | 126 (`+504`) | `0x797900` | 4,491-line body; applies `+692/+696`, uses `+12200/+12204/+12208` and `+12224/+12228/+12232` |
| `CX2GUUser` | 162 (`+648`) | `0x897700` | 4,200-line body; owns the `+12252/+12256/+12260` target-position block, calls `sub_AE5790` |

`CX2GUUser::FrameMove` calls slot 162 directly:

```c
(*(void (__thiscall **)(int))(*(_DWORD *)this + 648))(this);   // x2.exe.c:277 of sub_8A3E80
```

The six playable characters override slot 162 with their own parameterless update,
each of which calls the `CX2GUUser` implementation:

| Character | Update address | Calls |
|---|---|---|
| `CX2GUElsword_SwordMan` | `0x7C3B70` | `CX2GUUser::sub_897700` (`x2.exe.c:731361`) |
| `CX2GUArme_VioletMage` | `0x7EE0C0` | `x2.exe.c:760547` |
| `CX2GULire_ElvenRanger` | `0x7F9C70` | `x2.exe.c:767607` |
| `CX2GURaven` | `0x830740` | `x2.exe.c:805919` |
| `CX2GUEve` | `0x85C110` | `x2.exe.c:836862` |
| `CX2GUChung` | `0x8D29A0` | `x2.exe.c:923519` |

## 5. Key helper functions

| Address | Role |
|---|---|
| `0x45B720(obj, x, y, z)` | set an object's position (used by both user and NPC frame code) |
| `0x45B750(obj, rx, ry, rz)` | set an object's rotation (radians) |
| `0x45B7C0` | scale/render-param helper |
| `0x4044D0` | resolve the render object back-pointer at `+20`/`+24` |
| `0x47C5A0(linemap, out, x, y, z, tol, flag)` | project a world position onto the line map; writes 3 floats and a byte flag |
| `0x47C2C0(linemap, index)` | line-map lookup by index |
| `0x47D750(linemap, x, y, z, tol, out, flag, …)` | line-map query used by the user target-position code |
| `0xAE5790(obj, tx,ty,tz, px,py,pz, rx,ry,rz)` | apply position + rotation to the `+2808` object |
| `0x77D030` | `CX2GameUnit` slot 84 — parse the template `INIT_PHYSIC` block |
| `0x7A23F0` | `CX2GUNPC` slot 124 — parse the per-state Lua data (`SPEED_X`, `PASSIVE_SPEED_*`, `DAMAGE_DATA`, …) |
| `0x7893F0` | `CX2GUNPC` slot 112 — clamp `+692/+696/+700` against `a2+644` and `800.0` |
| `0x78A060` | `CX2GUNPC` slot 122 — line-map / ground collision resolution (1,517 lines) |
| `0x787570` | reset `+692/+696 = 0`, `+700/+704 = -1` |
| `0x79D840` | `CX2GUNPC` — copy template `G_ACCEL` (`+552`) into `+716` |
| `0x896B20` | `CX2GUUser` slot 161 — apply passive speeds, process the 16-byte records at `+10432` |
| `0x788F70` / `0x7C0B50` / `0x641550` | speed-scale product over 16-byte records; scale `+692/+696` |
| `0x77AE60` | `CX2GameUnit::FrameMove` |

## 6. Rendering / device

`CKTDXDeviceHolder` (object offset `+104`) manages device resources; its vtable slots
are `0x77F4A0` / `0` / `0xC156C0` for `CX2GameUnit`, `0x7AA140` / `0` / `0xC1578C` for
`CX2GUNPC`, `0x8A8F00` / `0` / `0xC16024` for `CX2GUUser`.

`CKTDGXMeshPlayer`, `CKTDGXSkinMesh` (`.X` / `.KSM` / `.KME` containers),
`CKTDGParticleSystem` (`.xet`, `GameMajorParticle*.txt`), `CKTDGLineMap` and
`CKTDGMatrix` build the render side. See [formats.md](formats.md).
