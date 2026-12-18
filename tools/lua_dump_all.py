#!/usr/bin/env python3
import glob, os, json, sys, traceback
sys.path.insert(0, 'tools')
from lua_bytecode import parse

def walk(f, depth=0):
    yield f
    for c in f['functions']:
        yield from walk(c, depth+1)

out = []
errs = []
for p in sorted(glob.glob('decrypted/*/*.lua')):
    data = open(p, 'rb').read()
    try:
        hdr, root = parse(data)
    except Exception as e:
        errs.append((p, str(e)))
        continue
    funcs = list(walk(root))
    strings = []
    numbers = []
    for f in funcs:
        for c in f['constants']:
            if isinstance(c, str):
                strings.append(c)
            elif isinstance(c, float):
                numbers.append(c)
    out.append({
        'file': os.path.relpath(p, 'decrypted'),
        'source': root['source'],
        'nfuncs': len(funcs),
        'ncode': sum(len(f['code']) for f in funcs),
        'strings': strings,
        'numbers': numbers,
        'locals': [(l[0]) for f in funcs for l in f['locals']],
        'upvalues': [u for f in funcs for u in f['upvalues']],
    })
json.dump(out, open('docs/lua_dump.json','w'))
print('files', len(out), 'errors', len(errs))
for e in errs[:10]: print('ERR', e)
# stats
tot_s = sum(len(o['strings']) for o in out)
print('total string constants', tot_s)
