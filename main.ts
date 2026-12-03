// Cutest Kitten Picture Showdown — u-rainaaprilia-cutest-kitten-picture-showdown-f4a97115
//
// A zero-dependency Node 22 program that draws one AI-generated kitten
// picture procedurally and writes it to /output/entry.png.
//
// The grader runs this in a sandbox with no network, so nothing is fetched:
// every pixel is computed here from a fixed seed, which makes the output
// fully deterministic. The picture is rendered at 2x supersampling and
// downsampled to 1024x1024 for smooth edges, then encoded as a PNG with
// Node's built-in zlib (no image library is available in the sandbox).
//
// Gate: /output/entry.png must be a whole PNG, at most 1 MiB and at most
// 1024x1024 pixels. This program writes exactly 1024x1024 and checks the
// size itself before exiting.
//
// The output directory is mounted by the grader, so this program creates
// the folders it needs inside it and never removes the directory itself.
//
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const SIZE = 1024; // final image size in pixels
const SS = 2; // supersampling factor
const W = SIZE * SS;
const H = SIZE * SS;

const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const outputPath = `${outputDir}/entry.png`;

// ---------------------------------------------------------------------------
// Deterministic random numbers (mulberry32, fixed seed).
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261202);

// ---------------------------------------------------------------------------
// Canvas: an RGB buffer at supersampled resolution, drawn in 1024-space
// coordinates (every coordinate is multiplied by SS inside the helpers).
// ---------------------------------------------------------------------------
const buf = new Uint8Array(W * H * 3);

function blend(x, y, r, g, b, a) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= W || iy >= H) return;
  const i = (iy * W + ix) * 3;
  const inv = 1 - a;
  buf[i] = Math.round(buf[i] * inv + r * a);
  buf[i + 1] = Math.round(buf[i + 1] * inv + g * a);
  buf[i + 2] = Math.round(buf[i + 2] * inv + b * a);
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// Filled ellipse with a 2-supersample-pixel feathered edge.
function ellipse(cx, cy, rx, ry, color, alpha = 1) {
  const [r, g, b] = color;
  const x0 = Math.max(0, Math.floor((cx - rx - 2) * SS));
  const x1 = Math.min(W - 1, Math.ceil((cx + rx + 2) * SS));
  const y0 = Math.max(0, Math.floor((cy - ry - 2) * SS));
  const y1 = Math.min(H - 1, Math.ceil((cy + ry + 2) * SS));
  for (let y = y0; y <= y1; y++) {
    const ny = (y / SS - cy) / ry;
    for (let x = x0; x <= x1; x++) {
      const nx = (x / SS - cx) / rx;
      const d = nx * nx + ny * ny;
      if (d > 1.004) continue;
      const edge = 1 - smooth(0.985, 1.0, d);
      blend(x, y, r, g, b, alpha * edge);
    }
  }
}

function disc(cx, cy, radius, color, alpha = 1) {
  ellipse(cx, cy, radius, radius, color, alpha);
}

// Soft radial glow: alpha falls off quadratically from the centre.
function softDisc(cx, cy, radius, color, alpha = 1) {
  const [r, g, b] = color;
  const x0 = Math.max(0, Math.floor((cx - radius) * SS));
  const x1 = Math.min(W - 1, Math.ceil((cx + radius) * SS));
  const y0 = Math.max(0, Math.floor((cy - radius) * SS));
  const y1 = Math.min(H - 1, Math.ceil((cy + radius) * SS));
  for (let y = y0; y <= y1; y++) {
    const ny = (y / SS - cy) / radius;
    for (let x = x0; x <= x1; x++) {
      const nx = (x / SS - cx) / radius;
      const d = nx * nx + ny * ny;
      if (d >= 1) continue;
      const fall = (1 - d) * (1 - d);
      blend(x, y, r, g, b, alpha * fall);
    }
  }
}

// Scanline polygon fill (even-odd rule).
function poly(points, color, alpha = 1) {
  const [r, g, b] = color;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of points) {
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const y0 = Math.max(0, Math.floor(minY * SS));
  const y1 = Math.min(H - 1, Math.ceil(maxY * SS));
  for (let y = y0; y <= y1; y++) {
    const py = y / SS;
    const xs = [];
    for (let i = 0; i < points.length; i++) {
      const [x1, y1p] = points[i];
      const [x2, y2p] = points[(i + 1) % points.length];
      if ((y1p <= py && y2p > py) || (y2p <= py && y1p > py)) {
        xs.push(x1 + ((py - y1p) / (y2p - y1p)) * (x2 - x1));
      }
    }
    xs.sort((a, b2) => a - b2);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k] * SS));
      const xb = Math.min(W - 1, Math.floor(xs[k + 1] * SS));
      for (let x = xa; x <= xb; x++) blend(x, y, r, g, b, alpha);
    }
  }
}

// A thick line drawn as a chain of discs; a polyline of points works too.
function thickLine(points, width, color, alpha = 1) {
  for (let i = 0; i + 1 < points.length; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(len / (width / 3)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      disc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, width / 2, color, alpha);
    }
  }
}

function lerpColor(c1, c2, t) {
  return [
    c1[0] + (c2[0] - c1[0]) * t,
    c1[1] + (c2[1] - c1[1]) * t,
    c1[2] + (c2[2] - c1[2]) * t,
  ];
}

// ---------------------------------------------------------------------------
// Palette.
// ---------------------------------------------------------------------------
const CREAM = [255, 233, 196];
const ORANGE = [246, 169, 79];
const ORANGE_DARK = [224, 138, 46];
const ORANGE_DEEP = [196, 110, 30];
const PINK = [232, 122, 138];
const PINK_SOFT = [245, 178, 190];
const BROWN = [90, 58, 32];
const WHITE = [255, 255, 255];
const YARN = [232, 93, 117];
const YARN_DARK = [199, 67, 92];

// ---------------------------------------------------------------------------
// Scene: a tiny ginger kitten sitting in warm afternoon light, one paw on a
// ball of yarn, a butterfly drifting past. Warmth first: huge glossy eyes,
// pink nose, blush, soft light. Craft second: layered fur tones, a soft
// shadow, bokeh and a vignette so the picture reads as finished, not flat.
// ---------------------------------------------------------------------------

// Warm vertical gradient background.
const bgTop = [255, 222, 168];
const bgMid = [255, 233, 200];
const bgBot = [255, 205, 158];
for (let y = 0; y < H; y++) {
  const t = y / H;
  const c = t < 0.55 ? lerpColor(bgTop, bgMid, t / 0.55) : lerpColor(bgMid, bgBot, (t - 0.55) / 0.45);
  const i0 = y * W * 3;
  for (let x = 0; x < W; x++) {
    const i = i0 + x * 3;
    buf[i] = c[0];
    buf[i + 1] = c[1];
    buf[i + 2] = c[2];
  }
}

// Sun glow, top left.
softDisc(185, 150, 280, [255, 250, 225], 0.55);
softDisc(185, 150, 130, [255, 252, 240], 0.5);

// Dreamy bokeh dots, seeded so they never move between runs.
const bokehColors = [WHITE, [255, 214, 224], [255, 226, 150], [255, 190, 170]];
for (let i = 0; i < 16; i++) {
  const bx = 40 + rand() * 944;
  const by = 40 + rand() * 560;
  const br = 12 + rand() * 34;
  softDisc(bx, by, br, bokehColors[i % bokehColors.length], 0.10 + rand() * 0.14);
}

// Soft ground shadow.
softDisc(512, 892, 330, [120, 70, 30], 0.16);
ellipse(512, 890, 300, 42, [120, 70, 30], 0.14);

// Tail curling out to the right: one smooth quadratic curve, stamped as a
// chain of discs so it has no joints, with two darker bands across it.
// Drawn before the body so its base tucks behind the kitten.
{
  const p0 = [660, 810];
  const pc = [884, 852];
  const p1 = [846, 684];
  const N = 48;
  const pts = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const mt = 1 - t;
    pts.push([
      mt * mt * p0[0] + 2 * mt * t * pc[0] + t * t * p1[0],
      mt * mt * p0[1] + 2 * mt * t * pc[1] + t * t * p1[1],
    ]);
  }
  for (const [x, y] of pts) disc(x, y, 23, ORANGE, 1);
  // Bands across the tail at two points along the curve.
  for (const ti of [Math.floor(N * 0.45), Math.floor(N * 0.72)]) {
    const [x, y] = pts[ti];
    const [nx, ny] = pts[Math.min(N, ti + 2)];
    const [px, py] = pts[Math.max(0, ti - 2)];
    const tx = nx - px;
    const ty = ny - py;
    const tl = Math.hypot(tx, ty) || 1;
    const ux = -ty / tl;
    const uy = tx / tl;
    thickLine(
      [
        [x - ux * 21, y - uy * 21],
        [x + ux * 21, y + uy * 21],
      ],
      16,
      ORANGE_DARK,
      0.85,
    );
  }
  disc(p1[0], p1[1], 23, ORANGE, 1); // rounded tail tip
}

// Body: sitting kitten, chest forward.
ellipse(512, 742, 205, 148, ORANGE, 1);
ellipse(512, 772, 132, 96, CREAM, 1); // pale belly
ellipse(512, 648, 112, 72, CREAM, 1); // chest fluff

// Back paw peeking out on the right.
ellipse(648, 848, 56, 30, CREAM, 1);

// Ball of yarn, bottom right, with wound strands.
disc(724, 852, 62, YARN, 1);
thickLine([[672, 820], [700, 852], [742, 872], [778, 852]], 7, YARN_DARK, 0.9);
thickLine([[668, 868], [706, 838], [748, 822], [782, 838]], 7, YARN_DARK, 0.9);
thickLine([[690, 896], [724, 868], [762, 884]], 7, YARN_DARK, 0.9);
disc(700, 826, 12, [255, 255, 255], 0.45); // yarn highlight
// Loose strand trailing from the ball toward the kitten's paw.
thickLine(
  [
    [668, 872],
    [620, 892],
    [580, 884],
  ],
  6,
  YARN_DARK,
  0.9,
);

// Front paws, toes tucked together.
ellipse(446, 852, 62, 34, CREAM, 1);
ellipse(584, 852, 62, 34, CREAM, 1);
for (const px of [432, 458]) thickLine([[px, 838], [px, 872]], 4, [214, 164, 110], 0.6);
for (const px of [570, 596]) thickLine([[px, 838], [px, 872]], 4, [214, 164, 110], 0.6);

// Head.
disc(512, 430, 205, ORANGE, 1);
// Cheek fluff.
ellipse(330, 470, 52, 40, ORANGE, 1);
ellipse(694, 470, 52, 40, ORANGE, 1);

// Ears, drawn after the head so they stand proud of it, with pink inners.
// (They are drawn here, not before the head, or the head disc swallows
// all but their tips.)
poly(
  [
    [322, 320],
    [438, 168],
    [408, 340],
  ],
  ORANGE,
  1,
);
poly(
  [
    [702, 320],
    [586, 168],
    [616, 340],
  ],
  ORANGE,
  1,
);
poly(
  [
    [356, 306],
    [424, 200],
    [398, 322],
  ],
  PINK_SOFT,
  1,
);
poly(
  [
    [668, 306],
    [600, 200],
    [626, 322],
  ],
  PINK_SOFT,
  1,
);

// Forehead tabby stripes, fanning out.
thickLine([[470, 252], [478, 302]], 14, ORANGE_DARK, 0.8);
thickLine([[512, 244], [512, 296]], 14, ORANGE_DARK, 0.8);
thickLine([[554, 252], [546, 302]], 14, ORANGE_DARK, 0.8);

// Pale muzzle.
ellipse(512, 542, 106, 62, [255, 241, 214], 1);

// Eyes: huge, glossy, amber — the warmth of the whole picture.
function eye(cx, cy) {
  disc(cx, cy, 54, WHITE, 1);
  disc(cx, cy, 40, [232, 163, 61], 1); // amber iris
  // Iris shading: a darker rim and a warm lower half.
  thickLine(
    [
      [cx - 34, cy - 18],
      [cx - 24, cy - 30],
      [cx, cy - 34],
      [cx + 24, cy - 30],
      [cx + 34, cy - 18],
    ],
    6,
    [170, 105, 25],
    0.7,
  );
  disc(cx, cy, 20, [43, 28, 18], 1); // pupil
  disc(cx - 13, cy - 14, 13, WHITE, 1); // big catchlight
  disc(cx + 11, cy + 12, 5, WHITE, 0.9); // small catchlight
  // Upper lash line, a soft arc above the eye.
  thickLine(
    [
      [cx - 44, cy - 42],
      [cx - 22, cy - 56],
      [cx, cy - 58],
      [cx + 22, cy - 56],
      [cx + 44, cy - 42],
    ],
    8,
    [176, 106, 30],
    0.75,
  );
}
eye(428, 425);
eye(596, 425);

// Blush cheeks.
softDisc(372, 508, 36, PINK, 0.38);
softDisc(652, 508, 36, PINK, 0.38);

// Nose: a tiny pink triangle with a highlight.
poly(
  [
    [492, 512],
    [532, 512],
    [512, 538],
  ],
  PINK,
  1,
);
disc(504, 518, 5, [255, 255, 255], 0.7);

// Mouth: a small "w" under the nose.
thickLine(
  [
    [512, 540],
    [500, 554],
    [488, 552],
  ],
  5,
  BROWN,
  0.7,
);
thickLine(
  [
    [512, 540],
    [524, 554],
    [536, 552],
  ],
  5,
  BROWN,
  0.7,
);

// Whiskers, three a side, fanning from the muzzle.
for (const [x1, y1, x2, y2] of [
  [418, 522, 296, 498],
  [418, 538, 300, 546],
  [418, 554, 312, 588],
]) {
  thickLine([[x1, y1], [x2, y2]], 3, [138, 90, 43], 0.55);
}
for (const [x1, y1, x2, y2] of [
  [606, 522, 728, 498],
  [606, 538, 724, 546],
  [606, 554, 712, 588],
]) {
  thickLine([[x1, y1], [x2, y2]], 3, [138, 90, 43], 0.55);
}

// Fur texture: short seeded strokes hugging the head's outer edge and the
// body's sides only — never across the face, where they read as scratches.
for (let i = 0; i < 90; i++) {
  const a = rand() * Math.PI * 2;
  const rr = 178 + rand() * 26;
  const fx = 512 + Math.cos(a) * rr;
  const fy = 430 + Math.sin(a) * rr;
  if (fy < 250 || fy > 610) continue;
  const ang = a + Math.PI / 2 + (rand() - 0.5) * 0.6;
  const len = 6 + rand() * 8;
  thickLine(
    [
      [fx, fy],
      [fx + Math.cos(ang) * len, fy + Math.sin(ang) * len],
    ],
    3,
    ORANGE_DEEP,
    0.14,
  );
}
for (let i = 0; i < 60; i++) {
  const fx = 330 + rand() * 364;
  const fy = 640 + rand() * 200;
  if (fx > 390 && fx < 634) continue; // keep strokes off the pale belly
  const ang = (rand() - 0.5) * 1.2;
  const len = 7 + rand() * 9;
  thickLine(
    [
      [fx, fy],
      [fx + Math.cos(ang) * len, fy + Math.sin(ang) * len],
    ],
    3,
    ORANGE_DEEP,
    0.15,
  );
}

// A small butterfly drifting past the kitten's ear — the fresh idea.
ellipse(800, 224, 26, 34, [242, 160, 181], 1);
ellipse(834, 224, 26, 34, [242, 160, 181], 1);
ellipse(802, 256, 18, 24, [247, 196, 208], 1);
ellipse(832, 256, 18, 24, [247, 196, 208], 1);
thickLine([[817, 218], [817, 262]], 7, [90, 58, 40], 1);
thickLine([[812, 218], [800, 196]], 3, [90, 58, 40], 0.9);
thickLine([[822, 218], [834, 196]], 3, [90, 58, 40], 0.9);
disc(800, 196, 4, [90, 58, 40], 1);
disc(834, 196, 4, [90, 58, 40], 1);

// One tiny pink heart floating near the butterfly.
function heart(cx, cy, s, color, alpha) {
  disc(cx - s * 0.45, cy - s * 0.2, s * 0.5, color, alpha);
  disc(cx + s * 0.45, cy - s * 0.2, s * 0.5, color, alpha);
  poly(
    [
      [cx - s * 0.9, cy - s * 0.05],
      [cx + s * 0.9, cy - s * 0.05],
      [cx, cy + s],
    ],
    color,
    alpha,
  );
}
heart(712, 176, 22, PINK, 0.85);

// ---------------------------------------------------------------------------
// Downsample 2x2 to 1024x1024, with a gentle vignette so the kitten sits in
// warm light at the centre of the frame.
// ---------------------------------------------------------------------------
const out = Buffer.alloc(SIZE * SIZE * 3);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let dy = 0; dy < SS; dy++) {
      for (let dx = 0; dx < SS; dx++) {
        const i = (((y * SS + dy) * W + (x * SS + dx)) * 3);
        r += buf[i];
        g += buf[i + 1];
        b += buf[i + 2];
      }
    }
    const dxn = (x - SIZE / 2) / (SIZE / 2);
    const dyn = (y - SIZE / 2) / (SIZE / 2);
    const dist = Math.sqrt(dxn * dxn + dyn * dyn);
    const vig = 1 - 0.15 * smooth(0.62, 1.05, dist);
    const o = (y * SIZE + x) * 3;
    out[o] = Math.round((r / 4) * vig);
    out[o + 1] = Math.round((g / 4) * vig);
    out[o + 2] = Math.round((b / 4) * vig);
  }
}

// ---------------------------------------------------------------------------
// Minimal PNG encoder: raw scanlines (filter 0), zlib deflate, CRC32.
// ---------------------------------------------------------------------------
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // colour type 2 = truecolour RGB
ihdr[10] = 0; // compression
ihdr[11] = 0; // filter
ihdr[12] = 0; // interlace

const raw = Buffer.alloc(SIZE * (1 + SIZE * 3));
for (let y = 0; y < SIZE; y++) {
  raw[y * (1 + SIZE * 3)] = 0; // filter: none
  out.copy(raw, y * (1 + SIZE * 3) + 1, y * SIZE * 3, (y + 1) * SIZE * 3);
}

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

// ---------------------------------------------------------------------------
// Write the entry. The output directory is created if needed and never
// deleted; the gate caps the file at 1 MiB, so refuse to finish oversize.
// ---------------------------------------------------------------------------
mkdirSync(outputDir, { recursive: true });
writeFileSync(outputPath, png);
if (png.length > 1048576) {
  console.error(`entry.png is ${png.length} bytes, over the 1 MiB gate`);
  process.exit(1);
}
console.log(`wrote ${outputPath} (${png.length} bytes, ${SIZE}x${SIZE})`);
