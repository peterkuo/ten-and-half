import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

function inDiamond(x, y) {
  return Math.abs(x) * 1.15 + Math.abs(y) * 0.92 < 0.72;
}

function inHeart(x, y) {
  const sx = x * 1.42;
  const sy = -y * 1.42 + 0.08;
  const a = sx * sx + sy * sy - 0.58;
  return (a * a * a - sx * sx * sy * sy * sy * 1.05) < 0;
}

// Geometric "10.5" badge inside bottom gold pill
function inBadge105(u, v) {
  const oy = (v - 0.76) / 0.048;
  if (oy < -1 || oy > 1) return false;
  // "1" around 0.365
  const x1 = (u - 0.365) / 0.028;
  if (x1 > -0.22 && x1 < 0.28) return true;
  if (x1 > -0.62 && x1 < 0.28 && oy < -0.62) return true;
  if (x1 > -0.62 && x1 < 0.65 && oy > 0.62) return true;
  // "0" around 0.445
  const x0 = (u - 0.445) / 0.036;
  const r0 = Math.hypot(x0, oy * 0.92);
  if (r0 <= 1.0 && r0 >= 0.48) return true;
  // "." around 0.515
  const xd = (u - 0.515) / 0.015;
  if (Math.hypot(xd, (oy - 0.72) * 0.85) < 0.92) return true;
  // "5" around 0.59
  const x5 = (u - 0.59) / 0.038;
  const top5 = oy < -0.62 && x5 > -0.88 && x5 < 0.88;
  const left5 = oy > -1 && oy < 0.05 && x5 > -0.88 && x5 < -0.45;
  const mid5 = oy > -0.18 && oy < 0.20 && x5 > -0.88 && x5 < 0.88;
  const right5 = oy > -0.05 && oy < 1.0 && x5 > 0.45 && x5 < 0.88;
  const bot5 = oy > 0.62 && x5 > -0.88 && x5 < 0.88;
  return top5 || left5 || mid5 || right5 || bot5;
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x2c, 0x52, 0x43];
  const bgDark = [0x1b, 0x34, 0x2a];
  const ivory = [0xfb, 0xf9, 0xf4];
  const linen = [0xed, 0xe7, 0xda];
  const border = [0xc9, 0xc0, 0xae];
  const crimson = [0xb8, 0x32, 0x27];
  const gold = [0xe5, 0xb8, 0x55];
  const goldDark = [0x28, 0x40, 0x35];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.62,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.62,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.62
          ];
          const arcD = Math.hypot(u - 0.5, (v - 0.14) / 0.92);
          if (Math.abs(arcD - 0.66) < 0.015) col = [col[0] + 22, col[1] + 26, col[2] + 16];

          // Left tilted card (10♦)
          const [lx, ly] = rot(u, v, 0.39, 0.45, -14);
          const dL = roundedRect(lx, ly, 0.39, 0.45, 0.19, 0.27, 0.036);
          if (dL < 0) {
            col = dL > -0.011 ? border : linen;
            if (inDiamond((lx - 0.39) / 0.13, (ly - 0.45) / 0.13)) col = [0x1e, 0x62, 0xa8];
            if (inDiamond((lx - 0.275) / 0.05, (ly - 0.275) / 0.05)) col = [0x1e, 0x62, 0xa8];
          }

          // Right tilted card (K♥ = 0.5 pt)
          const [rx, ry] = rot(u, v, 0.59, 0.43, 13);
          const dSh = roundedRect(rx - 0.014, ry - 0.018, 0.59, 0.43, 0.19, 0.27, 0.036);
          if (dSh < 0 && roundedRect(rx, ry, 0.59, 0.43, 0.19, 0.27, 0.036) >= 0) {
            col = [col[0] * 0.58, col[1] * 0.58, col[2] * 0.58];
          }
          const dR = roundedRect(rx, ry, 0.59, 0.43, 0.19, 0.27, 0.036);
          if (dR < 0) {
            col = dR > -0.011 ? border : ivory;
            if (inHeart((rx - 0.59) / 0.14, (ry - 0.44) / 0.14)) col = crimson;
            if (inHeart((rx - 0.475) / 0.052, (ry - 0.26) / 0.052)) col = crimson;
          }

          // Gold "10.5" chip badge
          const bd = roundedRect(u, v, 0.5, 0.76, 0.22, 0.10, 0.085);
          if (bd < 0) {
            if (bd > -0.012) col = [0x1c, 0x26, 0x21];
            else if (bd > -0.025) col = gold;
            else col = goldDark;
            if (inBadge105(u, v)) col = gold;
          }

          rAcc += Math.min(255, Math.max(0, col[0]));
          gAcc += Math.min(255, Math.max(0, col[1]));
          bAcc += Math.min(255, Math.max(0, col[2]));
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated ten-and-half icons: 180, 192, 512');
