// Finding each team's pit box on a pit map image, from the numbers read off it (no browser or
// app dependencies, so it can be tried outside the app).

/** A team's pit on the map image, as fractions of the image's width and height. */
export interface PitMapBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** For a box drawn at an angle, its four corners, as fractions of the bounds above. */
  corners?: Array<[number, number]>;
  /** For a box drawn at an angle, its turn from upright in degrees (-45 to 45). */
  angle?: number;
  /**
   * Where its team number is printed in it, as fractions of the box turned upright (x along the
   * number, from the box's left; y down, from its top).
   */
  label?: { x: number; y: number; w: number; h: number };
}

/** Where each team's pit is on an event's map (`events.pit_map_layout`), found on `imageUrl`. */
export interface PitMapLayout {
  imageUrl: string;
  /** How it was found (PIT_MAP_DETECT_VERSION): one found an older way is found again. */
  version?: number;
  /** By team number. */
  boxes: Record<string, PitMapBox>;
}

/** Bumped when pits are found a better way, so maps already read are read again. */
export const PIT_MAP_DETECT_VERSION = 6;

/**
 * The team number a word read off the map is, if it is one: words starting with a letter are
 * something else (like a pit location, "A26"), and in a number an O is a 0 and an I is a 1.
 */
export function teamNumberIn(text: string): string | null {
  const word = text.trim();
  if (!word || /^[A-Za-z]/.test(word)) return null;
  const digits = word.replace(/O/g, "0").replace(/[Il]/g, "1");
  return /^\d{1,5}$/.test(digits) ? digits : null;
}

/** Whether a number read off the map counts as a team (one at the event, when that's known). */
export function isTeamNumber(digits: string, teams: number[] | Set<number>): boolean {
  const size = Array.isArray(teams) ? teams.length : teams.size;
  const has = Array.isArray(teams) ? teams.includes(Number(digits)) : teams.has(Number(digits));
  return size > 0 ? has : digits.length >= 2 && digits.length <= 5;
}

/** A rectangle in pixels (right and bottom exclusive). */
export interface PixelRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A number read off the map, where it was read. */
export interface ReadNumber {
  text: string;
  confidence: number;
  bbox: PixelRect;
  /** Its characters, each where it was read (to split numbers in neighbouring boxes read as one). */
  symbols?: Array<{ text: string; bbox: PixelRect }>;
}

/**
 * A number split where it runs across boxes: neighbouring pits' numbers can be read as one (the
 * line between them isn't a digit, so it's dropped), so it's split between any two characters
 * with a wide gap or a line between them.
 */
export function splitAcrossBoxes(read: ReadNumber, gray: Uint8Array, width: number): ReadNumber[] {
  const symbols = read.symbols?.filter((symbol) => symbol.text.trim());
  if (!symbols || symbols.length < 2) return [read];
  const pieces: Array<typeof symbols> = [[symbols[0]]];
  for (let i = 1; i < symbols.length; i++) {
    const before = symbols[i - 1].bbox;
    const next = symbols[i].bbox;
    const charWidth = Math.max(before.x1 - before.x0, next.x1 - next.x0);
    const y = Math.round((Math.max(before.y0, next.y0) + Math.min(before.y1, next.y1)) / 2);
    let lineBetween = false;
    for (let x = before.x1 + 1; x < next.x0 - 1 && !lineBetween; x++) lineBetween = gray[y * width + x] < LINE_DARKNESS;
    if (next.x0 - before.x1 > charWidth * 0.9 || lineBetween) pieces.push([symbols[i]]);
    else pieces[pieces.length - 1].push(symbols[i]);
  }
  if (pieces.length === 1) return [read];
  return pieces.map((piece) => ({
    text: piece.map((symbol) => symbol.text).join(""),
    confidence: read.confidence,
    bbox: {
      x0: Math.min(...piece.map((symbol) => symbol.bbox.x0)),
      y0: Math.min(...piece.map((symbol) => symbol.bbox.y0)),
      x1: Math.max(...piece.map((symbol) => symbol.bbox.x1)),
      y1: Math.max(...piece.map((symbol) => symbol.bbox.y1)),
    },
  }));
}

/** Darker than this (0–255) is a line on the map. */
const LINE_DARKNESS = 140;

/**
 * The box a number is printed in: from the number outward (left, right, up, down) to the first
 * line on each side, along a few rows/columns through it (the nearest line wins, so a gap in one
 * doesn't matter). A side with no line within reach is just padded out from the number.
 */
export function findBox(gray: Uint8Array, width: number, height: number, word: PixelRect): PixelRect {
  const wordW = word.x1 - word.x0;
  const wordH = word.y1 - word.y0;
  const reachX = Math.max(wordW * 3, wordH * 6);
  const reachY = Math.max(wordH * 4, wordW * 2);
  const dark = (x: number, y: number) => gray[y * width + x] < LINE_DARKNESS;

  const rows = [0.3, 0.5, 0.7].map((f) => Math.round(word.y0 + wordH * f));
  const cols = [0.3, 0.5, 0.7].map((f) => Math.round(word.x0 + wordW * f));

  // The first line from `start`, stepping one way, within `reach` (null if none)
  const scan = (start: number, step: 1 | -1, limit: number, reach: number, hit: (p: number) => boolean) => {
    for (let p = start, n = 0; n <= reach && p >= 0 && p < limit; p += step, n++) if (hit(p)) return p;
    return null;
  };
  const nearest = (found: Array<number | null>, pick: (a: number, b: number) => number) =>
    found.reduce<number | null>((best, p) => (p === null ? best : best === null ? p : pick(best, p)), null);

  // From just outside the number's own pixels on each side
  const left = nearest(rows.map((y) => scan(word.x0 - 2, -1, width, reachX, (x) => dark(x, y))), Math.max);
  const right = nearest(rows.map((y) => scan(word.x1 + 1, 1, width, reachX, (x) => dark(x, y))), Math.min);
  const top = nearest(cols.map((x) => scan(word.y0 - 2, -1, height, reachY, (y) => dark(x, y))), Math.max);
  const bottom = nearest(cols.map((x) => scan(word.y1 + 1, 1, height, reachY, (y) => dark(x, y))), Math.min);

  const pad = Math.round(wordH * 0.8);
  return {
    x0: left !== null ? left + 1 : Math.max(0, word.x0 - pad),
    x1: right !== null ? right : Math.min(width, word.x1 + pad),
    y0: top !== null ? top + 1 : Math.max(0, word.y0 - pad),
    y1: bottom !== null ? bottom : Math.min(height, word.y1 + pad),
  };
}

/**
 * Each team's box, from the numbers read off the map: only numbers that are teams at the event
 * (any 2–5 digit number when the team list isn't known), the most confident read of each.
 */
export function boxesFromNumbers(
  numbers: ReadNumber[],
  gray: Uint8Array,
  width: number,
  height: number,
  teams: number[]
): Record<string, PitMapBox> {
  const teamSet = new Set(teams);
  const best = new Map<number, ReadNumber>();
  for (const read of numbers.flatMap((each) => splitAcrossBoxes(each, gray, width))) {
    const digits = teamNumberIn(read.text);
    if (!digits || !isTeamNumber(digits, teamSet)) continue;
    const team = Number(digits);
    const seen = best.get(team);
    if (!seen || read.confidence > seen.confidence) best.set(team, read);
  }
  const boxes: Record<string, PitMapBox> = {};
  for (const [team, read] of best) {
    const box = findBox(gray, width, height, read.bbox);
    const boxW = box.x1 - box.x0;
    const boxH = box.y1 - box.y0;
    boxes[String(team)] = {
      x: box.x0 / width,
      y: box.y0 / height,
      w: boxW / width,
      h: boxH / height,
      label: {
        x: (read.bbox.x0 - box.x0) / boxW,
        y: (read.bbox.y0 - box.y0) / boxH,
        w: (read.bbox.x1 - read.bbox.x0) / boxW,
        h: (read.bbox.y1 - read.bbox.y0) / boxH,
      },
    };
  }
  return boxes;
}

/**
 * The map in grays the way the rest expects, dark lines and numbers on a light background: a dark
 * map (light lines on dark) is flipped.
 */
export function normalizeGray(gray: Uint8Array): Uint8Array {
  let sum = 0;
  for (let i = 0; i < gray.length; i++) sum += gray[i];
  if (sum / gray.length >= 128) return gray;
  const flipped = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) flipped[i] = 255 - gray[i];
  return flipped;
}

/** A closed box on the map: its bounds, and its corners and turn when it's drawn at an angle. */
export interface Cell extends PixelRect {
  /** Its four corners in order around it (pixels). */
  corners: Array<[number, number]>;
  /** How far it's turned from upright, in degrees (-45 to 45). */
  angle: number;
}

type Point = [number, number];

function cross(o: Point, a: Point, b: Point) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** The convex hull of some points (monotone chain), counterclockwise. */
function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const lower: Point[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** The smallest rectangle (at any angle) around a convex hull: its corners, area and turn. */
function minAreaRect(hull: Point[]): { corners: Point[]; area: number; angle: number } {
  let best = { corners: [] as Point[], area: Infinity, angle: 0 };
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length === 0) continue;
    const ux = (b[0] - a[0]) / length;
    const uy = (b[1] - a[1]) / length;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of hull) {
      const u = p[0] * ux + p[1] * uy;
      const v = -p[0] * uy + p[1] * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < best.area) {
      const at = (u: number, v: number): Point => [u * ux - v * uy, u * uy + v * ux];
      let angle = (Math.atan2(uy, ux) * 180) / Math.PI;
      // A box's turn, whichever side it was measured from
      angle = ((((angle + 45) % 90) + 90) % 90) - 45;
      best = { corners: [at(minU, minV), at(maxU, minV), at(maxU, maxV), at(minU, maxV)], area, angle };
    }
  }
  return best;
}

/**
 * The map's closed boxes that could be pits: areas fully walled in by lines, about the size of a
 * pit (not tiny specks, nor whole rooms) and close to rectangular, upright or at an angle. Each
 * is then read on its own, which finds team numbers that reading the whole map at once can miss
 * (parts of a map can be taken for a picture and skipped). `gray` is as normalizeGray gives it.
 */
export function findCells(gray: Uint8Array, width: number, height: number): Cell[] {
  const label = new Int32Array(width * height);
  const stack = new Int32Array(width * height);
  const cells: Cell[] = [];
  const minSide = Math.max(12, Math.min(width, height) * 0.02);
  const maxSide = Math.min(width, height) * 0.25;
  let next = 0;
  for (let start = 0; start < gray.length; start++) {
    if (label[start] || gray[start] < LINE_DARKNESS) continue;
    next++;
    let top = 0;
    stack[top++] = start;
    label[start] = next;
    let x0 = width, y0 = height, x1 = 0, y1 = 0, area = 0, touchesEdge = false;
    while (top > 0) {
      const p = stack[--top];
      const x = p % width;
      const y = (p - x) / width;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesEdge = true;
      // Its open neighbours, not yet reached
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, y > 0 ? p - width : -1, y < height - 1 ? p + width : -1]) {
        if (q < 0 || label[q] || gray[q] < LINE_DARKNESS) continue;
        label[q] = next;
        stack[top++] = q;
      }
    }
    const boundsW = x1 - x0 + 1;
    const boundsH = y1 - y0 + 1;
    if (touchesEdge || boundsW < minSide || boundsH < minSide || boundsW > maxSide * 1.5 || boundsH > maxSide * 1.5) continue;

    // Its outline: the first and last of its pixels on each row (the number inside doesn't matter)
    const outline: Point[] = [];
    for (let y = y0; y <= y1; y++) {
      let first = -1, last = -1;
      for (let x = x0; x <= x1; x++) {
        if (label[y * width + x] !== next) continue;
        if (first < 0) first = x;
        last = x;
      }
      if (first >= 0) outline.push([first, y], [last + 1, y], [first, y + 1], [last + 1, y + 1]);
    }
    const rect = minAreaRect(convexHull(outline));
    const sideA = Math.hypot(rect.corners[1][0] - rect.corners[0][0], rect.corners[1][1] - rect.corners[0][1]);
    const sideB = Math.hypot(rect.corners[2][0] - rect.corners[1][0], rect.corners[2][1] - rect.corners[1][1]);
    if (Math.min(sideA, sideB) < minSide || Math.max(sideA, sideB) > maxSide) continue;
    if (Math.max(sideA, sideB) / Math.min(sideA, sideB) > 2.5) continue;
    // Mostly open inside (the number printed in it takes a little), so it's a box, not a shape
    if (area / rect.area < 0.75) continue;
    cells.push({ x0, y0, x1: x1 + 1, y1: y1 + 1, corners: rect.corners, angle: rect.angle });
  }
  return cells;
}

/** A team number read from inside a box (`findCells`), as that box (null if it has none). */
export function boxFromCell(
  cell: Cell,
  /** The words read in the box (it's turned upright), each where it was read in it. */
  words: Array<{ text: string; bbox: PixelRect }>,
  /** How the box was read: its upright size, and how far in from its edges and how zoomed. */
  read: { width: number; height: number; inset: number; zoom: number },
  width: number,
  height: number,
  teams: number[]
): [number, PitMapBox] | null {
  // Its team number (a box can also hold its pit's location, which starts with a letter). A lone
  // number in a box is taken as its team even if it's not on the event's team list (that can be
  // out of date, or miss a late addition); among several, the one on the list
  const numbers = words.flatMap((word) => {
    const digits = teamNumberIn(word.text);
    return digits ? [{ digits, bbox: word.bbox }] : [];
  });
  const listed = teams.length > 0 ? numbers.filter((number) => isTeamNumber(number.digits, teams)) : [];
  const lone = numbers.length === 1 && isTeamNumber(numbers[0].digits, []) ? numbers[0] : null;
  const pick = listed.length === 1 ? listed[0] : lone;
  if (!pick) return null;
  const team = Number(pick.digits);
  const { bbox } = pick;
  const label = {
    x: (bbox.x0 / read.zoom + read.inset) / read.width,
    y: (bbox.y0 / read.zoom + read.inset) / read.height,
    w: (bbox.x1 - bbox.x0) / read.zoom / read.width,
    h: (bbox.y1 - bbox.y0) / read.zoom / read.height,
  };
  const box: PitMapBox = { x: cell.x0 / width, y: cell.y0 / height, w: (cell.x1 - cell.x0) / width, h: (cell.y1 - cell.y0) / height, label };
  // At an angle: its corners and turn too (corners within its bounds, as fractions of them), to
  // draw it as it is
  if (Math.abs(cell.angle) > 2) {
    box.angle = cell.angle;
    box.corners = cell.corners.map(([x, y]) => [
      Math.min(1, Math.max(0, (x - cell.x0) / (cell.x1 - cell.x0))),
      Math.min(1, Math.max(0, (y - cell.y0) / (cell.y1 - cell.y0))),
    ]);
  }
  return [team, box];
}

/** A box turned upright: its middle, its size along and across its number, and its turn. */
export function uprightCell(cell: Cell): { cx: number; cy: number; width: number; height: number; angle: number } {
  const [p0, p1, p2] = cell.corners;
  const side01 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const side12 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  const edge = (Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180) / Math.PI;
  // The side running along the box's turn is its width (how far the first side is off that turn,
  // 0–90 degrees)
  const off = Math.abs(((((edge - cell.angle) % 180) + 270) % 180) - 90);
  const along = off < 45;
  return {
    cx: cell.corners.reduce((sum, p) => sum + p[0], 0) / 4,
    cy: cell.corners.reduce((sum, p) => sum + p[1], 0) / 4,
    width: along ? side01 : side12,
    height: along ? side12 : side01,
    angle: cell.angle,
  };
}
