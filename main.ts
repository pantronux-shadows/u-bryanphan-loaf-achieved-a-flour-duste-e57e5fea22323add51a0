/* Loaf Achieved — entry program.
 *
 * Draws one 1024x1024 PNG to $MAKEFUN_OUTPUT_DIR/entry.png (fallback /output/entry.png):
 * a tiny flour-dusted kitchen robot, one glowing eye squinting with pride, both
 * arms hoisting a hilariously lopsided sourdough loaf that sags off its board,
 * flour cloud on the floor, tipped flour bag spilling behind it.
 *
 * Node 22+, standard library only, deterministic (no Date, no Math.random).
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/* ---------- canvas primitives (supersampled, box-downsampled) ---------- */

const OUT = 1024;
const S = 3; // supersample factor
const PW = OUT * S;

const buf = Buffer.alloc(PW * PW * 4); // RGBA working canvas, starts transparent

function hx(c: string): [number, number, number] {
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
}

function blend(px: number, r: number, g: number, b: number, a: number): void {
  // source-over onto an opaque destination
  const ia = 1 - a;
  buf[px] = r * a + buf[px] * ia;
  buf[px + 1] = g * a + buf[px + 1] * ia;
  buf[px + 2] = b * a + buf[px + 2] * ia;
  buf[px + 3] = 255;
}

/** vertical gradient: per-row linear interpolation between stops */
function vgrad(stops: Array<[number, string]>): void {
  const pts = stops.map(([y, c]) => [Math.round(y * S), hx(c)] as [number, [number, number, number]]);
  for (let y = 0; y < PW; y++) {
    let col: [number, number, number];
    let placed = false;
    for (let i = 0; i < pts.length - 1; i++) {
      const [y0, c0] = pts[i];
      const [y1, c1] = pts[i + 1];
      if (y0 <= y && y <= y1) {
        const t = y1 === y0 ? 0 : (y - y0) / (y1 - y0);
        col = [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t];
        placed = true;
        break;
      }
    }
    if (!placed) col = y >= pts[pts.length - 1][0] ? pts[pts.length - 1][1] : pts[0][1];
    for (let x = 0; x < PW; x++) {
      const p = (y * PW + x) * 4;
      buf[p] = col![0];
      buf[p + 1] = col![1];
      buf[p + 2] = col![2];
      buf[p + 3] = 255;
    }
  }
}

/** soft radial brush, per-pixel alpha, source-over.
 * discs that cross a canvas edge wrap around, staying whole */
function brush(cx: number, cy: number, rr: number, color: string, aMax: number, gamma = 2.0): void {
  const cxS = cx * S, cyS = cy * S, rS = rr * S;
  const [r, g, b] = hx(color);
  const x0 = Math.floor(cxS - rS * 1.05);
  const y0 = Math.floor(cyS - rS * 1.05);
  const x1 = Math.ceil(cxS + rS * 1.05);
  const y1 = Math.ceil(cyS + rS * 1.05);
  for (let wy = 0; wy < 2; wy++) {
    for (let wx = 0; wx < 2; wx++) {
      const ox = wx * PW, oy = wy * PW;
      for (let y = Math.max(0, y0 + oy); y < Math.min(PW, y1 + oy); y++) {
        for (let x = Math.max(0, x0 + ox); x < Math.min(PW, x1 + ox); x++) {
          const dx = x - ox - cxS, dy = y - oy - cyS;
          const d = Math.sqrt(dx * dx + dy * dy) / rS;
          if (d < 1) {
            let a = aMax * Math.pow(1 - d, gamma);
            if (a > 1) a = 1;
            blend((y * PW + x) * 4, r, g, b, a);
          }
        }
      }
    }
  }
}

/** hard ellipse fill (aliased; box downsample softens) */
function ellipse(cx: number, cy: number, rx: number, ry: number, color: string, alpha = 255): void {
  const [r, g, b] = hx(color);
  const cxS = cx * S, cyS = cy * S, rxS = rx * S, ryS = ry * S;
  const x0 = Math.max(0, Math.floor(cxS - rxS));
  const x1 = Math.min(PW - 1, Math.ceil(cxS + rxS));
  const y0 = Math.max(0, Math.floor(cyS - ryS));
  const y1 = Math.min(PW - 1, Math.ceil(cyS + ryS));
  const a = alpha / 255;
  for (let y = y0; y <= y1; y++) {
    const dy = (y - cyS) / ryS;
    const dy2 = dy * dy;
    if (dy2 > 1) continue;
    const xw = rxS * Math.sqrt(1 - dy2);
    for (let x = Math.max(x0, Math.floor(cxS - xw)); x <= Math.min(x1, Math.ceil(cxS + xw)); x++) {
      const dx = (x - cxS) / rxS;
      if (dx * dx + dy2 <= 1) blend((y * PW + x) * 4, r, g, b, a);
    }
  }
}

/** hard polygon fill (even-odd ray casting) */
function poly(pts: Array<[number, number]>, color: string, alpha = 255): void {
  const [r, g, b] = hx(color);
  const P = pts.map(([x, y]) => [x * S, y * S] as [number, number]);
  let xs = Infinity, xsn = -Infinity, ys = Infinity, ysn = -Infinity;
  for (const [x, y] of P) {
    if (x < xs) xs = x;
    if (x > xsn) xsn = x;
    if (y < ys) ys = y;
    if (y > ysn) ysn = y;
  }
  const a = alpha / 255;
  const x0 = Math.max(0, Math.floor(xs)), x1 = Math.min(PW - 1, Math.ceil(xsn));
  const y0 = Math.max(0, Math.floor(ys)), y1 = Math.min(PW - 1, Math.ceil(ysn));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let inside = false;
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const [xi, yi] = P[i], [xj, yj] = P[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) blend((y * PW + x) * 4, r, g, b, a);
    }
  }
}

/** rounded rectangle fill */
function roundrect(x0: number, y0: number, x1: number, y1: number, rad: number, color: string, alpha = 255): void {
  const [r, g, b] = hx(color);
  const x0s = x0 * S, y0s = y0 * S, x1s = x1 * S, y1s = y1 * S, rs = rad * S;
  const a = alpha / 255;
  const X0 = Math.max(0, Math.floor(x0s)), X1 = Math.min(PW - 1, Math.ceil(x1s));
  const Y0 = Math.max(0, Math.floor(y0s)), Y1 = Math.min(PW - 1, Math.ceil(y1s));
  for (let y = Y0; y <= Y1; y++) {
    for (let x = X0; x <= X1; x++) {
      let cxr = x, cyr = y;
      if (x < x0s + rs) cxr = x0s + rs;
      else if (x > x1s - rs) cxr = x1s - rs;
      if (y < y0s + rs) cyr = y0s + rs;
      else if (y > y1s - rs) cyr = y1s - rs;
      const dx = x - cxr, dy = y - cyr;
      if (dx * dx + dy * dy <= rs * rs) blend((y * PW + x) * 4, r, g, b, a);
    }
  }
}

/** polyline stroke with round caps and joints */
function stroke(pts: Array<[number, number]>, width: number, color: string, alpha = 255): void {
  const w = width * S;
  const hw = w / 2;
  const P = pts.map(([x, y]) => [x * S, y * S] as [number, number]);
  for (let i = 0; i < P.length - 1; i++) {
    const [ax, ay] = P[i], [bx, by] = P[i + 1];
    const dx = bx - ax, dy = by - ay;
    const L = Math.sqrt(dx * dx + dy * dy);
    if (L === 0) continue;
    const nx = (-dy / L) * hw, ny = (dx / L) * hw;
    poly(
      [
        [(ax + nx) / S, (ay + ny) / S],
        [(bx + nx) / S, (by + ny) / S],
        [(bx - nx) / S, (by - ny) / S],
        [(ax - nx) / S, (ay - ny) / S],
      ],
      color,
      alpha,
    );
    ellipse(ax / S, ay / S, hw / S, hw / S, color, alpha);
    ellipse(bx / S, by / S, hw / S, hw / S, color, alpha);
  }
}

/* ---------- PNG encoding (truecolor, adaptive row filters, level 9) ---------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function encodePNG(rgb: Buffer, w: number, h: number): Buffer {
  const bpp = 3;
  const stride = w * bpp;
  const raw = Buffer.alloc((stride + 1) * h);
  const row = Buffer.alloc(stride);
  const cand = [Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride), Buffer.alloc(stride)];
  for (let y = 0; y < h; y++) {
    rgb.copy(row, 0, y * stride, (y + 1) * stride);
    let bestSum = Infinity, bestKind = 0;
    for (let f = 0; f < 5; f++) {
      let sum = 0;
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? row[x - bpp] : 0;
        const b = y > 0 ? rgb[(y - 1) * stride + x] : 0;
        const c = y > 0 && x >= bpp ? rgb[(y - 1) * stride + x - bpp] : 0;
        let v: number;
        if (f === 0) v = row[x];
        else if (f === 1) v = row[x] - a;
        else if (f === 2) v = row[x] - b;
        else if (f === 3) v = row[x] - ((a + b) >> 1);
        else v = row[x] - paeth(a, b, c);
        cand[f][x] = v & 0xff;
        sum += v < 0 ? -v : v;
      }
      if (sum < bestSum) {
        bestSum = sum;
        bestKind = f;
      }
    }
    raw[y * (stride + 1)] = bestKind;
    cand[bestKind].copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/* ---------- downsample 3x3 box ---------- */

function downsample(): Buffer {
  const out = Buffer.alloc(OUT * OUT * 3);
  for (let y = 0; y < OUT; y++) {
    for (let x = 0; x < OUT; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const p = ((y * S + sy) * PW + (x * S + sx)) * 4;
          r += buf[p];
          g += buf[p + 1];
          b += buf[p + 2];
        }
      }
      const o = (y * OUT + x) * 3;
      out[o] = Math.round(r / 9);
      out[o + 1] = Math.round(g / 9);
      out[o + 2] = Math.round(b / 9);
    }
  }
  return out;
}

/* ---------- the scene ---------- */

function drawScene(): void {
  // kitchen wall -> floor
  vgrad([
    [0, "#f6e7cf"],
    [380, "#f1d8b2"],
    [560, "#e8c693"],
    [700, "#8a5a33"],
    [1024, "#63401f"],
  ]);

  // window upper-left
  roundrect(64, 96, 400, 456, 26, "#b9824a");
  roundrect(84, 116, 380, 436, 16, "#ffe3ae");
  roundrect(84, 116, 380, 436, 16, "#ffefcd", 120);
  stroke(
    [
      [232, 116],
      [232, 436],
    ],
    12,
    "#b9824a",
  );
  stroke(
    [
      [84, 276],
      [380, 276],
    ],
    12,
    "#b9824a",
  );
  brush(300, 320, 240, "#ffdf9e", 0.18, 2.8);
  brush(430, 500, 210, "#ffdf9e", 0.12, 2.8);
  // ambient shadow behind the robot so its silhouette separates from the wall
  brush(525, 650, 250, "#6b4a28", 0.3, 2.4);
  brush(525, 770, 210, "#6b4a28", 0.22, 2.4);
  brush(340, 640, 120, "#6b4a28", 0.32, 2.2);
  brush(710, 640, 120, "#6b4a28", 0.32, 2.2);
  brush(370, 445, 110, "#6b4a28", 0.28, 2.2);
  brush(690, 445, 110, "#6b4a28", 0.28, 2.2);

  // shelf upper-right with jars and a flour sack
  roundrect(640, 208, 990, 232, 10, "#a8703e");
  roundrect(668, 130, 726, 208, 12, "#e8b768");
  roundrect(668, 122, 726, 142, 7, "#c98d4b");
  roundrect(746, 142, 806, 208, 12, "#d98f5e");
  roundrect(746, 134, 806, 154, 7, "#a86a38");
  roundrect(826, 150, 882, 208, 12, "#9fb98a");
  roundrect(826, 142, 882, 162, 7, "#71855f");
  poly(
    [
      [900, 128],
      [962, 128],
      [970, 208],
      [892, 208],
    ],
    "#e6d5b8",
  );
  poly(
    [
      [900, 128],
      [962, 128],
      [958, 140],
      [904, 140],
    ],
    "#c4ae8c",
  );
  stroke(
    [
      [912, 168],
      [950, 168],
    ],
    7,
    "#8a5a33",
    150,
  );
  stroke(
    [
      [912, 184],
      [944, 184],
    ],
    5,
    "#8a5a33",
    110,
  );

  // hanging pan, left edge
  stroke(
    [
      [56, 70],
      [56, 150],
    ],
    8,
    "#8a5a33",
    160,
  );
  stroke(
    [
      [44, 150],
      [68, 150],
    ],
    8,
    "#8a5a33",
    160,
  );
  stroke(
    [
      [56, 150],
      [56, 216],
    ],
    12,
    "#8a5a33",
    160,
  );
  ellipse(56, 288, 52, 46, "#c9c2b8");
  ellipse(56, 288, 36, 30, "#b3aca2");
  brush(56, 272, 34, "#ffffff", 0.22, 2.0);

  // counter band
  roundrect(0, 640, 1024, 716, 0, "#9a6a3c");
  roundrect(0, 640, 1024, 654, 0, "#b98a56");

  // rolling pin + dough mound on the counter left
  roundrect(210, 618, 388, 640, 11, "#c99a5e");
  ellipse(204, 629, 15, 15, "#a87840");
  ellipse(394, 629, 15, 15, "#a87840");
  ellipse(300, 606, 30, 18, "#f4e3c2");
  ellipse(300, 602, 22, 12, "#fdf3dd");

  // tipped flour bag on the counter right, mid-spill
  poly(
    [
      [790, 640],
      [940, 596],
      [972, 656],
      [828, 708],
    ],
    "#e2cfae",
  );
  poly(
    [
      [790, 640],
      [828, 708],
      [780, 716],
      [752, 654],
    ],
    "#ccb88f",
  );
  poly(
    [
      [940, 596],
      [972, 656],
      [988, 622],
      [960, 572],
    ],
    "#f0e3c8",
  );
  stroke(
    [
      [838, 652],
      [916, 628],
    ],
    10,
    "#a8703e",
    190,
  );
  stroke(
    [
      [850, 664],
      [874, 658],
    ],
    6,
    "#a8703e",
    150,
  );
  stroke(
    [
      [882, 654],
      [906, 648],
    ],
    6,
    "#a8703e",
    150,
  );
  brush(950, 690, 60, "#fff7ea", 0.65, 2.0);
  brush(900, 730, 48, "#fff7ea", 0.5, 2.0);
  brush(850, 752, 40, "#fff7ea", 0.4, 2.0);

  // drifting flour puffs between bag and robot
  brush(700, 668, 22, "#fff7ea", 0.25, 2.2);
  brush(760, 640, 18, "#fff7ea", 0.2, 2.2);

  // floor flour cloud
  const cloud: Array<[number, number, number, number]> = [
    [410, 810, 170, 0.5],
    [630, 800, 190, 0.5],
    [770, 840, 130, 0.42],
    [510, 850, 180, 0.55],
    [310, 860, 120, 0.4],
    [860, 810, 100, 0.35],
    [610, 890, 150, 0.5],
    [430, 920, 130, 0.45],
    [710, 940, 110, 0.4],
    [530, 960, 140, 0.5],
    [340, 960, 100, 0.35],
    [830, 950, 90, 0.3],
  ];
  for (const [fx, fy, fr, fa] of cloud) brush(fx, fy, fr, "#fff7ea", fa, 2.2);

  // dust motes shaken loose around the arms
  const motes: Array<[number, number, number, number]> = [
    [580, 600, 13, 0.32],
    [660, 566, 10, 0.28],
    [500, 590, 9, 0.26],
    [700, 630, 8, 0.24],
    [390, 630, 8, 0.24],
  ];
  for (const [mx, my, mr, ma] of motes) brush(mx, my, mr, "#fff7ea", ma, 1.6);

  // flour footprints, bag -> robot
  ellipse(742, 800, 24, 14, "#e8d9bd", 170);
  ellipse(688, 842, 22, 13, "#e8d9bd", 160);
  ellipse(640, 884, 20, 12, "#e8d9bd", 140);
  ellipse(600, 918, 18, 11, "#e8d9bd", 120);

  // robot contact shadow
  ellipse(516, 840, 200, 30, "#3e2814", 110);

  // legs (one heel lifted)
  roundrect(452, 786, 502, 828, 16, "#7d97a6");
  roundrect(546, 786, 596, 826, 16, "#7d97a6");
  ellipse(472, 830, 34, 16, "#5e7382");
  ellipse(582, 822, 34, 16, "#5e7382");
  ellipse(568, 806, 16, 8, "#4e6272", 180);

  // body
  roundrect(372, 530, 652, 800, 100, "#8fb7c9");
  roundrect(384, 540, 470, 788, 84, "#a8cbd9", 170);
  roundrect(446, 620, 578, 740, 42, "#e8f1f4", 235);
  roundrect(458, 632, 566, 728, 34, "#f6fafb", 220);
  ellipse(486, 668, 10, 10, "#8fb7c9", 200);
  ellipse(522, 668, 10, 10, "#8fb7c9", 200);
  ellipse(486, 694, 10, 10, "#8fb7c9", 200);
  ellipse(522, 694, 10, 10, "#8fb7c9", 200);

  // apron
  poly(
    [
      [438, 580],
      [586, 580],
      [596, 720],
      [428, 720],
    ],
    "#f7ecd8",
  );
  roundrect(438, 570, 586, 596, 12, "#f7ecd8");
  stroke(
    [
      [438, 588],
      [398, 626],
    ],
    10,
    "#f7ecd8",
  );
  stroke(
    [
      [586, 588],
      [626, 626],
    ],
    10,
    "#f7ecd8",
  );
  roundrect(436, 712, 598, 726, 7, "#e3d3b4", 230);
  // flour handprints on the apron
  ellipse(478, 630, 22, 26, "#fffdf4", 235);
  ellipse(468, 614, 8, 8, "#fffdf4", 235);
  ellipse(478, 610, 8, 8, "#fffdf4", 235);
  ellipse(489, 612, 8, 8, "#fffdf4", 235);
  ellipse(465, 630, 7, 7, "#fffdf4", 235);
  ellipse(492, 630, 7, 7, "#fffdf4", 235);
  ellipse(546, 668, 19, 23, "#fbf4e4", 210);
  ellipse(537, 654, 7, 7, "#fbf4e4", 210);
  ellipse(547, 650, 7, 7, "#fbf4e4", 210);
  ellipse(556, 653, 7, 7, "#fbf4e4", 210);
  brush(520, 700, 30, "#fffdf4", 0.45, 1.9);
  brush(450, 690, 22, "#fffdf4", 0.4, 1.9);

  // head, offset a touch right of the body for tilt
  roundrect(408, 336, 640, 548, 96, "#a8cbd9");
  roundrect(420, 346, 526, 536, 84, "#bcd6e0", 170);
  roundrect(446, 380, 598, 512, 74, "#fdf8ef");

  // the one eye: dark well, glowing iris, proud squint lid, brow crease
  brush(522, 440, 62, "#8fd8ff", 0.32, 2.6);
  ellipse(522, 442, 40, 36, "#17222e");
  ellipse(522, 438, 30, 26, "#7fd6ff");
  ellipse(522, 436, 20, 17, "#bfeaff");
  ellipse(506, 424, 10, 9, "#ffffff");
  ellipse(522, 466, 42, 18, "#fdf8ef"); // squint lid
  stroke(
    [
      [486, 462],
      [522, 470],
      [558, 462],
    ],
    7,
    "#2e3440",
  );
  // mouth: proud open grin
  ellipse(524, 492, 26, 16, "#2e3440");
  ellipse(524, 498, 15, 7, "#d97b6c");
  // blush
  ellipse(462, 480, 15, 10, "#f2b8a0", 150);
  ellipse(582, 480, 15, 10, "#f2b8a0", 150);
  // flour dusting: head crown, cheeks, brow
  brush(480, 352, 44, "#fff7ea", 0.8, 1.7);
  brush(576, 368, 36, "#fff7ea", 0.7, 1.7);
  brush(454, 478, 20, "#fff7ea", 0.5, 1.8);
  brush(600, 466, 18, "#fff7ea", 0.45, 1.8);
  ellipse(610, 400, 9, 7, "#fff7ea", 220);
  ellipse(438, 412, 8, 6, "#fff7ea", 200);

  // side bolts
  roundrect(396, 428, 422, 478, 10, "#7d97a6");
  roundrect(622, 428, 648, 478, 10, "#7d97a6");

  // antenna with warm bulb
  stroke(
    [
      [524, 336],
      [518, 288],
      [542, 262],
    ],
    9,
    "#7d97a6",
  );
  ellipse(547, 256, 15, 15, "#f2c14e");
  ellipse(542, 251, 5, 5, "#ffe9a8");
  brush(547, 256, 26, "#f2c14e", 0.25, 2.4);

  // board plank, tilted, lifted above the head
  poly(
    [
      [300, 268],
      [768, 224],
      [788, 282],
      [314, 328],
    ],
    "#a8743a",
  );
  poly(
    [
      [300, 268],
      [768, 224],
      [772, 240],
      [304, 286],
    ],
    "#d8a45e",
  );
  ellipse(310, 282, 12, 12, "#8a5a28");
  ellipse(774, 236, 12, 12, "#8a5a28");
  poly(
    [
      [300, 268],
      [252, 274],
      [250, 296],
      [314, 328],
    ],
    "#a8743a",
  );
  ellipse(254, 286, 15, 15, "#8a5a28");
  // loaf shadow on the plank
  ellipse(540, 292, 160, 16, "#5e3a14", 110);

  // arms: shoulder sphere -> elbow -> wrist, hands wrapping the plank
  ellipse(428, 588, 30, 30, "#7d97a6");
  stroke(
    [
      [430, 588],
      [330, 484],
      [348, 340],
    ],
    38,
    "#8fb7c9",
  );
  ellipse(428, 588, 30, 30, "#7d97a6");
  ellipse(348, 320, 32, 30, "#e8f1f4");
  ellipse(330, 296, 11, 13, "#d7e4e8");
  ellipse(350, 292, 11, 13, "#d7e4e8");
  ellipse(370, 292, 11, 13, "#d7e4e8");
  stroke(
    [
      [594, 588],
      [694, 480],
      [678, 280],
    ],
    38,
    "#8fb7c9",
  );
  ellipse(596, 588, 30, 30, "#7d97a6");
  ellipse(678, 262, 32, 30, "#e8f1f4");
  ellipse(660, 240, 11, 13, "#d7e4e8");
  ellipse(680, 236, 11, 13, "#d7e4e8");
  ellipse(700, 238, 11, 13, "#d7e4e8");
  // flour puffs on arms and mitts
  brush(340, 430, 28, "#fff7ea", 0.6, 1.8);
  brush(688, 420, 28, "#fff7ea", 0.6, 1.8);
  brush(348, 316, 22, "#fff7ea", 0.5, 1.8);
  brush(678, 258, 22, "#fff7ea", 0.5, 1.8);

  // the loaf: sagging lobe first, then the big lopsided crown over it
  poly(
    [
      [726, 238],
      [768, 232],
      [806, 262],
      [812, 306],
      [782, 330],
      [742, 314],
    ],
    "#b57838",
  );
  poly(
    [
      [412, 288],
      [424, 196],
      [486, 132],
      [582, 102],
      [676, 128],
      [734, 196],
      [744, 244],
      [734, 288],
      [566, 312],
      [436, 306],
    ],
    "#c88a4a",
  );
  poly(
    [
      [700, 250],
      [744, 244],
      [768, 268],
      [760, 300],
      [726, 296],
    ],
    "#c88a4a",
  );
  poly(
    [
      [424, 196],
      [486, 132],
      [582, 102],
      [676, 128],
      [734, 196],
      [652, 156],
      [552, 132],
      [472, 172],
    ],
    "#e6b371",
  );
  // flour dusting on the crown
  brush(530, 158, 60, "#fff7ea", 0.75, 1.9);
  brush(650, 180, 44, "#fff7ea", 0.6, 1.9);
  brush(470, 214, 34, "#fff7ea", 0.5, 1.9);
  // scoring slash
  stroke(
    [
      [506, 172],
      [550, 140],
      [600, 130],
    ],
    13,
    "#8a5a33",
    170,
  );
  // steam
  brush(580, 88, 30, "#fff7ea", 0.35, 2.4);
  brush(646, 66, 24, "#fff7ea", 0.28, 2.4);
  brush(514, 96, 22, "#fff7ea", 0.25, 2.4);

  // crumbs falling along the sag side
  ellipse(800, 352, 8, 6, "#c88a4a", 220);
  ellipse(818, 410, 6, 5, "#b57838", 200);
  ellipse(806, 470, 5, 4, "#c88a4a", 180);
  ellipse(792, 640, 7, 5, "#c88a4a", 150);
  ellipse(822, 540, 4, 3, "#b57838", 160);

  // vignette
  brush(20, 20, 340, "#5e3a1f", 0.25, 2.8);
  brush(1004, 20, 340, "#5e3a1f", 0.25, 2.8);
  brush(20, 1004, 340, "#5e3a1f", 0.3, 2.8);
  brush(1004, 1004, 340, "#5e3a1f", 0.3, 2.8);
}

/* ---------- validation of the written artifact ---------- */

function validateArtifact(path: string): void {
  const st = readFileSync(path);
  if (st.length > 1048576) throw new Error(`entry.png is ${st.length} bytes, over the 1 MiB cap`);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!st.subarray(0, 8).equals(sig)) throw new Error("entry.png is not a PNG");
  let off = 8;
  let sawIHDR = false, sawIDAT = false, sawIEND = false;
  while (off + 8 <= st.length) {
    const len = st.readUInt32BE(off);
    const type = st.toString("ascii", off + 4, off + 8);
    const data = st.subarray(off + 8, off + 8 + len);
    const crc = st.readUInt32BE(off + 8 + len);
    if (crc !== crc32(Buffer.concat([Buffer.from(type, "ascii"), data]))) {
      throw new Error(`corrupt chunk ${type}: CRC mismatch`);
    }
    if (type === "IHDR") {
      sawIHDR = true;
      const w = data.readUInt32BE(0), h = data.readUInt32BE(4);
      if (w !== 1024 || h !== 1024) throw new Error(`entry.png is ${w}x${h}, gate needs 1024x1024`);
      if (data[8] !== 8 || data[9] !== 2) throw new Error("entry.png must be 8-bit truecolor");
    } else if (type === "IDAT") sawIDAT = true;
    else if (type === "IEND") {
      sawIEND = true;
      off += 12 + len;
      break;
    }
    off += 12 + len;
  }
  if (!sawIHDR || !sawIDAT || !sawIEND || off !== st.length) {
    throw new Error("entry.png is truncated (missing IHDR/IDAT/IEND or trailing bytes)");
  }
}

/* ---------- main ---------- */

function main(): void {
  const t0 = Date.now();
  drawScene();
  const png = encodePNG(downsample(), OUT, OUT);
  const outDir = process.env.MAKEFUN_OUTPUT_DIR && process.env.MAKEFUN_OUTPUT_DIR.trim() !== "" ? process.env.MAKEFUN_OUTPUT_DIR : "/output";
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, "entry.png");
  writeFileSync(path, png);
  validateArtifact(path);
  console.log(`wrote ${path} (${png.length} bytes) in ${Date.now() - t0} ms`);
}

main();
