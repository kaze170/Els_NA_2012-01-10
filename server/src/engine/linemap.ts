/**
 * LineMap — the navigation / ground graph.
 *
 * Mirrors CKTDGLineMap.  A line map is a set of line segments; units walk on them.
 * Segment endpoints live in the `+12200/+12204/+12208` position space, and the
 * `CX2GameUnit::FrameMove` projection (`sub_47C5A0`) snaps a unit onto the nearest
 * segment.
 */
import { family, num, parseVec, str } from "./data";
import type { LineSegment, Vec3 } from "../../../shared/protocol";

export interface CameraData {
  cameraIndex: number;
  pos: Vec3;
  target: Vec3;
}

export interface LineMap {
  file: string;
  landHeight: number;
  segments: LineSegment[];
  startPositions: Vec3[];
  teamStartPositions: { team: number; pos: Vec3 }[];
  cameras: CameraData[];
  triggers: Record<string, unknown>[];
  /** segment index -> connected segment indices (NEXT_LINE / BEFORE_LINE) */
  links: Map<number, number[]>;
}

const index = new Map<string, LineMap>();

let loaded = false;

/** Build every line map once; the index is needed for name lookups. */
function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  for (const f of family("line_maps").files) build(f.file);
}

export function lineMaps(): LineMap[] {
  ensureLoaded();
  return [...index.values()];
}

export function lineMap(file: string): LineMap | undefined {
  return build(file);
}

/**
 * Look up a line map by script file name, with or without the `dataNNN/` prefix.
 * Comparison is case-insensitive: the engine resolves assets on a case-insensitive
 * file system, and the scripts do not always match the KOM entry casing
 * (`Square_linemap.lua` vs `Square_LineMap.lua`).
 */
export function findLineMap(name: string): LineMap | undefined {
  ensureLoaded();
  const direct = index.get(name);
  if (direct) return direct;
  const bare = name.replace(/^data\d+\//, "").toLowerCase();
  for (const [k, v] of index) if (k.replace(/^data\d+\//, "").toLowerCase() === bare) return v;
  return undefined;
}

function build(file: string): LineMap {
  const hit = index.get(file);
  if (hit) return hit;

  const entry = family("line_maps").files.find((x) => x.file === file);
  const raw = entry ? (entry.calls as Record<string, unknown[][]>) : {};

  const segments: LineSegment[] = [];
  const startPositions: Vec3[] = [];
  const teamStartPositions: { team: number; pos: Vec3 }[] = [];
  const cameras: CameraData[] = [];
  const triggers: Record<string, unknown>[] = [];
  let landHeight = 0;

  for (const [name, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    if (name === "g_pLineMap.SetLandHeight") {
      landHeight = num(list[0]?.[0]);
    } else if (name === "g_pLineMap.AddLine_LUA") {
      for (const a of list) {
        const t = (a[0] ?? {}) as Record<string, unknown>;
        segments.push({
          lineNum: num(t.LINE_NUM),
          start: parseVec(t["1"]),
          end: parseVec(t["2"]),
          lineType: num(t.LINE_TYPE),
          potalGroup: num(t.POTAL_GROUP),
          stopFactor: num(t.STOP_FACTOR, 1),
          speed: num(t.SPEED),
          beforeLine: num(t.BEFORE_LINE, -1),
          nextLine: num(t.NEXT_LINE, -1),
        });
      }
    } else if (name === "g_pLineMap.AddStartPos") {
      for (const a of list) startPositions.push(vecOf(a[1]));
    } else if (name === "g_pLineMap.SetTeamStartPos") {
      for (const a of list) teamStartPositions.push({ team: num(a[3]), pos: vecOf(a[1]) });
    } else if (name === "g_pLineMap.AddCameraData_LUA") {
      for (const a of list) {
        const t = (a[0] ?? {}) as Record<string, unknown>;
        cameras.push({
          cameraIndex: num(t.CAMERA_INDEX),
          pos: vecOf(t["1"] ?? t.POS),
          target: vecOf(t["2"] ?? t.TARGET),
        });
      }
    } else if (name === "g_pLineMap.AddTrigger_LUA") {
      for (const a of list) triggers.push((a[0] ?? {}) as Record<string, unknown>);
    }
  }

  const links = new Map<number, number[]>();
  for (const s of segments) {
    const out: number[] = [];
    if (s.nextLine >= 0) out.push(s.nextLine);
    if (s.beforeLine >= 0) out.push(s.beforeLine);
    links.set(s.lineNum, out);
  }

  const lm: LineMap = {
    file,
    landHeight,
    segments,
    startPositions,
    teamStartPositions,
    cameras,
    triggers,
    links,
  };
  index.set(file, lm);
  return lm;
}

function vecOf(v: unknown): Vec3 {
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return { x: num(o.x), y: num(o.y), z: num(o.z) };
  }
  return parseVec(v);
}

export interface Projection {
  point: Vec3;
  segment: number;
  t: number;
  dist: number;
}

/** Nearest point on the line-map graph — the TS equivalent of `sub_47C5A0`. */
export function project(lm: LineMap, p: Vec3): Projection | null {
  let best: Projection | null = null;
  for (const s of lm.segments) {
    const dx = s.end.x - s.start.x;
    const dy = s.end.y - s.start.y;
    const dz = s.end.z - s.start.z;
    const len2 = dx * dx + dy * dy + dz * dz;
    let t = len2 > 0 ? ((p.x - s.start.x) * dx + (p.y - s.start.y) * dy + (p.z - s.start.z) * dz) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const q = { x: s.start.x + dx * t, y: s.start.y + dy * t, z: s.start.z + dz * t };
    const d = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
    if (!best || d < best.dist) best = { point: q, segment: s.lineNum, t, dist: d };
  }
  return best;
}

/** Ground height at a position: the projected segment y, else the land height. */
export function groundHeight(lm: LineMap, p: Vec3): number {
  const pr = project(lm, p);
  return pr ? pr.point.y : lm.landHeight;
}

export function describe(lm: LineMap): string {
  return `${str(lm.file)}: ${lm.segments.length} lines, ${lm.startPositions.length} starts, landHeight=${lm.landHeight}`;
}
