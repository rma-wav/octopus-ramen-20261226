// "Eight Arms, One Ramen Pot" — a focused octopus chef running a whole
// ramen kitchen at once, drawn entirely from code. Hand-written rasterizer
// (ellipses, polygons, capsules, tapered curved arms, 2x supersampling)
// plus a PNG encoder on node:zlib. Deterministic, offline, no assets,
// no fonts, no text in the picture.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const S = 1024;          // final image is S x S
const SS = 2;            // supersampling factor
const W = S * SS;
const buf = new Float32Array(W * W * 3);

type RGB = [number, number, number];
const C = (hex: string): RGB => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

// Paint one supersampled pixel with alpha compositing.
function px(x: number, y: number, col: RGB, alpha = 1): void {
  if (x < 0 || y < 0 || x >= W || y >= W) return;
  const i = (y * W + x) * 3;
  buf[i] += (col[0] - buf[i]) * alpha;
  buf[i + 1] += (col[1] - buf[i + 1]) * alpha;
  buf[i + 2] += (col[2] - buf[i + 2]) * alpha;
}

// Iterate a bounding box in final-image coordinates.
function box(
  x0: number, y0: number, x1: number, y1: number,
  fn: (x: number, y: number) => void,
): void {
  const ix0 = Math.max(0, Math.floor(x0 * SS));
  const iy0 = Math.max(0, Math.floor(y0 * SS));
  const ix1 = Math.min(W - 1, Math.ceil(x1 * SS));
  const iy1 = Math.min(W - 1, Math.ceil(y1 * SS));
  for (let iy = iy0; iy <= iy1; iy++)
    for (let ix = ix0; ix <= ix1; ix++) fn(ix / SS, iy / SS);
}

function ellipse(
  cx: number, cy: number, rx: number, ry: number,
  col: RGB, alpha = 1, rot = 0,
): void {
  const r = Math.max(rx, ry);
  const cs = Math.cos(-rot), sn = Math.sin(-rot);
  box(cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const u = (dx * cs - dy * sn) / rx;
    const v = (dx * sn + dy * cs) / ry;
    if (u * u + v * v <= 1)
      px(Math.round(x * SS), Math.round(y * SS), col, alpha);
  });
}

function polygon(pts: [number, number][], col: RGB, alpha = 1): void {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  box(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), (x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
        inside = !inside;
    }
    if (inside) px(Math.round(x * SS), Math.round(y * SS), col, alpha);
  });
}

// Thick line segment (capsule) — the workhorse for arms, chopsticks, steam.
function capsule(
  x0: number, y0: number, x1: number, y1: number,
  width: number, col: RGB, alpha = 1,
): void {
  const r = width / 2;
  const dx = x1 - x0, dy = y1 - y0;
  const len2 = dx * dx + dy * dy || 1;
  box(
    Math.min(x0, x1) - r, Math.min(y0, y1) - r,
    Math.max(x0, x1) + r, Math.max(y0, y1) + r,
    (x, y) => {
      let t = ((x - x0) * dx + (y - y0) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const ex = x - (x0 + dx * t), ey = y - (y0 + dy * t);
      if (ex * ex + ey * ey <= r * r)
        px(Math.round(x * SS), Math.round(y * SS), col, alpha);
    },
  );
}

// Smooth curve through points (Catmull-Rom), returned as dense samples.
function curve(pts: [number, number][], steps = 60): [number, number][] {
  const out: [number, number][] = [];
  const p = [pts[0], ...pts, pts[pts.length - 1]];
  for (let i = 1; i < p.length - 2; i++) {
    for (let s = 0; s < steps / (p.length - 3); s++) {
      const t = s / (steps / (p.length - 3));
      const t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((k) =>
        0.5 * (2 * p[i][k] + (-p[i - 1][k] + p[i + 1][k]) * t +
          (2 * p[i - 1][k] - 5 * p[i][k] + 4 * p[i + 1][k] - p[i + 2][k]) * t2 +
          (-p[i - 1][k] + 3 * p[i][k] - 3 * p[i + 1][k] + p[i + 2][k]) * t3),
      ) as [number, number]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// A tapered octopus arm: dark outline pass, coral body, pale suckers.
const ARM = C("#e85d4a"), ARM_DARK = C("#8f2f26"), ARM_LITE = C("#ff8a6b");
const SUCKER = C("#ffd9c4");
function arm(pts: [number, number][], w0 = 74, w1 = 34): [number, number] {
  const path = curve(pts, 90);
  for (const [grow, col] of [[13, ARM_DARK], [0, ARM]] as [number, RGB][]) {
    for (let i = 0; i < path.length - 1; i++) {
      const t = i / (path.length - 1);
      capsule(
        path[i][0], path[i][1], path[i + 1][0], path[i + 1][1],
        w0 + (w1 - w0) * t + grow, col,
      );
    }
  }
  // Highlight stripe along the top edge of the arm.
  for (let i = 4; i < path.length - 6; i += 2) {
    const t = i / (path.length - 1);
    const w = (w0 + (w1 - w0) * t) / 2;
    ellipse(path[i][0], path[i][1] - w * 0.45, w * 0.55, w * 0.3, ARM_LITE, 0.5);
  }
  // Suckers marching toward the tip.
  for (let i = 10; i < path.length - 2; i += 9) {
    const t = i / (path.length - 1);
    const w = (w0 + (w1 - w0) * t) / 2;
    ellipse(path[i][0], path[i][1] + w * 0.35, w * 0.34, w * 0.26, SUCKER, 0.9);
  }
  return path[path.length - 1];
}

// ---- palette -------------------------------------------------------------
const INK = C("#2b1712"), CREAM = C("#fff3e0"), PAPER = C("#fff8ec");
const WOOD = C("#8a5632"), WOOD_D = C("#5f3a20"), WOOD_L = C("#b57e4c");
const STEEL = C("#c9d2d8"), STEEL_D = C("#7e8b94");
const BROTH = C("#e8a33d"), NOODLE = C("#ffd98a"), GREEN = C("#5da653");
const RED = C("#c93b2e"), GOLD = C("#f2b63c");

// Wavy steam ribbon rising from (x, y).
function steam(x: number, y: number, h = 110, alpha = 0.3): void {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 6; i++)
    pts.push([x + Math.sin(i * 1.7) * 16, y - (h * i) / 6]);
  const path = curve(pts, 60);
  for (let i = 0; i < path.length - 1; i++)
    capsule(path[i][0], path[i][1], path[i + 1][0], path[i + 1][1],
      11 - i * 0.09, CREAM, alpha * (1 - i / path.length) + 0.08);
}

// A ramen bowl seen from the front: foot, curved body, broth surface,
// noodle swirl, green onions, half egg and chashu slices on top.
function bowl(cx: number, cy: number, r: number, body = RED): void {
  ellipse(cx, cy + r * 0.62, r * 0.42, r * 0.16, INK, 0.25); // shadow
  polygon( // body: half-disc approximated by a fan of points
    Array.from({ length: 25 }, (_, i) => {
      const a = (Math.PI * i) / 24;
      return [cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.78] as [number, number];
    }), body);
  ellipse(cx, cy, r, r * 0.3, C("#f7e8d2"));                 // rim
  ellipse(cx, cy, r * 0.88, r * 0.24, BROTH);                // broth
  for (let i = 0; i < 5; i++)                                // noodle swirls
    ellipse(cx - r * 0.45 + i * r * 0.22, cy + Math.sin(i * 2.4) * r * 0.07,
      r * 0.16, r * 0.07, NOODLE, 0.95);
  ellipse(cx + r * 0.42, cy - r * 0.05, r * 0.2, r * 0.13, PAPER);   // egg half
  ellipse(cx + r * 0.42, cy - r * 0.05, r * 0.1, r * 0.07, GOLD);    // yolk
  ellipse(cx - r * 0.5, cy - r * 0.04, r * 0.2, r * 0.12, C("#d98a6a")); // chashu
  ellipse(cx - r * 0.5, cy - r * 0.04, r * 0.1, r * 0.06, C("#f2c4a7"));
  for (let i = 0; i < 7; i++)                                // green onions
    ellipse(cx - r * 0.3 + ((i * 37) % 60) / 60 * r * 0.6,
      cy - r * 0.1 + ((i * 23) % 40) / 40 * r * 0.16, 6, 4, GREEN);
  polygon([[cx - r * 0.34, cy + r * 0.72], [cx + r * 0.34, cy + r * 0.72],
    [cx + r * 0.26, cy + r * 0.9], [cx - r * 0.26, cy + r * 0.9]], body); // foot
}

// ---- background: warm kitchen wall, glow, shelves, lanterns --------------
for (let iy = 0; iy < W; iy++) {
  const t = iy / W;
  const row = mix(C("#3d2c3a"), C("#6e3f2a"), Math.pow(t, 1.4));
  for (let ix = 0; ix < W; ix++) {
    const dx = ix / SS - 512, dy = iy / SS - 400;
    const glow = Math.max(0, 1 - Math.hypot(dx, dy) / 640);
    const col = mix(row, C("#ffb36b"), glow * glow * 0.55);
    const i = (iy * W + ix) * 3;
    buf[i] = col[0]; buf[i + 1] = col[1]; buf[i + 2] = col[2];
  }
}
// Back shelves with jars and stacked bowls (silhouette-soft, low contrast).
for (const sy of [150, 700]) {
  polygon([[36, sy], [300, sy], [300, sy + 16], [36, sy + 16]], WOOD_D, 0.85);
  polygon([[724, sy], [988, sy], [988, sy + 16], [724, sy + 16]], WOOD_D, 0.85);
}
for (let i = 0; i < 4; i++) {
  ellipse(80 + i * 62, 122, 24, 30, mix(C("#7a4a3a"), CREAM, 0.15), 0.8);
  ellipse(768 + i * 62, 122, 24, 30, mix(C("#4a5a6a"), CREAM, 0.15), 0.8);
  ellipse(84 + i * 64, 682, 30, 17, C("#a8574a"), 0.75);
  ellipse(770 + i * 64, 682, 30, 17, C("#5a7a8a"), 0.75);
}
// Paper lanterns in the top corners.
function lantern(cx: number, cy: number): void {
  capsule(cx, 0, cx, cy - 58, 5, INK);
  ellipse(cx, cy, 58, 66, C("#ff9d4d"));
  ellipse(cx, cy, 58, 66, C("#ffd9a0"), 0.35);
  for (const k of [-0.62, -0.3, 0, 0.3, 0.62])
    ellipse(cx + k * 58, cy, 5, 62 * Math.sqrt(1 - k * k), C("#d96f2e"), 0.8);
  ellipse(cx, cy - 62, 20, 9, INK);
  ellipse(cx, cy + 62, 20, 9, INK);
  capsule(cx, cy + 68, cx, cy + 96, 5, RED);
}
lantern(108, 128);
lantern(916, 128);

// ---- counter --------------------------------------------------------------
polygon([[0, 838], [1024, 838], [1024, 1024], [0, 1024]], WOOD);
polygon([[0, 838], [1024, 838], [1024, 872], [0, 872]], WOOD_L);
for (let i = 0; i < 9; i++)
  capsule(60 + i * 118, 890, 60 + i * 118, 1024, 5, WOOD_D, 0.55);
capsule(0, 838, 1024, 838, 7, WOOD_D);

// ---- the eight arms, each with its own job --------------------------------
// Bases ring the body; tips fan out so all eight read at thumbnail size.
// 1. Upper-left: stirring the big stock pot.
arm([[366, 458], [228, 452], [104, 548], [128, 676]], 72, 32);
// 2. Left: lifting noodles high on chopsticks.
arm([[348, 548], [238, 520], [168, 452], [172, 402]], 70, 30);
// 3. Lower-left: blowtorching chashu.
arm([[356, 626], [302, 716], [302, 792], [324, 814]], 70, 32);
// 4. Bottom-left: wiping the counter.
arm([[408, 678], [356, 818], [452, 884], [532, 872]], 68, 34);
// 5. Upper-right: holding a whole egg.
arm([[650, 462], [774, 428], [850, 348], [834, 298]], 72, 32);
// 6. Right: taking the order ticket off the rail.
arm([[676, 548], [792, 528], [862, 470], [884, 420]], 70, 30);
// 7. Lower-right: serving a finished bowl.
arm([[668, 626], [772, 656], [826, 628], [844, 596]], 70, 34);
// 8. Bottom-right: ringing the service bell.
arm([[618, 678], [682, 796], [722, 844], [756, 812]], 68, 34);

// ---- props, one per arm ---------------------------------------------------
// 1. Stock pot + ladle (stirring).
ellipse(196, 848, 118, 20, INK, 0.3);
polygon([[92, 726], [300, 726], [282, 850], [110, 850]], STEEL);
polygon([[92, 726], [150, 726], [142, 850], [110, 850]], STEEL_D, 0.7);
ellipse(196, 726, 104, 30, STEEL_D);
ellipse(196, 724, 92, 24, BROTH);
for (let i = 0; i < 6; i++)
  ellipse(140 + i * 24, 720 + Math.sin(i * 2.1) * 7, 13, 5, NOODLE, 0.9);
capsule(128, 676, 214, 744, 13, WOOD_D);            // ladle handle in the grip
ellipse(220, 750, 22, 13, STEEL_D);                 // ladle cup in the broth
steam(150, 700, 120);
steam(238, 706, 95, 0.45);

// 2. Noodles lifted on chopsticks over a waiting bowl.
polygon([[164, 612], [180, 612], [186, 838], [158, 838]], WOOD_D); // stand
bowl(172, 556, 82, C("#2e5f7a"));
for (let i = 0; i < 9; i++) {                        // dangling noodle strands
  const x = 132 + i * 10;
  const path = curve([[x, 414], [x + Math.sin(i * 1.9) * 9, 470], [x, 532]], 30);
  for (let j = 0; j < path.length - 1; j++)
    capsule(path[j][0], path[j][1], path[j + 1][0], path[j + 1][1], 6, NOODLE);
}
ellipse(172, 414, 46, 17, NOODLE);                   // noodle bundle
capsule(96, 348, 196, 428, 9, WOOD_D);               // chopsticks
capsule(128, 336, 208, 420, 9, WOOD_D);
steam(120, 528, 80, 0.4);

// 3. Blowtorch searing chashu slices on a plate.
ellipse(392, 862, 82, 17, INK, 0.28);
ellipse(392, 850, 80, 22, PAPER);
ellipse(392, 848, 64, 16, C("#e8dcc8"));
for (const [cx, cy] of [[362, 842], [398, 836], [428, 846]] as const) {
  ellipse(cx, cy, 27, 15, C("#c97a54"));
  ellipse(cx, cy, 15, 8, C("#f2c4a7"));
  ellipse(cx, cy, 6, 4, C("#c97a54"));
}
capsule(318, 812, 340, 826, 26, C("#3a3f4a"));       // torch body in the grip
capsule(340, 826, 354, 834, 15, STEEL_D);            // nozzle
polygon([[346, 820], [414, 838], [348, 848]], C("#ff8a3d"), 0.9);  // flame
polygon([[350, 827], [398, 838], [352, 843]], C("#ffd23d"), 0.95);
polygon([[350, 833], [368, 838], [352, 840]], C("#6ec6ff"), 0.95);
steam(404, 824, 62, 0.35);

// 4. Cloth wiping the counter, with motion swooshes and a shine.
for (const r of [52, 78])
  for (let i = 0; i < 14; i++) {
    const a0 = Math.PI * (1.08 + i * 0.045), a1 = Math.PI * (1.08 + (i + 1) * 0.045);
    capsule(548 + Math.cos(a0) * r, 866 + Math.sin(a0) * r * 0.42,
      548 + Math.cos(a1) * r, 866 + Math.sin(a1) * r * 0.42, 6, CREAM, 0.65);
  }
polygon([[500, 852], [568, 842], [596, 872], [560, 894], [506, 888], [486, 868]],
  C("#3fa7a0"));
polygon([[500, 852], [568, 842], [582, 860], [518, 872]], C("#6fc9c2"));
ellipse(626, 846, 7, 16, CREAM, 0.9);
ellipse(626, 846, 16, 7, CREAM, 0.9);

// 5. Whole egg held high.
ellipse(834, 254, 40, 52, PAPER);
ellipse(820, 234, 14, 22, C("#ffffff"), 0.9);
ellipse(834, 254, 40, 52, C("#e8d9c0"), 0.25);

// 6. Order ticket pulled from the rail (abstract marks, no writing).
capsule(742, 356, 992, 356, 7, STEEL_D);
for (const tx of [778, 958]) {
  polygon([[tx - 26, 362], [tx + 26, 362], [tx + 26, 448], [tx - 26, 448]], PAPER, 0.92);
  ellipse(tx, 386, 13, 9, RED, 0.85);
  capsule(tx - 15, 412, tx + 15, 412, 6, C("#b9a88f"));
  capsule(tx - 15, 430, tx + 8, 430, 6, C("#b9a88f"));
}
polygon([[852, 380], [916, 392], [902, 486], [840, 472]], PAPER); // in the grip
ellipse(878, 412, 15, 10, RED);
capsule(858, 438, 896, 446, 7, C("#b9a88f"));
capsule(856, 456, 888, 463, 7, C("#b9a88f"));
ellipse(884, 386, 10, 10, GOLD);

// 7. Finished bowl being served, steaming.
bowl(850, 552, 90, RED);
steam(818, 512, 92);
steam(882, 516, 76, 0.45);

// 8. Service bell being rung.
ellipse(762, 866, 58, 13, INK, 0.3);
ellipse(762, 852, 54, 34, GOLD);
ellipse(744, 838, 20, 12, C("#ffe3a0"), 0.9);
polygon([[706, 856], [818, 856], [830, 872], [694, 872]], C("#c98f2a"));
capsule(762, 820, 762, 806, 10, STEEL_D);
ellipse(762, 802, 13, 13, RED);
for (const [sx, sy] of [[688, 800], [836, 796]] as const) {
  ellipse(sx, sy, 6, 15, CREAM, 0.95);
  ellipse(sx, sy, 15, 6, CREAM, 0.95);
}

// ---- the chef: head, headband, apron, focused face ------------------------
ellipse(512, 462, 214, 248, ARM_DARK);               // outline
ellipse(512, 458, 202, 236, ARM);                    // mantle
ellipse(452, 356, 82, 96, ARM_LITE, 0.45);          // top light
for (const [sx, sy, sr] of [[372, 520, 17], [652, 500, 21], [614, 606, 14],
  [398, 622, 13]] as const)
  ellipse(sx, sy, sr, sr * 0.78, C("#c94a38"), 0.65); // spots
// Apron over the lower body.
polygon([[428, 618], [596, 618], [622, 842], [402, 842]], PAPER);
polygon([[428, 618], [596, 618], [604, 672], [420, 672]], C("#f0e2cc"));
polygon([[462, 748], [562, 748], [556, 812], [468, 812]], C("#f0e2cc")); // pocket
capsule(462, 748, 562, 748, 6, RED);
capsule(414, 700, 610, 700, 9, RED);
capsule(452, 706, 444, 838, 5, C("#e3d3b8"));
capsule(572, 706, 580, 838, 5, C("#e3d3b8"));
// Cheeks.
ellipse(398, 520, 34, 20, C("#ff9d8a"), 0.8);
ellipse(626, 520, 34, 20, C("#ff9d8a"), 0.8);
// Eyes: wide, locked on the work, brows angled with determination.
for (const ex of [444, 580]) {
  ellipse(ex, 448, 45, 52, PAPER);
  ellipse(ex, 456, 24, 30, INK);
  ellipse(ex - 8, 444, 9, 11, C("#ffffff"));
  ellipse(ex + 9, 468, 5, 6, C("#ffffff"), 0.85);
}
capsule(398, 392, 486, 416, 17, ARM_DARK);           // brows
capsule(626, 392, 538, 416, 17, ARM_DARK);
// Small open mouth, mid-call: "order up!"
ellipse(512, 548, 27, 33, C("#6e211a"));
ellipse(512, 566, 17, 12, C("#e86a5e"));
// Hachimaki headband with a red disc and fluttering knot tails.
polygon([[676, 312], [728, 282], [718, 326], [688, 340]], PAPER);
polygon([[684, 340], [736, 340], [714, 376], [688, 366]], C("#f0e2cc"));
const band: [number, number][] = [];
for (let i = 0; i <= 20; i++) {
  const a = Math.PI * (0.94 - (i / 20) * 0.88);
  band.push([512 + Math.cos(a) * 192, 448 - Math.sin(a) * 172]);
}
const bandPath = curve(band, 80);
for (const [w, col] of [[56, ARM_DARK], [44, PAPER]] as [number, RGB][])
  for (let i = 0; i < bandPath.length - 1; i++)
    capsule(bandPath[i][0], bandPath[i][1], bandPath[i + 1][0],
      bandPath[i + 1][1], w, col);
ellipse(512, 282, 31, 31, RED);
ellipse(501, 271, 10, 10, C("#e86a5e"), 0.9);

// ---- customers: dark silhouettes at the counter ---------------------------
function customer(cx: number, cy: number, r: number, bun: boolean): void {
  const sil = C("#241a2e");
  ellipse(cx, cy + r * 1.25, r * 1.55, r * 0.95, sil);       // shoulders
  ellipse(cx, cy, r, r * 1.08, sil);                          // head
  if (bun) ellipse(cx, cy - r * 1.12, r * 0.42, r * 0.42, sil);
  for (let i = 0; i < 12; i++) {                              // warm rim light
    const a0 = Math.PI * (-0.72 + i * 0.055), a1 = Math.PI * (-0.72 + (i + 1) * 0.055);
    capsule(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r * 1.08,
      cx + Math.cos(a1) * r, cy + Math.sin(a1) * r * 1.08, 6, C("#ffb36b"), 0.8);
  }
}
customer(104, 982, 72, true);
customer(512, 1028, 66, false);
customer(924, 982, 72, false);

// ---- downsample + PNG encode ----------------------------------------------
const raw = Buffer.alloc(S * (S * 3 + 1));
for (let y = 0; y < S; y++) {
  raw[y * (S * 3 + 1)] = 0; // filter: none
  for (let x = 0; x < S; x++) {
    const o = y * (S * 3 + 1) + 1 + x * 3;
    for (let k = 0; k < 3; k++) {
      let sum = 0;
      for (let dy = 0; dy < SS; dy++)
        for (let dx = 0; dx < SS; dx++)
          sum += buf[((y * SS + dy) * W + x * SS + dx) * 3 + k];
      raw[o + k] = Math.max(0, Math.min(255, Math.round(sum / (SS * SS))));
    }
  }
}
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  let crc = 0xffffffff;
  for (const b of body) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([len, body, crcBuf]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0);
ihdr.writeUInt32BE(S, 4);
ihdr[8] = 8;  // bit depth
ihdr[9] = 2;  // truecolor RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
console.log(`wrote ${join(outDir, "entry.png")} (${png.length} bytes, ${S}x${S})`);
