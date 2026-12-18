#!/usr/bin/env python3
"""Run decrypted Lua data scripts under the stub Env and dump registration calls to JSON.

Usage: python3 tools/extract_data_family.py <out.json> <file1.lua> [file2.lua ...]
Files are given relative to decrypted/ (e.g. data036/UnitTemplet.lua).
Enum.lua is preloaded when present. Only the calls made by each script are recorded
(per-file deltas), so shared recorders are not re-counted.
"""
import sys, os, json, time, traceback
sys.path.insert(0, 'tools')
from lua51 import run_chunk, Table
from run_lua_data import Recorder, Env


def to_val(v, depth=0):
    if isinstance(v, Table):
        if depth > 5:
            return '...'
        return {str(k): to_val(x, depth + 1) for k, x in v.d.items()}
    if isinstance(v, Recorder):
        return '<rec>'
    if isinstance(v, bool):
        return v
    if isinstance(v, float):
        return int(v) if v.is_integer() else v
    if isinstance(v, (bytes, bytearray)):
        try:
            return v.decode('utf-8', 'replace')
        except Exception:
            return repr(v)
    return v


def snap(rec, out):
    out[id(rec)] = (rec, len(rec.calls))
    for v in rec.d.values():
        if isinstance(v, Recorder):
            snap(v, out)


def snapshot(env):
    out = {}
    for s in env.stubs.values():
        snap(s, out)
    return out


def diff(before, after):
    """Return {recorder_path: [args...]} for calls added since `before`."""
    out = {}
    for k, (rec, n) in after.items():
        b = before.get(k)
        nb = b[1] if b else 0
        if n > nb:
            out[rec.name] = [[to_val(a) for a in args[1:]] for args in rec.calls[nb:]]
    return out


def main():
    out_path = sys.argv[1]
    files = sys.argv[2:]
    env = Env()
    enum = 'decrypted/data036/Enum.lua'
    if os.path.exists(enum):
        run_chunk(open(enum, 'rb').read(), env.g, vm=env.vm)
    result = {'files': [], 'errors': []}
    for f in files:
        path = f if os.path.exists(f) else os.path.join('decrypted', f)
        if not os.path.exists(path):
            result['errors'].append([f, 'missing'])
            continue
        t0 = time.time()
        before = snapshot(env)
        try:
            run_chunk(open(path, 'rb').read(), env.g, vm=env.vm)
        except Exception as e:
            result['errors'].append([f, repr(e)])
            traceback.print_exc()
            continue
        dt = time.time() - t0
        recs = diff(before, snapshot(env))
        result['files'].append({'file': f, 'seconds': round(dt, 2), 'calls': recs})
        print('%-46s %6.2fs  %s' % (f, dt,
              {k: len(v) for k, v in recs.items()}), flush=True)
    json.dump(result, open(out_path, 'w'), indent=1)
    print('wrote', out_path, 'errors', len(result['errors']))


if __name__ == '__main__':
    main()
