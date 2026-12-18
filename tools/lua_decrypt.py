#!/usr/bin/env python3
"""Decrypt KOG Elsword Lua bytecode (.lua/.txt) encrypted with a 12-byte XOR key."""
import os, sys, glob, shutil

KEY = bytes.fromhex('02aaf8c6dcab4726efbb0098')

def decrypt(data: bytes) -> bytes:
    return bytes(b ^ KEY[i % 12] for i, b in enumerate(data))

if __name__ == '__main__':
    src = sys.argv[1] if len(sys.argv) > 1 else 'extracted'
    dst = sys.argv[2] if len(sys.argv) > 2 else 'decrypted'
    n = 0
    for p in glob.glob(os.path.join(src, '*', '*')):
        base = os.path.basename(p)
        if base.lower().endswith(('.lua', '.txt')):
            data = open(p, 'rb').read()
            out = decrypt(data)
            rel = os.path.relpath(p, src)
            dest = os.path.join(dst, rel)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            open(dest, 'wb').write(out)
            n += 1
    print('decrypted', n, 'files ->', dst)
