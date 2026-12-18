#!/usr/bin/env python3
import struct, sys, os, re, json, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kom_extract import parse, entries

koms = sorted(glob.glob('data/*.kom'))
allents = []
for p in koms:
    try:
        info = parse(p)
        ents = entries(info['xml'])
    except Exception as e:
        print('ERR', p, e); continue
    if len(ents) != info['count']:
        print(f'WARN {p}: header count {info["count"]} != xml entries {len(ents)}')
    for e in ents:
        e['_kom'] = os.path.basename(p)
        allents.append(e)
json.dump(allents, open('docs/kom_inventory.json','w'), indent=0)
print('total files:', len(allents))
ext = {}
for e in allents:
    name = e['Name']
    ext[name.rsplit('.',1)[-1].lower() if '.' in name else '(none)'] = ext.get(name.rsplit('.',1)[-1].lower() if '.' in name else '(none)',0)+1
for k,v in sorted(ext.items(), key=lambda x:-x[1]):
    print(f'{v:8d}  .{k}')
