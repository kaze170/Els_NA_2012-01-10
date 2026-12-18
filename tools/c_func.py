#!/usr/bin/env python3
"""Extract function bodies from x2.exe.c by address or name."""
import re, sys, os, json

LINES = open('data/x2.exe.c', encoding='utf-8', errors='replace').read().split('\n')
# build address -> (start,end) index
marks=[]
for i,ln in enumerate(LINES):
    m=re.match(r'^//----- \(([0-9A-Fa-f]{8})\)', ln)
    if m:
        marks.append((int(m.group(1),16), i))
index={}
for k,(addr,start) in enumerate(marks):
    end = marks[k+1][1] if k+1 < len(marks) else len(LINES)
    index[addr]=(start,end)

def get_by_addr(addr):
    if addr not in index: return None
    s,e=index[addr]
    return '\n'.join(LINES[s:e])

def get_by_name(name):
    pat=re.compile(r'\b'+re.escape(name)+r'\b')
    for i,ln in enumerate(LINES):
        if ln.startswith('//----- ('):
            continue
        if pat.search(ln) and ('(' in ln) and not ln.strip().startswith('//'):
            # find next mark
            for k in range(len(marks)-1,-1,-1):
                if marks[k][1] < i:
                    s=marks[k][1]; e=marks[k+1][1] if k+1<len(marks) else len(LINES)
                    return '\n'.join(LINES[s:e])
    return None

if __name__=='__main__':
    mode=sys.argv[1]
    if mode=='addr':
        addr=int(sys.argv[2],16)
        print(get_by_addr(addr) or 'NOT FOUND')
    else:
        print(get_by_name(sys.argv[2]) or 'NOT FOUND')
