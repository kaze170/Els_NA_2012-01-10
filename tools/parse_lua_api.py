#!/usr/bin/env python3
import re, json
lines = open('data/x2.exe.c', encoding='utf-8', errors='replace').read().split('\n')
pat = re.compile(r'(sub_[0-9A-Fa-f]+)\(\s*(v\d+|[a-zA-Z_]\w*)\s*,\s*(L?"(?:[^"\\]|\\.)*")')
out=[]
for i,ln in enumerate(lines):
    for m in pat.finditer(ln):
        out.append({'line':i+1,'fn':m.group(1),'var':m.group(2),'arg':m.group(3),'text':ln.strip()})
print('matches', len(out))
json.dump(out, open('docs/lua_api_raw.json','w'), indent=1)
# summarize helper usage
from collections import Counter
c=Counter(o['fn'] for o in out)
for k,v in c.most_common(60): print(v,k)
