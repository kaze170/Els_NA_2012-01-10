#!/usr/bin/env python3
import re, json
lines = open('data/x2.exe.c', encoding='utf-8', errors='replace').read().split('\n')

def extract(a, b, var):
    out=[]
    for i in range(a-1, b):
        ln = lines[i].strip()
        # class add / def helpers: sub_XXXXXX(var, "name" [, (int)fn] [, flags])
        for m in re.finditer(r'(sub_[0-9A-Fa-f]+)\(\s*'+var+r'\s*,\s*L?"((?:[^"\\]|\\.)*)"\s*(?:,\s*\(int\)\s*(sub_[0-9A-Fa-f]+))?', ln):
            out.append({'line':i+1,'helper':m.group(1),'name':m.group(2),'fn':m.group(3),'text':ln})
        # mem_var
        for m in re.finditer(r'lua_tinker::mem_var<(.+?)>::possible_ctor_or_dtor\(\s*'+var+r'\s*,\s*(?:L?"((?:[^"\\]|\\.)*)"|\(char \*\)&(off_[0-9A-Fa-f]+))\s*,\s*([0-9]+)\s*\)', ln):
            out.append({'line':i+1,'helper':'mem_var','name':m.group(2) or m.group(3),'type':m.group(1),'offset':int(m.group(4)),'text':ln})
    return out

api1 = extract(50969, 51774, 'v3')
api2 = extract(455846, 457584, 'v2')
all_ = api1 + api2
print('api1', len(api1), 'api2', len(api2))
json.dump(all_, open('docs/lua_api_full.json','w'), indent=1)

# class list: helpers whose address starts 0x42F..0x431.. (class_add family) or 0x63/0x64 in api2
def helper_addr(h):
    try: return int(h[4:],16)
    except: return 0
classes=[]
for o in all_:
    a=helper_addr(o['helper'])
    if 0x42F000 <= a <= 0x432000 or 0x63D000 <= a <= 0x64B000:
        if o['name'] and o['name'] not in classes:
            classes.append(o['name'])
print('classes', len(classes))
for c in classes: print(' ', c)
