#!/usr/bin/env python3
"""Run a decrypted Lua script with stub globals and dump recorded calls."""
import sys, os, json
sys.path.insert(0,'tools')
from lua51 import Table, run_chunk, VM
from run_lua_data import Env

def val(v, depth=0):
    if isinstance(v, Table):
        if depth>3: return '<table>'
        return {str(k): val(x, depth+1) for k,x in v.d.items()}
    if isinstance(v, Recorder):
        return '<recorder:%s>'%v.name
    return v

def dump_recorder(r, indent=0, maxdepth=2):
    out=[]
    for k,v in r.d.items():
        if isinstance(v, Recorder) and v.calls:
            out.append(' '*indent+f'{k} (calls={len(v.calls)})')
            if maxdepth>0:
                for call in v.calls[:2]:
                    args=call[:-1] if len(call)>1 else call
                    out.append(' '*(indent+2)+'args='+repr([val(a,1) for a in args])[:400])
    return out

if __name__=='__main__':
    path=sys.argv[1]
    maxcalls=int(sys.argv[2]) if len(sys.argv)>2 else 3
    env=Env()
    enum='decrypted/data036/Enum.lua'
    if os.path.exists(enum):
        run_chunk(open(enum,'rb').read(), env.g, vm=env.vm)
    try:
        run_chunk(open(path,'rb').read(), env.g, vm=env.vm)
    except Exception:
        import traceback; traceback.print_exc()
    print('globals', len(env.g.d), 'missing', len(env.vm.missing_names))
    print('--- stubs ---')
    for n,s in env.stubs.items():
        print(f'{n}: {len(s.calls)} calls')
    print('--- methods ---')
    for n,s in env.stubs.items():
        for m,mv in s.d.items():
            if isinstance(mv, Recorder) and mv.calls:
                print(f'{n}.{m}: {len(mv.calls)} calls')
                for call in mv.calls[:maxcalls]:
                    print('   ', repr([val(a) for a in call])[:800])
