import { density, imageSize } from '/analysis.js';

const COLORS = [null, '#ff6b6b', '#4ecdc4', '#ffe66d'];

function glow(ctx, x, y, r, stops) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = gradient; ctx.fill();
}

function label(ctx, text, x, y, color, size) {
  ctx.fillStyle = color;
  ctx.font = `bold ${size}px "DM Mono", monospace`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

export function drawDots(ctx, W, H, points) {
  for (const p of points) {
    const x = p.nx * W, y = p.ny * H, color = COLORS[p.order];
    glow(ctx, x, y, 28, [[0, color + '44'], [1, color + '00']]);
    ctx.beginPath(); ctx.arc(x, y, 14, 0, Math.PI * 2);
    ctx.fillStyle = color + 'aa'; ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
    label(ctx, p.order, x, y, '#000', 14);
  }
}

// Dark to light, so more looks always reads as brighter. Same colours as .ramp in style.css.
const HEAT = ['#5c0f1e', '#b3261e', '#f26a1b', '#ffb52e', '#fff3b0']
  .map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
const HEAT_SIGMA = 0.045;
const HEAT_MIN_PEAK = 3; // until taps gather, a lone tap stays dark instead of looking like a hotspot

export function drawHeatmap(ctx, W, H, taps) {
  if (!taps.length) return;
  const { values, cols, rows } = density(taps, imageSize(W, H), HEAT_SIGMA);
  const peak = values.reduce((a, b) => Math.max(a, b), HEAT_MIN_PEAK);
  const pixels = new ImageData(cols, rows);
  values.forEach((value, i) => {
    const t = value / peak;
    const at = t * (HEAT.length - 1), low = Math.min(HEAT.length - 2, Math.floor(at));
    for (let c = 0; c < 3; c++) pixels.data[i * 4 + c] = HEAT[low][c] + (HEAT[low + 1][c] - HEAT[low][c]) * (at - low);
    pixels.data[i * 4 + 3] = 215 * Math.min(1, t / 0.2); // let the picture show through
  });
  const small = document.createElement('canvas');
  small.width = cols; small.height = rows;
  small.getContext('2d').putImageData(pixels, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, W, H);
}

// White with a dark edge, so it shows on any picture
function ring(ctx, x, y, r, { color = '#fff', width = 3 } = {}) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(0,0,0,.65)'; ctx.lineWidth = width + 3; ctx.stroke();
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}

export function drawSelection(ctx, W, H, spot, radius) {
  ring(ctx, spot.nx * W, spot.ny * H, radius * Math.min(W, H), { width: 2 });
}

export function drawAreas(ctx, W, H, taps, areas, { order, selected }) {
  for (const p of taps) {
    ctx.beginPath(); ctx.arc(p.nx * W, p.ny * H, 4, 0, Math.PI * 2);
    ctx.fillStyle = COLORS[p.order]; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1; ctx.stroke();
  }
  const color = COLORS[order] ?? '#fff';
  const circles = areas.map(a => ({ area: a, x: a.nx * W, y: a.ny * H, r: a.radius * Math.min(W, H) }));
  for (const { area, x, y, r } of circles) ring(ctx, x, y, r, { color, width: area === selected ? 6 : 3 });

  // Labels go last, each on the side of its circle with the most room
  ctx.font = '600 16px "DM Sans", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const placed = [];
  const h = 28;
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + h, b.y + h) - Math.max(a.y, b.y));
  for (const { area, x, y, r } of circles) {
    const text = `${area.label}  ${percent(area.share)}`;
    const w = ctx.measureText(text).width + 20;
    const box = [[x - w / 2, y - r - h - 2], [x - w / 2, y + r + 2], [x + r + 4, y - h / 2], [x - r - w - 4, y - h / 2]]
      .map(([bx, by]) => ({ x: Math.max(4, Math.min(W - w - 4, bx)), y: Math.max(4, Math.min(H - h - 4, by)), w }))
      .map(b => ({ ...b, cost: placed.reduce((sum, p) => sum + overlap(b, p), 0) }))
      .reduce((best, b) => (b.cost < best.cost ? b : best));
    placed.push(box);
    ctx.beginPath(); ctx.roundRect(box.x, box.y, w, h, 6);
    ctx.fillStyle = area === selected ? '#fff' : 'rgba(15,15,15,.9)'; ctx.fill();
    ctx.fillStyle = area === selected ? '#111' : '#fff';
    ctx.fillText(text, box.x + w / 2, box.y + h / 2 + 1);
  }
}

export const percent = share => Math.round(share * 100) + '%';

// Keeps the canvas matched to the image at any size, sharp on high-resolution screens.
export function overlay(img, canvas, draw) {
  function redraw() {
    const W = img.offsetWidth, H = img.offsetHeight;
    if (!W || !H) return;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * scale);
    canvas.height = Math.round(H * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    draw(ctx, W, H);
  }
  new ResizeObserver(redraw).observe(img);
  return redraw;
}
