#!/usr/bin/env python3
"""Extract every file from every .kom into extracted/<kom>/<name>."""
import sys, os, zlib, struct, json, glob, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kom_extract import parse, entries

OUT = 'extracted'

def main():
    koms = sorted(glob.glob('data/*.kom'))
    t0 = time.time()
    total = 0
    errors = []
    for p in koms:
        info = parse(p)
        ents = entries(info['xml'])
        data = open(p, 'rb').read()
        body = data[info['body_off']:]
        outdir = os.path.join(OUT, os.path.basename(p)[:-4])
        os.makedirs(outdir, exist_ok=True)
        off = 0
        for e in ents:
            cs = int(e['CompressedSize'])
            chunk = body[off:off+cs]
            off += cs
            name = e['Name']
            dest = os.path.join(outdir, name)
            if os.path.exists(dest):
                continue
            try:
                raw = zlib.decompress(chunk)
            except Exception as ex:
                errors.append((p, name, str(ex)))
                open(dest + '.zliberr', 'wb').write(chunk)
                continue
            with open(dest, 'wb') as f:
                f.write(raw)
            total += len(raw)
        print(f"{p}: {len(ents)} files, {off} body bytes", flush=True)
    print(f"done {total/1024/1024:.1f} MiB in {time.time()-t0:.1f}s, errors={len(errors)}")
    if errors:
        for e in errors[:20]:
            print('ERR', e)

if __name__ == '__main__':
    main()
