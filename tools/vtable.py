#!/usr/bin/env python3
"""Find MSVC vtables for Elsword classes and resolve entries to sub_ names."""
import struct, re, json, sys

data=open('data/x2.exe','rb').read()
# sections
SEC=[('text',0x401000,0x400,0x7426e5),('rdata',0xb44000,0x742c00,0x12218b),('data',0xc67000,0x864e00,0x16200)]
def va2off(va):
    for n,b,o,s in SEC:
        if b<=va<b+s: return o+(va-b)
    return None
def off2va(off):
    for n,b,o,s in SEC:
        if o<=off<o+s: return b+(off-o)
    return None

# function name index from .c
lines=open('data/x2.exe.c',encoding='utf-8',errors='replace').read().split('\n')
marks=[]
for i,ln in enumerate(lines):
    m=re.match(r'^//----- \(([0-9A-Fa-f]{8})\)', ln)
    if m: marks.append((int(m.group(1),16), i))
names={}
for k,(addr,start) in enumerate(marks):
    e=marks[k+1][1] if k+1<len(marks) else len(lines)
    # first non-comment line after marker
    for j in range(start+1, min(start+8,e)):
        s=lines[j].strip()
        if s and not s.startswith('//'):
            m2=re.search(r'(\w+)\s*\(', s)
            if m2: names.setdefault(addr, m2.group(1))
            break

def find_vtable(classname):
    pat=b'.?AV'+classname.encode()+b'@@'
    idx=data.find(pat)
    if idx<0:
        pat=b'.?AU'+classname.encode()+b'@@'; idx=data.find(pat)
    if idx<0: return None
    td_va=off2va(idx)
    # search for pointer to td_va
    needle=struct.pack('<I',td_va)
    out=[]
    for m in re.finditer(re.escape(needle), data):
        v=va2off(m.start())
        if v is None: continue
        vt=v+4
        # sanity: entries should be code addresses in .text
        entries=[]
        p=vt
        for k in range(40):
            o=va2off(p)
            if o is None: break
            val=struct.unpack_from('<I',data,o)[0]
            if not (0x401000<=val<0x401000+0x7426e5): break
            entries.append(val); p+=4
        if len(entries)>=2:
            out.append((td_va, vt, entries))
    return out

if __name__=='__main__':
    for cn in sys.argv[1:]:
        r=find_vtable(cn)
        print('===',cn, 'candidates', len(r) if r else 0)
        if not r: continue
        for td,vt,ents in r[:2]:
            print('  type_descr',hex(td),'vtable',hex(vt),'entries',len(ents))
            for i,e in enumerate(ents):
                print(f'    [{i:2d}] {e:08x} {names.get(e,"?")}')
