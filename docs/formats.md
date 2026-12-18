# File formats

## 1. KOM — KOG MassFile (asset packages)

129 packages `data/data001.kom … data129.kom`, 54,289 files, 2,991 MiB decompressed.
Reader: `tools/kom_extract.py` (`parse`, `entries`, `extract`); full index in
`docs/kom_inventory.json`.

### Header (verified against `data001.kom`)

| Offset | Type | Meaning |
|---|---|---|
| `0x00` | 32 bytes | magic `KOG GC TEAM MASSFILE V.0.3.` (NUL-padded) |
| `0x20` | 16 bytes | reserved, observed zero |
| `0x34` | u32 | file count (`data001.kom` → 7) |
| `0x38` | u32 | version, observed `1` |
| `0x3C` | u32 | header checksum A — **not yet identified** (not Adler32/CRC32 of the XML or of the body) |
| `0x40` | u32 | header checksum B = **Adler32 of the XML block** (verified) |
| `0x44` | u32 | XML block length (u32, not including itself) |
| `0x48` | XML | UTF-8 file table, length `0x44` |
| `0x48+xml_len` | … | concatenated **zlib** streams, one per `<File>`, in XML order |

### XML file table

```xml
<?xml version="1.0"?><Files>
  <File Name="DLG_Guide_Skill_Popup.lua" Size="4874" CompressedSize="3188"
        Checksum="26e36a6c" FileTime="73e8b199" Algorithm="0" />
  ...
</Files>
```

* `Size` — decompressed size; `CompressedSize` — bytes consumed from the body.
* `Checksum` — **Adler32 of the compressed bytes** (verified: `adler32(body[0:3188]) == 0x26e36a6c`).
* `FileTime` — DOS-style timestamp.
* `Algorithm` — `0` for every entry observed (zlib).

Extraction is a straight scan: `zlib.decompressobj()` per entry, `CompressedSize`
bytes each. Result: `extracted/dataNNN/<Name>`.

## 2. Lua — XOR-encrypted Lua 5.1 byte-code

`.lua` entries inside KOMs are **not** plaintext: they are Lua 5.1 byte-code with a
12-byte repeating XOR key.

* Key (hex): `02 aa f8 c6 dc ab 47 26 ef bb 00 98`
* Plaintext starts with `\x1bLuaQ` (Lua 5.1, version byte `Q` = 0x51).
* Decrypted corpus: `decrypted/<dataNNN>/<Name>` — 3,025 files (2,999 `.lua` + 26 `.txt`).
* Tool: `tools/lua_decrypt.py` (`decrypt(data)` helper).
* `.xet` / `.tet` entries are **not** encrypted — they are plain UTF-8 text with a
  UTF-8 BOM and a Korean header comment (see §3).

### Load chain inside `x2.exe`

```
sub_467CF0 → sub_478BB0 → sub_466870 → sub_A9CC80
```

`sub_466870` validates the `0x1b` signature and strips a UTF-8 BOM; the XOR step must
happen before it. `sub_A9F0B0` is the gate that decides whether a file is encrypted.
`sub_478BB0` copies the path; `sub_4788D0` is the path normaliser. Lua itself is
statically linked — the standard `lua_load`/`luaL_load*` symbols are absent, which is
why the chain had to be recovered from `KLuaManager`/`KLuabinder`.

### Lua 5.1 byte-code layout (as implemented in `tools/lua51.py`)

```
header:  "\x1bLua"  version=0x51  format=0  endianness=1  sizes(5 bytes)
function: source name, linedefined, lastlinedefined,
          nups(u8) numparams(u8) is_vararg(u8) maxstacksize(u8),
          code (u32 count + 4 bytes each),
          constants (count + [type u8; 0 nil,1 bool,3 double LE,4 string]),
          nested functions, line info, locals, upvalues
instruction: op = i & 0x3f, A = (i>>6)&0xff, C = (i>>14)&0x1ff,
             B = (i>>23)&0x1ff, Bx = (i>>14)&0x3ffff, sBx = Bx-131071
RK operand: (k & 0x100) ? constant[k & 0xff] : register[k]
SETLIST base = (C-1)*50
```

The interpreter (`tools/lua51.py`) supports tables, arithmetic, globals/upvalues/
closures, calls into Python natives, `FORLOOP`/`SETLIST`/`CLOSURE`; metatables and
coroutines are not implemented. `on_missing` stubs unknown globals and `cur_call`
exposes the call stack for debugging.

## 3. XET / TET — texture configuration scripts

Both are **plain UTF-8 Lua-text** files (BOM + Korean comment header) that call into
texture managers. They are stored unencrypted inside the KOMs.

### `.xet` — texture swap table (`g_pXET`)

```lua
g_pXET:AddChangeTexture( "FireBall01_GM.tga", "FireBall01_Monster_Blue.tga" )
```

Maps a source texture name to a replacement; 2,281 files.

### `.tet` — texture atlas rectangles (`m_pTEX`)

```lua
m_pTEX:AddRect( "EVENT1", D3DXVECTOR2( 3, 3 ),   D3DXVECTOR2( 470, 3 ),
                           D3DXVECTOR2( 3, 365 ), D3DXVECTOR2( 470, 365 ) )
```

Four corner positions defining a sub-rectangle of a texture atlas; 570 files.

`D3DXVECTOR2` / `D3DXVECTOR3` / `D3DXCOLOR` are Lua-side constructors exposed by
lua_tinker; in data scripts they appear as recorder calls in the JSON dumps.

## 4. Mesh containers

| Extension | Count | Format |
|---|---|---|
| `.x` | 6,192 | DirectX `.X` (see below) or KOG `KSM`/`KME` |
| `.y` | 10,387 | Same `.X` family; 100 % `xof 0303bzip0032` or `KME ` |

### 4.1 DirectX `.X` variants

| Magic | Meaning |
|---|---|
| `xof 0303txt 0032` | plain-text DirectX X, float size 32 — directly parseable (101 files) |
| `xof 0303bin 0032` | binary DirectX X (4 files) |
| `xof 0303bzip0032` | **KOG custom compression** (15,508 files) |

The bundled `data/d3dx9_43.dll` is a KOG build that recognises `txt`, `bin`, `tzip`
and `bzip` (disassembly around file offset `0x142060` compares the fourth header dword
against `0303t`, `0302`, `txt `, `bin `, `tzip`, `bzip`). The `bzip` payload is **not**
standard bzip2 — no `BZh` signature and no bzip2 block magic (`0x314159265359`) is
present — so it is a KOG variant that must be decompressed by that DLL. This is the
main remaining unknown in the mesh pipeline.

### 4.2 `KSM ` — KOG skinned mesh (713 files)

```
0x00  char[4]  "KSM "
0x04  u32      0x00000200   (version 2.0)
0x08  u32      size/offset field (e.g. 0x14e6e)
0x0C  float    bounding value (negative)
0x10  float    bounding value
0x14  float    bounding value
0x18  float    bounding value
0x1C  float    0.125
0x20  u32      count field
```

Contains bone/skin-weight and animation data (`Motion_*` files). No plain-text bone
names are present; the payload is packed binary.

### 4.3 `KME ` — KOG static mesh (253 files)

```
0x00  char[4]  "KME "
0x04  u32      0x00000200   (version 2.0)
0x08  u32      0x152         (offset/size field)
0x0C  u32      0
0x10  u32      2
0x14  u32      0x3c (60)
0x18  u32      0x30 (48)
0x1C  u32      0x10b (267)
0x20  u32      0x1c (28)
0x24  u32      0x7cb (2007)
0x28  u32      0x873 (2163)
0x2C  float    65.63
0x30  float    2333.4
0x34  float    2909.2
0x38  float    409.2
0x3C  float    1.0 ...
```

The exact field layout of `KSM`/`KME` is **not yet decoded**; the values above are the
observed header words of `extracted/data002/Elder_Village_Bank_alpa.Y`.

## 5. Textures and other assets

| Extension | Count | Notes |
|---|---|---|
| `.dds` | 17,003 | DirectDraw surface, DXT-compressed UI/world textures |
| `.tga` | 11,523 | uncompressed/RLE Targa (effects, UI) |
| `.bmp` | 10 | |
| `.wav` | 3,155 | sound effects |
| `.ogg` | 133 | BGM (`data/music/*.ogg`, ~90 tracks) |
| `.fx` | 3 | HLSL effect sources: `data/x2.fx`, `data/ui/dxutshared.fx` |
| `.ess` | — | UTF-16LE text with `FF FE` BOM (`data/general.ess`, 1.6 MB) |
| `.ttf` | 3 | `2002lkog.ttf`, `blambotprol.ttf`, `h2hdrm.ttf` |

## 6. String / enum data

`Enum.lua` defines 250 globals (`D3DBLEND_*`, `D3DTEXTUREOP_*`, `RENDER_TYPE`,
`TEX_AXIS`, `ITEM_TYPE`, `ITEM_GRADE`, `UNIT_TYPE`, `UNIT_CLASS`, `DAMAGE_TYPE`,
`ATTACK_TYPE`, `HIT_TYPE`, `COLLISION_TYPE`, `X2_LAYER`, `FONT_STYLE`, …).
`EnumString.lua` registers 421 world enum strings and 896 NPC enum strings through
`g_pEnumManager`. Dumps: `docs/enum.json`, `docs/enum_string.json`.
