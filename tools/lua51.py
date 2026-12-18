#!/usr/bin/env python3
"""A small Lua 5.1 bytecode interpreter + disassembler, sufficient for running
Elsword data-definition scripts and dumping their tables.

Only the subset of the language used by the game scripts is supported:
 - constants nil/bool/number/string
 - tables (NEWTABLE/SETTABLE/GETTABLE/SETLIST)
 - arithmetic/comparison/concat/length/not
 - globals, upvalues, closures
 - calls to Lua functions and to native (python) functions
No metatables, no varargs beyond simple cases, no coroutines.
"""
import struct, sys, os

# ---------------- bytecode parsing ----------------
TNIL, TBOOLEAN, TNUMBER, TSTRING = 0, 1, 3, 4

class LuaProto:
    __slots__ = ('source','linedefined','lastlinedefined','nups','numparams','is_vararg',
                 'maxstacksize','code','constants','protos','lines','locals','upvalues','sizeupvalues')

class Reader:
    def __init__(self, data): self.d=data; self.p=0
    def u8(self): v=self.d[self.p]; self.p+=1; return v
    def u32(self): v=struct.unpack_from('<I',self.d,self.p)[0]; self.p+=4; return v
    def i32(self): v=struct.unpack_from('<i',self.d,self.p)[0]; self.p+=4; return v
    def f64(self): v=struct.unpack_from('<d',self.d,self.p)[0]; self.p+=8; return v
    def string(self):
        n=self.u32()
        if n==0: return None
        b=self.d[self.p:self.p+n-1]; self.p+=n
        return b.decode('utf-8','replace')
    def bytes(self,n): b=self.d[self.p:self.p+n]; self.p+=n; return b

def parse_proto(r):
    p=LuaProto()
    p.source=r.string(); p.linedefined=r.i32(); p.lastlinedefined=r.i32()
    p.nups=r.u8(); p.numparams=r.u8(); p.is_vararg=r.u8(); p.maxstacksize=r.u8()
    n=r.u32(); p.code=[r.u32() for _ in range(n)]
    n=r.u32(); consts=[]
    for _ in range(n):
        t=r.u8()
        if t==TNIL: consts.append(None)
        elif t==TBOOLEAN: consts.append(bool(r.u8()))
        elif t==TNUMBER: consts.append(r.f64())
        elif t==TSTRING: consts.append(r.string())
        else: raise ValueError('bad const type %d'%t)
    p.constants=consts
    n=r.u32(); p.protos=[parse_proto(r) for _ in range(n)]
    n=r.u32(); p.lines=[r.u32() for _ in range(n)]
    n=r.u32(); p.locals=[(r.string(),r.i32(),r.i32()) for _ in range(n)]
    n=r.u32(); p.upvalues=[r.string() for _ in range(n)]
    return p

def parse_chunk(data):
    r=Reader(data)
    hdr=r.bytes(12)
    if hdr[:4]!=b'\x1bLua': raise ValueError('not lua bytecode')
    return parse_proto(r)

# ---------------- disassembler ----------------
OPNAMES = ['MOVE','LOADK','LOADBOOL','LOADNIL','GETUPVAL','GETGLOBAL','GETTABLE','SETGLOBAL',
 'SETUPVAL','SETTABLE','NEWTABLE','SELF','ADD','SUB','MUL','DIV','MOD','POW','UNM','NOT','LEN',
 'CONCAT','JMP','EQ','LT','LE','TEST','TESTSET','CALL','TAILCALL','RETURN','FORLOOP','FORPREP',
 'TFORLOOP','SETLIST','CLOSE','CLOSURE','VARARG']

def dec(i):
    op=i & 0x3f
    a=(i>>6)&0xff
    c=(i>>14)&0x1ff
    b=(i>>23)&0x1ff
    bx=(i>>14)&0x3ffff
    sbx=bx-131071
    return op,a,b,c,bx,sbx

def rk(c, constants):
    # returns ('K', value) or ('R', reg)
    if c & 0x100:
        return ('K', constants[c & 0xff])
    return ('R', c)

def disasm(proto, indent=0):
    out=[]
    for pc,i in enumerate(proto.code):
        op,a,b,c,bx,sbx=dec(i)
        nm=OPNAMES[op] if op<len(OPNAMES) else 'OP%d'%op
        line=f'{pc:4d}: {nm:10s} A={a}'
        if nm in ('MOVE','LOADK','LOADBOOL','LOADNIL','GETUPVAL','SETUPVAL','UNM','NOT','LEN','CLOSURE','VARARG'):
            line+=f' B={b}'
        if nm=='LOADK': line+=f' Bx={bx} K={proto.constants[bx]!r}'
        if nm=='GETGLOBAL' or nm=='SETGLOBAL': line+=f' Bx={bx} K={proto.constants[bx]!r}'
        if nm in ('GETTABLE','SETTABLE','SELF','ADD','SUB','MUL','DIV','MOD','POW','CONCAT','EQ','LT','LE'):
            line+=f' B={b} C={c}'
        if nm=='JMP' or nm=='FORLOOP' or nm=='FORPREP': line+=f' sBx={sbx}'
        if nm in ('CALL','TAILCALL','RETURN','TFORLOOP','SETLIST','TEST','TESTSET'):
            line+=f' B={b} C={c}'
        if nm=='CLOSURE': line+=f' Bx={bx}'
        out.append(' '*indent+line)
    return '\n'.join(out)

# ---------------- runtime ----------------
class Table:
    __slots__=('d',)
    def __init__(self): self.d={}
    def get(self,k):
        if isinstance(k,float) and k.is_integer(): k=int(k)
        return self.d.get(_key(k))
    def set(self,k,v):
        if isinstance(k,float) and k.is_integer(): k=int(k)
        if v is None: self.d.pop(_key(k),None)
        else: self.d[_key(k)]=v
    def __repr__(self):
        return 'Table('+repr(self.d)+')'

def _key(k):
    if k is None: return '__nil__'
    if isinstance(k,bool): return k
    return k

class Closure:
    __slots__=('proto','upvals','name')
    def __init__(self,proto,upvals=None,name=None):
        self.proto=proto; self.upvals=upvals or []; self.name=name

class Upval:
    __slots__=('v',)
    def __init__(self,v): self.v=v

class LuaError(Exception): pass

class VM:
    def __init__(self, globals=None):
        self.globals = globals if globals is not None else Table()
        self.depth=0
        self.on_missing=None
        self.missing_names=set()
    def call(self, fn, args):
        if callable(fn) and not isinstance(fn, Closure):
            r=fn(args)
            if r is None: return []
            if isinstance(r,(list,tuple)): return list(r)
            return [r]
        if isinstance(fn, Closure):
            return self.call_closure(fn, args)
        raise LuaError('attempt to call a %r at %r'%(fn, getattr(self,'cur_call',None)))
    def call_closure(self, cl, args):
        p=cl.proto
        self.depth+=1
        if self.depth>200: raise LuaError('stack overflow')
        try:
            reg=list(args[:p.maxstacksize])
            # named params
            regs=[None]*p.maxstacksize
            for i,a in enumerate(args[:p.numparams]):
                regs[i]=a
            return self.exec(cl, regs)
        finally:
            self.depth-=1
    def exec(self, cl, regs):
        consts=cl.proto.constants
        def _rk(x, c, r):
            if x & 0x100: return c[x & 0xff]
            return r[x]
        p=cl.proto
        code=p.code; consts=p.constants; upvals=cl.upvals
        pc=0
        while pc < len(code):
            i=code[pc]; pc+=1
            op,a,b,c,bx,sbx=dec(i)
            if op==0: regs[a]=regs[b]
            elif op==1: regs[a]=consts[bx]
            elif op==2:
                regs[a]=bool(b)
                if c: pc+=1
            elif op==3:
                for k in range(a,b+1): regs[k]=None
            elif op==4: regs[a]=upvals[b].v
            elif op==5:
                nm=consts[bx]
                regs[a]=self.globals.get(nm)
                if regs[a] is None and nm not in self.globals.d:
                    self.missing_names.add(nm)
                    if self.on_missing is not None: regs[a]=self.on_missing(nm)
            elif op==6:
                t=regs[b]
                kk=_rk(c,consts,regs)
                regs[a]=t.get(kk) if isinstance(t,Table) else None
            elif op==7: self.globals.set(consts[bx], regs[a])
            elif op==8: upvals[b].v=regs[a]
            elif op==9:
                t=regs[a]
                kk=_rk(b,consts,regs); vv=_rk(c,consts,regs)
                if isinstance(t,Table): t.set(kk,vv)
            elif op==10:
                t=Table()
                # TODO: preset size hints
                regs[a]=t
            elif op==11:
                t=regs[b]
                regs[a+1]=t
                kk=_rk(c,consts,regs)
                regs[a]=t.get(kk) if isinstance(t,Table) else None
            elif op in (12,13,14,15,16,17):
                rb=rk(b,consts); rc=rk(c,consts)
                vb=rb[1] if rb[0]=='K' else regs[rb[1]]
                vc=rc[1] if rc[0]=='K' else regs[rc[1]]
                if op==12: regs[a]=self.num(vb)+self.num(vc)
                elif op==13: regs[a]=self.num(vb)-self.num(vc)
                elif op==14: regs[a]=self.num(vb)*self.num(vc)
                elif op==15: regs[a]=self.num(vb)/self.num(vc)
                elif op==16: regs[a]=self.num(vb)%self.num(vc)
                elif op==17: regs[a]=self.num(vb)**self.num(vc)
            elif op==18: regs[a]=-self.num(regs[b])
            elif op==19: regs[a]= not self.truth(regs[b])
            elif op==20:
                v=regs[b]
                regs[a]=float(len(v)) if isinstance(v,(str,Table)) else 0.0
            elif op==21:
                parts=[]
                for k in range(b,c+1): parts.append(self.tostr(regs[k]))
                regs[a]=''.join(parts)
            elif op==22: pc+=sbx
            elif op in (23,24,25):
                rb=rk(b,consts); rc=rk(c,consts)
                vb=rb[1] if rb[0]=='K' else regs[rb[1]]
                vc=rc[1] if rc[0]=='K' else regs[rc[1]]
                if op==23: res = (vb==vc)
                elif op==24: res = self.lt(vb,vc)
                else: res = self.le(vb,vc)
                if bool(res) != bool(a): pc+=1
            elif op==26:
                if not self.truth(regs[a]) != bool(c): pc+=1
            elif op==27:
                v=regs[a]
                if self.truth(v)==bool(c): regs[b]=v
                else: pc+=1
            elif op==28:
                fn=regs[a]
                self.cur_call=(pc-1, a, fn)
                nargs = b-1 if b>0 else 0
                fargs=[regs[a+1+k] for k in range(nargs)]
                res=self.call(fn,fargs)
                nres = c-1 if c>0 else len(res)
                for k in range(nres): regs[a+k]=res[k] if k<len(res) else None
            elif op==29:
                fn=regs[a]
                nargs=b-1 if b>0 else 0
                fargs=[regs[a+1+k] for k in range(nargs)]
                return self.call(fn,fargs)
            elif op==30:
                n=b-1 if b>0 else 0
                return [regs[a+k] for k in range(n)]
            elif op==31: # FORLOOP
                idx=regs[a]; step=regs[a+2]
                nv=self.num(idx)+self.num(step)
                regs[a]=nv
                if (self.num(step)>0 and nv<=self.num(regs[a+1])) or (self.num(step)<0 and nv>=self.num(regs[a+1])):
                    pc+=sbx; regs[a+3]=nv
            elif op==32:
                regs[a]=self.num(regs[a])-self.num(regs[a+1]); pc+=sbx
            elif op==33:
                # TFORLOOP
                f=regs[a]
                st=regs[a+1]; ctl=regs[a+2]
                res=self.call(f,[st,ctl])
                r=list(res)
                if r and r[0] is not None:
                    regs[a+3]=r[0]
                    for k in range(c): regs[a+4+k]=r[k] if k<len(r) else None
                else:
                    pc+=1
            elif op==34:
                t=regs[a]
                if not isinstance(t,Table): t=Table(); regs[a]=t
                n=b if b>0 else 0
                start=(c-1)*50
                for k in range(n):
                    t.set(start+k+1, regs[a+1+k])
            elif op==35:
                pass
            elif op==36:
                np=p.protos[bx]
                ups=[]
                for k in range(np.nups):
                    # upvalue from parent: if next instruction is GETUPVAL/GETGLOBAL/MOVE
                    ni=code[pc]
                    nop,na,nb,nc,nbx,nsbx=dec(ni)
                    if nop==4: # GETUPVAL
                        ups.append(upvals[nb]); pc+=1
                    elif nop==0: # MOVE (local)
                        ups.append(Upval(regs[nb])); pc+=1
                    else:
                        ups.append(Upval(None))
                regs[a]=Closure(np,ups)
            elif op==37:
                n=b-1 if b>0 else 0
                # varargs not fully supported
                regs[a]=None
            else:
                raise LuaError('unhandled opcode %d'%op)
        return []
    @staticmethod
    def num(v):
        if isinstance(v,bool): return 1.0 if v else 0.0
        if isinstance(v,(int,float)): return float(v)
        if isinstance(v,str):
            try: return float(v)
            except: raise LuaError('attempt to perform arithmetic on a string value')
        raise LuaError('attempt to perform arithmetic on a %r'%v)
    @staticmethod
    def truth(v):
        return not (v is None or v is False)
    @staticmethod
    def tostr(v):
        if isinstance(v,str): return v
        if isinstance(v,bool): return 'true' if v else 'false'
        if isinstance(v,float):
            if v.is_integer(): return str(int(v))
            return repr(v)
        if v is None: return 'nil'
        return str(v)
    @staticmethod
    def lt(a,b):
        if isinstance(a,(int,float)) and isinstance(b,(int,float)): return a<b
        raise LuaError('attempt to compare')
    @staticmethod
    def le(a,b):
        if isinstance(a,(int,float)) and isinstance(b,(int,float)): return a<=b
        raise LuaError('attempt to compare')

def run_chunk(data, globals=None, max_steps=50_000_000, vm=None):
    proto=parse_chunk(data)
    if vm is None: vm=VM(globals)
    steps=[0]
    # wrap exec with step counting via monkey patch is complex; rely on depth
    cl=Closure(proto,[],'<main>')
    return vm, vm.call(cl, [])

if __name__=='__main__':
    if sys.argv[1]=='dis':
        data=open(sys.argv[2],'rb').read()
        p=parse_chunk(data)
        print(disasm(p))
    elif sys.argv[1]=='run':
        data=open(sys.argv[2],'rb').read()
        vm,res=run_chunk(data)
        print('result',res)
        for k,v in vm.globals.d.items():
            print('G',k,'=',repr(v)[:200])
