#!/usr/bin/env python3
"""Dump the STAGE_LIST global defined by the data035 dungeon stage scripts.

Each Dungeon_*.lua script builds one global `STAGE_LIST` table:

  STAGE_LIST.DUNGEON_MAP.STAGE{n}.SUB_STAGE{m} = {1: worldID, 2: lineSet}
  STAGE_LIST.STAGE{n} = { WORLD_ID, START_MOTION, READY_NPC, SUB_STAGE{m}: {
      START_LINE_SET, MAIN_LINE_SET, END_LINE_SET, GO_TYPE,
      CLEAR_COND{k}: {...}, CURTAIN_GROUP, NPC_GROUP: {
          {NPC_ID, START_POS={lineSetIndex,...}, ACTIVE, GAGE_BAR,
           KEY_CODE, IS_RIGHT, SIEGE_MODE, NO_DROP} },
      TRIGGER_LIST } }

Usage: python3 tools/extract_dungeon_stages.py [out.json]
"""
import sys, os, json, glob
sys.path.insert(0, 'tools')
from lua51 import run_chunk, Table
from run_lua_data import Recorder, Env


def to_val(v, depth=0):
    if isinstance(v, Table):
        if depth > 8:
            return '...'
        return {str(k): to_val(x, depth + 1) for k, x in v.d.items()}
    if isinstance(v, Recorder):
        return '<rec>'
    if isinstance(v, bool):
        return v
    if isinstance(v, float):
        return int(v) if v.is_integer() else v
    return v


def main():
    out_path = sys.argv[1] if len(sys.argv) > 1 else 'docs/dungeon_stages.json'
    files = sorted(glob.glob('decrypted/data035/Dungeon_*.lua'))
    env = Env()
    enum = 'decrypted/data036/Enum.lua'
    if os.path.exists(enum):
        run_chunk(open(enum, 'rb').read(), env.g, vm=env.vm)
    before = set(env.g.d.keys())
    rows = []
    errors = []
    for f in files:
        before = dict(env.g.d)
        try:
            run_chunk(open(f, 'rb').read(), env.g, vm=env.vm)
        except Exception as e:
            errors.append([f, repr(e)])
            continue
        new = {k: to_val(v) for k, v in env.g.d.items() if k not in before or before[k] is not v}
        new = {k: v for k, v in new.items() if isinstance(v, dict)}
        rows.append({'file': f.replace('decrypted/', '', 1), 'globals': new})
    json.dump({'count': len(rows), 'errors': errors, 'files': rows}, open(out_path, 'w'), indent=1)
    print('extracted', len(rows), 'errors', len(errors), '->', out_path)
    for f, e in errors[:10]:
        print('  ERR', f, e)


if __name__ == '__main__':
    main()
