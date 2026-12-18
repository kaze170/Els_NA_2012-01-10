#!/usr/bin/env python3
"""Minimal Lua 5.1 bytecode parser (enough to enumerate constants & structure)."""
import struct, sys, os, glob, json

TNIL, TBOOLEAN, TNUMBER, TSTRING = 0, 1, 3, 4

class Reader:
    def __init__(self, data):
        self.d = data
        self.p = 0
    def u8(self):
        v = self.d[self.p]; self.p += 1; return v
    def u32(self):
        v = struct.unpack_from('<I', self.d, self.p)[0]; self.p += 4; return v
    def i32(self):
        v = struct.unpack_from('<i', self.d, self.p)[0]; self.p += 4; return v
    def f64(self):
        v = struct.unpack_from('<d', self.d, self.p)[0]; self.p += 8; return v
    def string(self):
        n = self.u32()
        if n == 0:
            return None
        b = self.d[self.p:self.p+n-1]
        self.p += n
        return b.decode('utf-8', 'replace')
    def bytes(self, n):
        b = self.d[self.p:self.p+n]; self.p += n; return b

def parse_function(r):
    out = {'source': None, 'linedefined': 0, 'lastlinedefined': 0,
           'nups': 0, 'numparams': 0, 'is_vararg': 0, 'maxstacksize': 0,
           'code': [], 'constants': [], 'functions': [], 'lines': [],
           'locals': [], 'upvalues': []}
    out['source'] = r.string()
    out['linedefined'] = r.i32()
    out['lastlinedefined'] = r.i32()
    out['nups'] = r.u8()
    out['numparams'] = r.u8()
    out['is_vararg'] = r.u8()
    out['maxstacksize'] = r.u8()
    n = r.u32()
    out['code'] = [r.u32() for _ in range(n)]
    n = r.u32()
    consts = []
    for _ in range(n):
        t = r.u8()
        if t == TNIL:
            consts.append(None)
        elif t == TBOOLEAN:
            consts.append(bool(r.u8()))
        elif t == TNUMBER:
            consts.append(r.f64())
        elif t == TSTRING:
            consts.append(r.string())
        else:
            consts.append(('?', t))
    out['constants'] = consts
    n = r.u32()
    funcs = [parse_function(r) for _ in range(n)]
    out['functions'] = funcs
    n = r.u32()
    out['lines'] = [r.u32() for _ in range(n)]
    n = r.u32()
    locals_ = []
    for _ in range(n):
        nm = r.string()
        s = r.i32(); e = r.i32()
        locals_.append((nm, s, e))
    out['locals'] = locals_
    n = r.u32()
    ups = [r.string() for _ in range(n)]
    out['upvalues'] = ups
    return out

def parse(data):
    r = Reader(data)
    hdr = r.bytes(12)
    assert hdr[:4] == b'\x1bLua', hdr[:4]
    f = parse_function(r)
    return hdr, f

if __name__ == '__main__':
    p = sys.argv[1]
    data = open(p, 'rb').read()
    try:
        hdr, f = parse(data)
    except Exception as e:
        print('ERR', p, e)
        sys.exit(1)
    print('source:', f['source'])
    print('lines:', f['linedefined'], f['lastlinedefined'], 'nparams', f['numparams'], 'nups', f['nups'], 'maxstack', f['maxstacksize'])
    print('constants:', len(f['constants']), 'functions:', len(f['functions']))
    print('const strings:', [c for c in f['constants'] if isinstance(c, str)][:40])
    print('const numbers:', [c for c in f['constants'] if isinstance(c, float)][:40])
    print('locals:', f['locals'][:20])
    print('upvalues:', f['upvalues'][:20])
