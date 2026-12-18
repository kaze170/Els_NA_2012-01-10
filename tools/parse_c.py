#!/usr/bin/env python3
"""Extract structured info from the IDA Hex-Rays export x2.exe.c."""
import re, json, sys

SRC = 'data/x2.exe.c'
lines = open(SRC, encoding='utf-8', errors='replace').read().split('\n')

# 1) function declarations section (until first '----- (00' marker)
decls = []
body_start = None
for i, ln in enumerate(lines):
    if ln.startswith('//----- (00'):
        body_start = i
        break
    if ln.startswith(('int ', 'void ', 'char ', 'bool ', 'float ', 'double ', '_DWORD ', 'size_t ', 'BOOL ',
                      'unsigned ', 'std::', 'lua_tinker', 'CDXUT', 'Cx', 'CKTD', 'CX2', 'KJohn', 'boost',
                      'volatile ', 'DWORD ', 'struct ', 'static ', 'HRESULT ', 'ID3DX', 'D3D', 'LPD3D',
                      'PKTD', 'PVOID ', 'uintptr_t ', 'std::exception')):
        if '(' in ln and ln.rstrip().endswith(';'):
            decls.append((i+1, ln.strip()))

print('decl lines:', len(decls), 'body starts at line', body_start+1)

# 2) vftable assignments
vtables = []
for i, ln in enumerate(lines):
    m = re.match(r'(.+?)::`vftable\'\s*=\s*&(.+?);\s*(//.*)?$', ln.strip())
    if m:
        vtables.append((i+1, m.group(1).strip(), m.group(2).strip(), (m.group(3) or '').strip()))
print('vtables:', len(vtables))

# 3) lua_tinker registration calls
regs = []
for i, ln in enumerate(lines):
    if 'sub_439360(' in ln or 'sub_42FC10(' in ln or 'sub_431930(' in ln or 'sub_431A00(' in ln or 'sub_431860(' in ln or 'sub_431BA0(' in ln:
        regs.append((i+1, ln.strip()))
print('lua registrations:', len(regs))

json.dump({'decls': decls, 'vtables': vtables, 'regs': regs}, open('docs/x2_c_index.json','w'), indent=1)
