#!/usr/bin/env python3
"""Run a decrypted Lua data script with a stub environment and record table arguments."""
import sys, os, json
sys.path.insert(0,'tools')
from lua51 import Table, run_chunk, VM

class Recorder(Table):
    """A callable table: method lookups auto-create recorders."""
    def __init__(self, name):
        super().__init__()
        self.name=name
        self.calls=[]
    def get(self,k):
        v=super().get(k)
        if v is None:
            v=Recorder(self.name+'.'+str(k))
            self.set(k,v)
        return v
    def __call__(self, args):
        self.calls.append(args)
        return []

class VecRecorder(Recorder):
    """D3DXVECTORx / D3DXCOLOR constructor.

    lua_tinker returns a userdata vector; the stub used to return an empty list,
    which the interpreter turned into nil and which made vector arguments
    (e.g. AddStartPos's position) disappear from the dumps.  Return a Table with
    x/y/z/w components instead so the value survives into the JSON.
    """
    FIELDS = ('x', 'y', 'z', 'w')

    def __call__(self, args):
        self.calls.append(args)
        nums = [a for a in args if isinstance(a, float) and not isinstance(a, bool)]
        t = Table()
        for i, k in enumerate(self.FIELDS):
            if i < len(nums):
                t.set(k, nums[i])
        return t


VECTOR_GLOBALS = ('D3DXVECTOR2', 'D3DXVECTOR3', 'D3DXVECTOR4', 'D3DXCOLOR', 'D3DXQUATERNION')


class Env:
    def __init__(self):
        self.g=Table()
        self.vm=VM(self.g)
        self.vm.on_missing=self._missing
        self.stubs={}
    def _missing(self,name):
        if name not in self.stubs:
            self.stubs[name] = VecRecorder(name) if name in VECTOR_GLOBALS else Recorder(name)
        return self.stubs[name]
    def run(self, path):
        return run_chunk(open(path,'rb').read(), self.g)
    def recorder(self,name):
        if name not in self.stubs: self.stubs[name]=Recorder(name)
        return self.stubs[name]

if __name__=='__main__':
    path=sys.argv[1]
    env=Env()
    enum='decrypted/data036/Enum.lua'
    if os.path.exists(enum):
        env.run(enum)
        print('enum loaded, globals',len(env.g.d))
    try:
        env.run(path)
    except Exception:
        import traceback; traceback.print_exc()
    print('globals after', len(env.g.d))
    print('missing', sorted(env.vm.missing_names))
    for n,s in env.stubs.items():
        print('stub',n,'calls',len(s.calls))
        for m,mv in s.d.items():
            if isinstance(mv,Recorder):
                print('   .',m,'calls',len(mv.calls))
