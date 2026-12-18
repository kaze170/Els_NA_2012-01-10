#!/usr/bin/env python3
"""KOG MassFile (.kom) reader / extractor.

Layout (V.0.3):
  0x00  32 bytes  magic "KOG GC TEAM MASSFILE V.0.3." (NUL padded)
  0x20  16 bytes  unknown (observed zero)
  0x30  u32       file count
  0x34  u32       version? (observed 1)
  0x38  u32/u32   8-byte checksum (observed)
  0x40  u32       ? (observed zero)
  0x44  u32       XML block length
  0x48  XML       file table (UTF-8)
  ...   zlib stream(s)
"""
import struct, sys, os, zlib, re, json

MAGIC = b"KOG GC TEAM MASSFILE V.0.3."

def parse(path):
    with open(path, 'rb') as f:
        data = f.read()
    if data[:32].rstrip(b'\x00') != MAGIC:
        raise ValueError(f"{path}: bad magic {data[:32]!r}")
    unk0 = struct.unpack_from('<I', data, 0x30)[0]
    count = struct.unpack_from('<I', data, 0x34)[0]
    ver = struct.unpack_from('<I', data, 0x38)[0]
    cks = struct.unpack_from('<II', data, 0x3c)
    unk = struct.unpack_from('<I', data, 0x40)[0]
    xml_len = struct.unpack_from('<I', data, 0x44)[0]
    xml = data[0x48:0x48+xml_len].decode('utf-8', 'replace')
    body_off = 0x48 + xml_len
    return dict(path=path, count=count, ver=ver, cks=cks, unk=unk,
                xml_len=xml_len, xml=xml, body_off=body_off, size=len(data))

def entries(xml):
    out = []
    for m in re.finditer(r'<File\s+([^>]*?)/?>', xml):
        attrs = dict(re.findall(r'(\w+)="([^"]*)"', m.group(1)))
        if attrs:
            out.append(attrs)
    return out

def extract(path):
    info = parse(path)
    ents = entries(info['xml'])
    cks = info['cks']
    print(f"{path}: count={info['count']} ver={info['ver']} xml_len={info['xml_len']} "
          f"body_off={info['body_off']} size={info['size']} entries={len(ents)} "
          f"cks={cks[0]:#x},{cks[1]:#x} unk={info['unk']}")
    return info, ents

if __name__ == '__main__':
    for p in sys.argv[1:]:
        info, ents = extract(p)
        print("  first entries:", ents[:3])
