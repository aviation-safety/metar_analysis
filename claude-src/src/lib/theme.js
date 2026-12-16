export const C = { bg: '#070b12', cy: '#00e5ff', am: '#ffb300', rd: '#ff3b5c', tx: '#b7c9d6', dim: '#5d7384' };
export const LAYER_COL = ['#00e5ff', '#4aa8ff', '#9a8cff', '#d6a8ff'];
export const FONT = '11px "JetBrains Mono","SF Mono",ui-monospace,Menlo,monospace';
export const mix = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
export const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
export function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r());
