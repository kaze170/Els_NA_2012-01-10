#!/usr/bin/env python3
import re, json
lines = open('data/x2.exe.c', encoding='utf-8', errors='replace').read().split('\n')
start=50969; end=51774
pat = re.compile(r'(sub_[0-9A-Fa-f]+)\(\s*v3\s*,\s*(L?"(?:[^"\\]|\\.)*")\s*(?:,\s*(.*?))?\)\s*;?\s*$')
out=[]
for i in range(start-1,end):
    ln=lines[i].strip()
    m=pat.search(ln)
    if m:
        out.append({'line':i+1,'helper':m.group(1),'arg':m.group(2),'rest':m.group(3),'text':ln})
print('extracted',len(out))
json.dump(out, open('docs/lua_api.json','w'), indent=1)
from collections import Counter
print(Counter(o['helper'] for o in out).most_common())
