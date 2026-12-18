#!/usr/bin/env python3
import struct, re, sys
data=open('data/x2.exe','rb').read()
SEC=[('text',0x401000,0x400,0x7426e5),('rdata',0xb44000,0x742c00,0x12218b),('data',0xc67000,0x864e00,0x16200)]
def va2off(va):
    for n,b,o,s in SEC:
        if b<=va<b+s: return o+(va-b)
    return None
def off2va(off):
    for n,b,o,s in SEC:
        if o<=off<o+s: return b+(off-o)
    return None
lines=open('data/x2.exe.c',encoding='utf-8',errors='replace').read().split('\n')
marks=[]
for i,ln in enumerate(lines):
    m=re.match(r'^//----- \(([0-9A-Fa-f]{8})\)', ln)
    if m: marks.append((int(m.group(1),16), i))
names={}
for k,(addr,start) in enumerate(marks):
    e=marks[k+1][1] if k+1<len(marks) else len(lines)
    for j in range(start+1, min(start+8,e)):
        s=lines[j].strip()
        if s and not s.startswith('//'):
            m2=re.search(r'(\w+)\s*\(', s)
            if m2: names.setdefault(addr, m2.group(1))
            break
def dump(vt):
    o=va2off(vt)
    print('vtable',hex(vt),'entries:')
    p=vt
    i=0
    while True:
        o=va2off(p)
        if o is None: break
        val=struct.unpack_from('<I',data,o)[0]
        if not (0x401000<=val<0x401000+0x7426e5): break
        print(f'  [{i:2d}] {val:08x} {names.get(val,"?")}')
        p+=4; i+=1
        if i>60: break
if __name__=='__main__':
    for a in sys.argv[1:]:
        dump(int(a,16))
