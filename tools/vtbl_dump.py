#!/usr/bin/env python3
import struct, re, sys
data=open('data/x2.exe','rb').read()
SEC=[('text',0x401000,0x400,0x7426e5),('rdata',0xb44000,0x742c00,0x12218b),('data',0xc67000,0x864e00,0x16200)]
def va2off(va):
    for n,b,o,s in SEC:
        if b<=va<b+s: return o+(va-b)
    return None
lines=open('data/x2.exe.c',encoding='utf-8',errors='replace').read().split('\n')
marks=[]
for i,ln in enumerate(lines):
    m=re.match(r'^//----- \(([0-9A-Fa-f]{8})\)',ln)
    if m: marks.append((int(m.group(1),16), i))
info={}
for k,(addr,start) in enumerate(marks):
    e=marks[k+1][1] if k+1<len(marks) else len(lines)
    comment=lines[start+1] if start+1<len(lines) else ''
    name=None
    for j in range(start+1,min(start+6,e)):
        s=lines[j].strip()
        if s and not s.startswith('//'):
            m2=re.search(r'(\w+)\s*\(',s)
            if m2: name=m2.group(1)
            break
    info[addr]=(name,comment)
base=int(sys.argv[1],16)
n=int(sys.argv[2]) if len(sys.argv)>2 else 40
for k in range(n):
    va=base+k*4
    o=va2off(va)
    if o is None: break
    val=struct.unpack_from('<I',data,o)[0]
    nm,cm=info.get(val,(None,''))
    tag='CODE' if 0x401000<=val<0xB436E5 else 'DATA'
    print(f'[{k:3d}] {va:08x} -> {val:08x} {tag} {nm or ""} | {cm[:90]}')
