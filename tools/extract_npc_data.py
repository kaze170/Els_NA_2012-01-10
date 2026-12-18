#!/usr/bin/env python3
"""Bulk-extract NPC/unit Lua data tables (INIT_SYSTEM, INIT_PHYSIC, ...) into JSON."""
import sys, os, json, traceback
sys.path.insert(0,'tools')
from lua51 import run_chunk, Table
from run_lua_data import Recorder
from run_lua_data import Env

def to_val(v, depth=0):
    if isinstance(v, Table):
        if depth>4: return '...'
        return {str(k): to_val(x, depth+1) for k,x in v.d.items()}
    if isinstance(v, Recorder): return '<rec>'
    if isinstance(v, bool): return v
    if isinstance(v, float):
        return int(v) if v.is_integer() else v
    return v

def main():
    out_path=sys.argv[1] if len(sys.argv)>1 else 'docs/npc_data.json'
    files=sys.argv[2:]
    if not files:
        files=[o['file'] for o in json.load(open('docs/lua_dump.json'))
               if 'WALK_SPEED' in set(o['strings']) and 'G_ACCEL' in set(o['strings'])]
    env=Env()
    enum='decrypted/data036/Enum.lua'
    if os.path.exists(enum):
        run_chunk(open(enum,'rb').read(), env.g, vm=env.vm)
    base=set(env.g.d.keys())
    results=[]; errors=[]
    for f in files:
        path=os.path.join('decrypted', f)
        if not os.path.exists(path):
            errors.append((f,'missing')); continue
        before=dict(env.g.d)
        try:
            run_chunk(open(path,'rb').read(), env.g, vm=env.vm)
        except Exception as e:
            errors.append((f,repr(e))); continue
        new={k:to_val(v) for k,v in env.g.d.items() if k not in before or before[k] is not v}
        # keep only table-valued globals (data) plus notable scalars
        data={k:v for k,v in new.items() if isinstance(v,dict) and k not in ('STR_ID_614',)}
        results.append({'file':f,'globals':data})
    json.dump({'count':len(results),'errors':errors,'files':results}, open(out_path,'w'), indent=1)
    print('extracted',len(results),'errors',len(errors),'->',out_path)
    for f,e in errors[:20]: print('  ERR',f,e)

if __name__=='__main__': main()
