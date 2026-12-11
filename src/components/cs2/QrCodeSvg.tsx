"use client";

import React, { useMemo } from "react";

// Compact pure-TypeScript Version 4-L (33x33) Byte-mode QR code generator (no external CDN or packages)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen: number): number[] {
  let poly = [1];
  for (let i = 0; i < ecLen; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data: number[], ecLen: number): number[] {
  const gen = rsGeneratorPoly(ecLen);
  const msg = [...data, ...new Array(ecLen).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const coef = msg[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        msg[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return msg.slice(data.length);
}

// Version 4-L capacity = 78 bytes data + 20 EC codewords -> 100 total codewords (33x33 modules)
function buildQrMatrix(text: string): boolean[][] {
  const size = 33;
  const grid: Array<Array<boolean | null>> = Array.from({ length: size }, () =>
    new Array(size).fill(null)
  );
  const reserved: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));

  const setModule = (r: number, c: number, val: boolean, lock = true) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      grid[r][c] = val;
      if (lock) reserved[r][c] = true;
    }
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const val =
          inside &&
          (dr === 0 ||
            dr === 6 ||
            dc === 0 ||
            dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setModule(r, c, val);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Version 4 alignment pattern at (26, 26)
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const val =
        Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
      setModule(26 + dr, 26 + dc, val);
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setModule(6, i, i % 2 === 0);
    setModule(i, 6, i % 2 === 0);
  }

  // Dark module + reserve format info strips
  setModule(size - 8, 8, true);
  for (let i = 0; i < 9; i += 1) {
    if (!reserved[8][i]) setModule(8, i, false);
    if (!reserved[i][8]) setModule(i, 8, false);
  }
  for (let i = 0; i < 8; i += 1) {
    if (!reserved[8][size - 1 - i]) setModule(8, size - 1 - i, false);
    if (!reserved[size - 1 - i][8]) setModule(size - 1 - i, 8, false);
  }

  // Encode payload bytes (up to 78 bytes for Version 4-L)
  const rawBytes = Array.from(new TextEncoder().encode(text)).slice(0, 76);
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let b = len - 1; b >= 0; b -= 1) bits.push((val >> b) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(rawBytes.length, 8);
  for (const byte of rawBytes) pushBits(byte, 8);

  const dataCapBits = 80 * 8;
  const term = Math.min(4, dataCapBits - bits.length);
  for (let i = 0; i < term; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | (bits[i + j] || 0);
    codewords.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < 80) {
    codewords.push(padBytes[padIdx % 2]);
    padIdx += 1;
  }

  const ec = rsComputeEc(codewords, 20);
  const finalBits: number[] = [];
  for (const cw of [...codewords, ...ec]) {
    for (let b = 7; b >= 0; b -= 1) finalBits.push((cw >> b) & 1);
  }

  // Place data bits zigzag with mask 0 ((r + c) % 2 === 0)
  let bitIdx = 0;
  let dirUp = true;
  for (let c = size - 1; c > 0; c -= 2) {
    if (c === 6) c -= 1;
    for (let step = 0; step < size; step += 1) {
      const r = dirUp ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const col = c - dc;
        if (!reserved[r][col]) {
          const bit = bitIdx < finalBits.length ? finalBits[bitIdx++] : 0;
          const masked = (r + col) % 2 === 0 ? bit ^ 1 : bit;
          grid[r][col] = Boolean(masked);
        }
      }
    }
    dirUp = !dirUp;
  }

  // Format information for ECC L (01) + Mask 0 (000) -> 0x77C4 (MSB first)
  const formatBits = [1, 1, 1, 0, 1, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0];
  const coords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const coords2 = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  for (let i = 0; i < 15; i += 1) {
    const val = formatBits[i] === 1;
    grid[coords1[i][0]][coords1[i][1]] = val;
    grid[coords2[i][0]][coords2[i][1]] = val;
  }

  return grid.map((row) => row.map((cell) => Boolean(cell)));
}

export const QrCodeSvg: React.FC<{ value: string; size?: number }> = ({ value, size = 136 }) => {
  const matrix = useMemo(() => buildQrMatrix(value), [value]);
  const dim = matrix.length;
  const quiet = 2;
  const total = dim + quiet * 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label="Enrollment QR code"
      className="rounded-xl bg-white p-1.5 shadow-sm border"
      style={{ borderColor: "var(--cs-border-subtle)" }}
    >
      <rect width={total} height={total} fill="#FFFFFF" />
      {matrix.map((row, r) =>
        row.map((on, c) =>
          on ? (
            <rect key={`${r}-${c}`} x={c + quiet} y={r + quiet} width={1} height={1} fill="#0F172A" />
          ) : null
        )
      )}
    </svg>
  );
};
