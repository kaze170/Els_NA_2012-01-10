/**
 * Data access layer.
 *
 * The reverse-engineering pipeline in ../tools already executed every decrypted Lua
 * data script and recorded the registration calls into docs/*.json.  The server never
 * re-runs Lua: it reads those JSON dumps, which are the authoritative game data.
 *
 * Every family is loaded lazily and cached, because the full set is ~120 MB of JSON.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const DOCS = resolve(ROOT, "docs");

// ------------------------------------------------------------------ raw shapes

export interface FamilyFile {
  file: string;
  seconds?: number;
  calls: Record<string, unknown[][]>;
  /** npc_data.json / dungeon_stages.json carry whole-script globals instead */
  globals?: Record<string, unknown>;
}
export interface Family {
  files: FamilyFile[];
  errors: string[];
}

const cache = new Map<string, Family>();

export function family(name: string): Family {
  const hit = cache.get(name);
  if (hit) return hit;
  const raw = JSON.parse(readFileSync(resolve(DOCS, `${name}.json`), "utf8")) as Family;
  cache.set(name, raw);
  return raw;
}

/** All recorded calls of `callName` across every file of a family. */
export function calls(name: string, callName: string): { file: string; args: unknown[] }[] {
  const out: { file: string; args: unknown[] }[] = [];
  for (const f of family(name).files) {
    const list = f.calls[callName];
    if (!list) continue;
    for (const args of list) out.push({ file: f.file, args });
  }
  return out;
}

export function firstCall(name: string, callName: string): Record<string, unknown> | undefined {
  const all = calls(name, callName);
  const a = all[0]?.args[0];
  return a && typeof a === "object" ? (a as Record<string, unknown>) : undefined;
}

// ------------------------------------------------------------------ vec parsing

const VEC_RE = /D3DXVECTOR[234]\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*(?:,\s*(-?[\d.]+)\s*)?(?:,\s*(-?[\d.]+)\s*)?\)/;

/** Parse the string-encoded vectors the LineMap scripts embed in START_POS/END_POS. */
export function parseVec(text: unknown): { x: number; y: number; z: number } {
  if (typeof text !== "string") return { x: 0, y: 0, z: 0 };
  const m = VEC_RE.exec(text);
  if (!m) return { x: 0, y: 0, z: 0 };
  return {
    x: parseFloat(m[1]),
    y: parseFloat(m[2]),
    z: m[3] !== undefined ? parseFloat(m[3]) : 0,
  };
}

export function num(v: unknown, d = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : d;
}
export function str(v: unknown, d = ""): string {
  return typeof v === "string" ? v : d;
}
export function bool(v: unknown, d = false): boolean {
  return typeof v === "boolean" ? v : d;
}
