#!/usr/bin/env python3
"""Dump the primary vtables of the game-object class hierarchy to docs/vtables.json.

Primary vtable = the address stored at object offset 0 by the class constructor
(the CKTDGObject-derived vtable). The CKTDXDeviceHolder subobject vtable lives at
object offset 104 and is a 3-slot structure 12 bytes before the primary one.
"""
import sys, os, json, re, struct
sys.path.insert(0, 'tools')

data = open('data/x2.exe', 'rb').read()
SEC = [('text', 0x401000, 0x400, 0x7426e5),
       ('rdata', 0xb44000, 0x742c00, 0x12218b),
       ('data', 0xc67000, 0x864e00, 0x16200)]


def va2off(va):
    for n, b, o, s in SEC:
        if b <= va < b + s:
            return o + (va - b)
    return None


def rd(va):
    o = va2off(va)
    return struct.unpack_from('<I', data, o)[0] if o is not None else None


# function name table from the Hex-Rays comments: addr -> (name, class comment)
src = open('data/x2.exe.c', encoding='utf-8', errors='replace').read().split('\n')
marks = []
for i, ln in enumerate(src):
    m = re.match(r'^//----- \(([0-9A-Fa-f]{8})\)', ln)
    if m:
        marks.append((int(m.group(1), 16), i))
addrs = [m[0] for m in marks]


def enclosing(va):
    import bisect
    k = bisect.bisect_right(addrs, va) - 1
    if k < 0:
        return None, None
    a, i = marks[k]
    comment = src[i + 1] if i + 1 < len(src) else ''
    decl = src[i + 2] if i + 2 < len(src) else ''
    return a, (comment, decl)


def resolve(va):
    if va is None:
        return None
    if not (0x401000 <= va < 0xB436E5):
        return {'addr': hex(va), 'kind': 'data'}
    a, (comment, decl) = enclosing(va)
    name = None
    if decl:
        m = re.search(r'\b(sub_[0-9A-Fa-f]+)\s*\(', decl)
        if m:
            name = m.group(1)
    cls = None
    m = re.search(r'virtual method of ([A-Za-z0-9_]+)', comment)
    if m:
        cls = m.group(1)
    return {'addr': hex(va), 'kind': 'code', 'name': name, 'class': cls}


CLASSES = {
    'CKTDGObject': 0xB6A52C,
    'CKTDGMatrix': 0xB6A524,
    'CX2GameUnit': 0xB98274,
    'CX2GUNPC': 0xB9AA5C,
    'CX2GUUser': 0xBB573C,
    'CX2GUElsword_SwordMan': 0xB9CACC,
    'CX2GUElsword_SwordMan2': 0xB9CAD4,
}

func_starts = set(addrs)


def is_func_start(v):
    return v in func_starts


out = {}
for name, base in CLASSES.items():
    slots = []
    run = 0
    for s in range(0, 220):
        v = rd(base + s * 4)
        if v is None or not (0x401000 <= v < 0xB436E5):
            break
        r = resolve(v)
        r['slot'] = s
        r['offset'] = s * 4
        r['is_func_start'] = is_func_start(v)
        slots.append(r)
    out[name] = {'vftable': hex(base), 'slots': slots}
    print(name, hex(base), len(slots))

json.dump(out, open('docs/vtables.json', 'w'), indent=1)
print('wrote docs/vtables.json')
