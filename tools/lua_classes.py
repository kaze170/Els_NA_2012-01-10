#!/usr/bin/env python3
import re, json
lines = open('data/x2.exe.c', encoding='utf-8', errors='replace').read().split('\n')
start=50969; end=51774
add_pat = re.compile(r'(sub_4[23][0-9A-Fa-f]{4})\(\s*v3\s*,\s*L?"((?:[^"\\]|\\.)*)"')
def_pat = re.compile(r'(sub_43[89A-Fa-f][0-9A-Fa-f]{3})\(\s*v3\s*,\s*L?"((?:[^"\\]|\\.)*)"\s*,\s*\(int\)(sub_[0-9A-Fa-f]+)')
mem_pat = re.compile(r'lua_tinker::mem_var<(.+?)>::possible_ctor_or_dtor\(\s*v3\s*,\s*(?:L?"((?:[^"\\]|\\.)*)"|\(char \*\)&(off_[0-9A-Fa-f]+))\s*,\s*([0-9]+)\s*\)')
adds=[]; defs=[]; mems=[]
for i in range(start-1,end):
    ln=lines[i].strip()
    for m in add_pat.finditer(ln):
        adds.append({'line':i+1,'helper':m.group(1),'name':m.group(2)})
    for m in def_pat.finditer(ln):
        defs.append({'line':i+1,'helper':m.group(1),'name':m.group(2),'fn':m.group(3)})
    for m in mem_pat.finditer(ln):
        mems.append({'line':i+1,'type':m.group(1),'name':m.group(2) or m.group(3),'offset':int(m.group(4))})
print('class_add:',len(adds),'class_def:',len(defs),'mem:',len(mems))
print('=== classes ===')
for a in adds: print(a['name'])
json.dump({'classes':adds,'defs':defs,'mems':mems}, open('docs/lua_classes.json','w'), indent=1)
