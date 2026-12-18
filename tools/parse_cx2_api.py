#!/usr/bin/env python3
import re, json
lines=open('data/x2.exe.c',encoding='utf-8',errors='replace').read().split('\n')
start=455846; end=457584
cls_add = re.compile(r'sub_([0-9A-Fa-f]+)\(\s*v2\s*,\s*L?"((?:[^"\\]|\\.)*)"\s*\)\s*;')
method = re.compile(r'sub_([0-9A-Fa-f]+)\(\s*v2\s*,\s*L?"((?:[^"\\]|\\.)*)"\s*,\s*\(int\)\s*(sub_[0-9A-Fa-f]+)')
getter = re.compile(r'sub_A9B780\(\s*v2\s*,\s*L?"((?:[^"\\]|\\.)*)"\s*\)')
memvar = re.compile(r'lua_tinker::mem_var<(.+?)>::possible_ctor_or_dtor\(\s*v2\s*,\s*(?:L?"((?:[^"\\]|\\.)*)"|\(char \*\)&(off_[0-9A-Fa-f]+))\s*,\s*([0-9]+)\s*\)')
classes=[]; methods=[]; cur=None
for i in range(start-1,end):
    ln=lines[i].strip()
    m=cls_add.search(ln)
    if m and int(m.group(1),16)>=0x630000:
        cur=m.group(2); classes.append(cur); continue
    m=method.search(ln)
    if m:
        methods.append({'class':cur,'name':m.group(2),'addr':m.group(3),'line':i+1,'text':ln}); continue
    m=getter.search(ln)
    if m:
        methods.append({'class':cur,'name':m.group(1),'addr':None,'getter':True,'line':i+1,'text':ln}); continue
    m=memvar.search(ln)
    if m:
        methods.append({'class':cur,'name':m.group(2) or m.group(3),'type':m.group(1),'offset':int(m.group(4)),'mem':True,'line':i+1,'text':ln})
print('classes',len(classes),'methods',len(methods))
json.dump({'classes':classes,'methods':methods}, open('docs/cx2_api.json','w'), indent=1)
# print physics-related
for m in methods:
    n=(m.get('name') or '')
    if re.search(r'Speed|Accel|Gravity|Velocity|Knock|Damage|Hit|Land|Pos|Dir|Rotate|Collision|Physic|State|Target|Lock|Super|Invincible|Frame|Move|Jump|Dash|Fall|Fly|Down|Up|Guard|Stun|Condition|HP|MP|Stat|Gage|Shield|Reflect|Extra', n, re.I):
        print(f"{m['class']:28s} {n:42s} {m.get('addr') or ('getter' if m.get('getter') else '')}")
