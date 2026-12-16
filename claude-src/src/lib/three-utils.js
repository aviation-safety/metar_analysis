import * as THREE from 'three';
export { THREE };

export function textSprite(text, { color = '#00e5ff', size = 28, bg = null, scale = 0.012 } = {}) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), font = `600 ${size}px ui-monospace,Menlo,monospace`;
  x.font = font; const wd = Math.ceil(x.measureText(text).width) + 16; c.width = wd; c.height = size + 14;
  x.font = font; x.textBaseline = 'middle'; if (bg) { x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height); }
  x.fillStyle = color; x.fillText(text, 8, c.height / 2 + 1);
  const tex = new THREE.CanvasTexture(c); tex.minFilter = THREE.LinearFilter;
  const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
  m.scale.set(c.width * scale, c.height * scale, 1); m.renderOrder = 10; m.userData.set = (t, col) => { x.clearRect(0, 0, c.width, c.height); x.fillStyle = col || color; x.font = font; x.fillText(t, 8, c.height / 2 + 1); tex.needsUpdate = true; };
  return m;
}
export function softTexture(size = 128, stops = [[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,.45)'], [1, 'rgba(255,255,255,0)']]) {
  const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d'), g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => g.addColorStop(o, col)); x.fillStyle = g; x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); return t;
}
export function cloudTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  let s = 12345; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 14; i++) { const px = 64 + (r() - 0.5) * 50, py = 64 + (r() - 0.5) * 36, rr = 16 + r() * 22; const g = x.createRadialGradient(px, py, 0, px, py, rr); g.addColorStop(0, 'rgba(255,255,255,.5)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(px - rr, py - rr, rr * 2, rr * 2); }
  return new THREE.CanvasTexture(c);
}
export function dispose(obj) {
  obj.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.map?.dispose(); m.dispose(); }); } });
}
export const tempColor = (t, a = 1) => { // 한랭 → 청 · 중간 → 시안 · 온난 → 앰버
  const k = Math.max(0, Math.min(1, (t + 10) / 40)); const c = new THREE.Color();
  if (k < 0.5) c.set('#2d6bff').lerp(new THREE.Color('#00e5ff'), k * 2); else c.set('#00e5ff').lerp(new THREE.Color('#ffb300'), (k - 0.5) * 2);
  return [c.r, c.g, c.b, a];
};
