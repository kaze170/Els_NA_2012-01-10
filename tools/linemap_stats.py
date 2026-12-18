#!/usr/bin/env python3
"""Per-file LineMap script statistics (per-file deltas of recorder call counts)."""
import sys, os, json
sys.path.insert(0, 'tools')
from lua51 import run_chunk, Table
from run_lua_data import Recorder, Env


def snap(rec, out):
    out[id(rec)] = (rec.name, len(rec.calls), 0)
    for v in rec.d.values():
        if isinstance(v, Recorder):
            snap(v, out)


def main():
    files = [l.strip() for l in open(sys.argv[1]) if l.strip()]
    env = Env()
    enum = 'decrypted/data036/Enum.lua'
    if os.path.exists(enum):
        run_chunk(open(enum, 'rb').read(), env.g, vm=env.vm)
    before = {}
    for s in env.stubs.values():
        snap(s, before)
    rows = []
    for f in files:
        path = os.path.join('decrypted', f)
        try:
            run_chunk(open(path, 'rb').read(), env.g, vm=env.vm)
        except Exception as e:
            rows.append({'file': f, 'error': repr(e), 'calls': {}})
            continue
        after = {}
        for s in env.stubs.values():
            snap(s, after)
        delta = {}
        for k, (name, n, _) in after.items():
            b = before.get(k)
            d = n - (b[1] if b else 0)
            if d:
                delta[name] = delta.get(name, 0) + d
        before = after
        rows.append({'file': f, 'calls': delta})
    json.dump(rows, open(sys.argv[2], 'w'), indent=1)
    tot = {}
    for r in rows:
        for k, v in r['calls'].items():
            tot[k] = tot.get(k, 0) + v
    for k, v in sorted(tot.items(), key=lambda kv: -kv[1]):
        print('%-50s %d' % (k, v))
    big = sorted(rows, key=lambda r: -sum(r['calls'].values()))[:12]
    print('--- biggest files')
    for r in big:
        print('%-60s %8d %s' % (r['file'], sum(r['calls'].values()), r['calls']))


if __name__ == '__main__':
    main()
