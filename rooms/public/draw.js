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

export function drawHeatmap(ctx, W, H, points) {
  const r = Math.min(W, H) * 0.08;
  for (const p of points) {
    const color = COLORS[p.order];
    glow(ctx, p.nx * W, p.ny * H, r, [[0, color + 'aa'], [0.4, color + '44'], [1, color + '00']]);
  }
  for (const p of points) {
    ctx.beginPath(); ctx.arc(p.nx * W, p.ny * H, 4, 0, Math.PI * 2);
    ctx.fillStyle = COLORS[p.order] + 'ee'; ctx.fill();
  }
}

export function drawAverages(ctx, W, H, points) {
  for (const order of [1, 2, 3]) {
    const group = points.filter(p => p.order === order);
    if (!group.length) continue;
    const mean = axis => group.reduce((sum, p) => sum + p[axis], 0) / group.length;
    const x = mean('nx') * W, y = mean('ny') * H, color = COLORS[order];
    glow(ctx, x, y, Math.min(W, H) * 0.12, [[0, color + 'cc'], [0.5, color + '44'], [1, color + '00']]);
    label(ctx, 'AVG ' + order, x, y, color, 13);
  }
}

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
