// Finds where taps gather. Distances are in units of the image's shorter side, so results don't
// depend on screen size. `size` is the image size in those units: { w, h }, the smaller being 1.
//
// A tap is { nx, ny, order, student }.

export const imageSize = (width, height) => {
  const shorter = Math.min(width, height);
  return { w: width / shorter, h: height / shorter };
};

export const distance = (a, b, size) => Math.hypot((a.nx - b.nx) * size.w, (a.ny - b.ny) * size.h);
export const countStudents = taps => new Set(taps.map(t => t.student)).size;

// Each tap adds a soft bump of height 1, so a value of 5 means about five taps at that spot.
export function density(taps, size, sigma) {
  const cell = sigma / 4;
  const cols = Math.max(1, Math.ceil(size.w / cell)), rows = Math.max(1, Math.ceil(size.h / cell));
  const values = new Float32Array(cols * rows);
  const reach = Math.ceil(3 * sigma / cell);
  for (const { nx, ny } of taps) {
    const x = nx * cols - 0.5, y = ny * rows - 0.5;
    const x0 = Math.max(0, Math.floor(x - reach)), x1 = Math.min(cols - 1, Math.ceil(x + reach));
    const y0 = Math.max(0, Math.floor(y - reach)), y1 = Math.min(rows - 1, Math.ceil(y + reach));
    for (let r = y0; r <= y1; r++) {
      for (let c = x0; c <= x1; c++) {
        values[r * cols + c] += Math.exp(-((c - x) ** 2 + (r - y) ** 2) / 32); // 2 × (sigma / cell)²
      }
    }
  }
  return { values, cols, rows };
}

const AREA_SIGMA = 0.06;
const MAX_AREAS = 8;

// Groups taps that share a peak in the density. Unlike an average, this never points at an empty
// spot between two groups. An area needs taps from at least two students.
export function findAreas(taps, size) {
  const { values, cols, rows } = density(taps, size, AREA_SIGMA);
  const cellOf = t => Math.min(rows - 1, Math.floor(t.ny * rows)) * cols + Math.min(cols - 1, Math.floor(t.nx * cols));

  const climb = start => {
    for (let at = start; ;) {
      const r = Math.floor(at / cols), c = at % cols;
      let best = at;
      for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++) {
        for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) {
          if (values[y * cols + x] > values[best]) best = y * cols + x;
        }
      }
      if (best === at) return at;
      at = best;
    }
  };

  const groups = new Map(); // peak cell → taps
  for (const tap of taps) {
    const peak = climb(cellOf(tap));
    groups.set(peak, [...(groups.get(peak) ?? []), tap]);
  }

  // Join neighbouring peaks with no real dip between them, strongest first
  const peaks = [...groups.keys()].sort((a, b) => values[b] - values[a]);
  const at = p => ({ nx: (p % cols + 0.5) / cols, ny: (Math.floor(p / cols) + 0.5) / rows });
  const joined = [];
  for (const peak of peaks) {
    const home = joined.find(other => {
      const a = at(peak), b = at(other);
      if (distance(a, b, size) > 3 * AREA_SIGMA) return false;
      for (let i = 1; i < 12; i++) {
        const between = { nx: a.nx + (b.nx - a.nx) * i / 12, ny: a.ny + (b.ny - a.ny) * i / 12 };
        if (values[cellOf(between)] < 0.8 * values[peak]) return false;
      }
      return true;
    });
    if (home === undefined) joined.push(peak);
    else groups.get(home).push(...groups.get(peak));
  }

  const total = countStudents(taps);
  const areas = joined.map(peak => {
    const members = groups.get(peak);
    const mean = axis => members.reduce((sum, t) => sum + t[axis], 0) / members.length;
    const centre = { nx: mean('nx'), ny: mean('ny') };
    const spread = members.map(t => distance(t, centre, size)).sort((a, b) => a - b)[Math.floor((members.length - 1) * 0.85)];
    const students = countStudents(members);
    return { ...centre, radius: Math.max(0.05, spread + 0.025), taps: members, students, share: students / total };
  })
    .filter(a => a.students >= 2)
    .sort((a, b) => b.students - a.students || b.taps.length - a.taps.length)
    .slice(0, MAX_AREAS)
    .map((area, i) => ({ ...area, label: String.fromCharCode(65 + i) }));

  return { areas, outside: taps.length - areas.reduce((sum, a) => sum + a.taps.length, 0) };
}
