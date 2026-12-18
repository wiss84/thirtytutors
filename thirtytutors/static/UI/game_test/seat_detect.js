// Finding where a person sits on a piece of furniture from its geometry. All positions are world
// coordinates (meters, y up); `positions` is a flat x, y, z array and `indices` a triangle list.

const UPWARD = 0.8;        // a triangle faces up when its normal's y is above this
const HEIGHT_STEP = 0.015; // meters; step of the search for the seat's height
const SEAT_LOW = 0.3;      // meters above the floor: the lowest and highest seat looked at
const SEAT_HIGH = 0.7;
const SEAT_BAND = 0.03;    // meters around the seat's height that count as seat
const BACK_RISE = 0.12;    // meters above the seat from where a chair's backrest counts
const BENCH_LINK = 0.12;   // meters; seat surfaces closer together than this belong to one bench
const BENCH_MIN_LENGTH = 0.8; // meters; a shorter seat surface is not a bench
const BENCH_MIN_OFFSET = 0.05; // meters; a bench closer than this to the middle of its structure has no front

// The triangles as {x, y, z (their centre), area, up (faces up), pa, pb, pc (index of each corner in positions)}.
function triangleCentres(positions, indices) {
  const all = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const twice = Math.hypot(nx, ny, nz);
    if (twice < 1e-12) continue;
    all.push({
      x: (positions[a] + positions[b] + positions[c]) / 3,
      y: (positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3,
      z: (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3,
      area: twice / 2,
      up: Math.abs(ny) / twice > UPWARD,
      pa: a,
      pb: b,
      pc: c,
    });
  }
  return all;
}

function heightRange(positions) {
  let low = Infinity;
  let high = -Infinity;
  for (let i = 1; i < positions.length; i += 3) {
    low = Math.min(low, positions[i]);
    high = Math.max(high, positions[i]);
  }
  return [low, high];
}

// Area-weighted centre (x, z) of triangles.
function centreOf(tris) {
  let area = 0;
  let x = 0;
  let z = 0;
  for (const t of tris) {
    area += t.area;
    x += t.x * t.area;
    z += t.z * t.area;
  }
  return area > 0 ? { x: x / area, z: z / area } : null;
}

// The extent of the triangles' corners along the unit direction (dx, dz): [low, high].
function extentAlong(tris, positions, dx, dz) {
  let low = Infinity;
  let high = -Infinity;
  for (const t of tris) {
    for (const p of [t.pa, t.pb, t.pc]) {
      const along = positions[p] * dx + positions[p + 2] * dz;
      low = Math.min(low, along);
      high = Math.max(high, along);
    }
  }
  return [low, high];
}

function seatShape(tris, positions, centre, front) {
  const side = { x: -front.z, z: front.x };
  const [fLow, fHigh] = extentAlong(tris, positions, front.x, front.z);
  const [sLow, sHigh] = extentAlong(tris, positions, side.x, side.z);
  return { depth: fHigh - fLow, width: sHigh - sLow, frontEdge: fHigh - (centre.x * front.x + centre.z * front.z) };
}

// The height (y) of the seat of a piece of furniture: the level between SEAT_LOW and SEAT_HIGH above the floor that
// has the most upward-facing surface; null when there is none.
function seatHeight(tris, floorY) {
  const bins = new Map();
  for (const t of tris) {
    const above = t.y - floorY;
    if (!t.up || above < SEAT_LOW || above > SEAT_HIGH) continue;
    const k = Math.round(above / HEIGHT_STEP);
    bins.set(k, (bins.get(k) || 0) + t.area);
  }
  let bestK = null;
  let bestArea = 0;
  for (const [k, area] of bins) {
    const sum = area + (bins.get(k - 1) || 0) + (bins.get(k + 1) || 0);
    if (sum > bestArea) {
      bestArea = sum;
      bestK = k;
    }
  }
  if (bestK === null) return null;
  const near = tris.filter((t) => t.up && Math.abs(t.y - floorY - bestK * HEIGHT_STEP) <= HEIGHT_STEP * 1.5);
  return near.reduce((s, t) => s + t.y * t.area, 0) / near.reduce((s, t) => s + t.area, 0);
}

/**
 * A chair: a seat the person sits on with a backrest behind it. Returns
 * {floorY, topY, centre: {x, z}, front: {x, z}, width, depth, frontEdge, backTop: {x, y, z}} where
 * topY is the seat's height, frontEdge how far the seat's front edge lies in front of its centre,
 * and backTop the top of the backrest (where a hand rests); null if no seat is found or there is
 * no backrest to tell the front by.
 */
export function detectChair(positions, indices) {
  const tris = triangleCentres(positions, indices);
  const [floorY, topOfAll] = heightRange(positions);
  const topY = seatHeight(tris, floorY);
  if (topY === null) return null;
  const seat = tris.filter((t) => t.up && Math.abs(t.y - topY) <= SEAT_BAND);
  const centre = centreOf(seat);
  const back = centreOf(tris.filter((t) => t.y > topY + BACK_RISE));
  if (!centre || !back) return null;
  const bx = back.x - centre.x;
  const bz = back.z - centre.z;
  const length = Math.hypot(bx, bz);
  if (length < 0.04) return null;
  const front = { x: -bx / length, z: -bz / length };
  const crown = centreOf(tris.filter((t) => t.y > topOfAll - 0.08));
  return {
    floorY,
    topY,
    centre,
    front,
    ...seatShape(seat, positions, centre, front),
    backTop: { x: crown.x, y: topOfAll, z: crown.z },
  };
}

/**
 * A cushion that is the seat itself (a sofa's seat cushion): the seat is its top surface. The front
 * is the direction away from the nearest of `backPoints` (the [x, z] centres of the sofa's back
 * cushions), or, with `toward`, the direction toward the nearest of them (a bench that faces a piano).
 * Returns the same as detectChair without `backTop`; null if it finds no top.
 */
export function detectCushion(positions, indices, backPoints, toward = false) {
  const tris = triangleCentres(positions, indices);
  const [floorY, topOfAll] = heightRange(positions);
  const seat = tris.filter((t) => t.up && Math.abs(t.y - topOfAll) <= SEAT_BAND);
  const centre = centreOf(seat);
  if (!centre || backPoints.length === 0) return null;
  let nearest = backPoints[0];
  for (const p of backPoints) {
    if (Math.hypot(p[0] - centre.x, p[1] - centre.z) < Math.hypot(nearest[0] - centre.x, nearest[1] - centre.z)) nearest = p;
  }
  const sign = toward ? -1 : 1;
  const dx = (centre.x - nearest[0]) * sign;
  const dz = (centre.z - nearest[1]) * sign;
  const length = Math.hypot(dx, dz);
  if (length < 0.02) return null;
  const front = { x: dx / length, z: dz / length };
  return { floorY, topY: topOfAll, centre, front, ...seatShape(seat, positions, centre, front) };
}

// Points (x, z) that cover a triangle about `spacing` meters apart, added to `out`.
function sampleTriangle(positions, t, spacing, out) {
  const ax = positions[t.pa];
  const az = positions[t.pa + 2];
  const bx = positions[t.pb];
  const bz = positions[t.pb + 2];
  const cx = positions[t.pc];
  const cz = positions[t.pc + 2];
  const longest = Math.max(Math.hypot(bx - ax, bz - az), Math.hypot(cx - bx, cz - bz), Math.hypot(ax - cx, az - cz));
  const steps = Math.max(1, Math.ceil(longest / spacing));
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps - i; j++) {
      const u = i / steps;
      const v = j / steps;
      const w = 1 - u - v;
      out.push([w * ax + u * bx + v * cx, w * az + u * bz + v * cz]);
    }
  }
}

// Groups points that are within a grid cell of each other (also diagonally) into clusters.
function clusterPoints(points, cell) {
  const cells = new Map();
  for (const p of points) {
    const key = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(p);
  }
  const seen = new Set();
  const clusters = [];
  for (const start of cells.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack = [start];
    const members = [];
    while (stack.length > 0) {
      const key = stack.pop();
      for (const p of cells.get(key)) members.push(p);
      const [ix, iz] = key.split(',').map(Number);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const next = `${ix + dx},${iz + dz}`;
          if (cells.has(next) && !seen.has(next)) {
            seen.add(next);
            stack.push(next);
          }
        }
      }
    }
    clusters.push(members);
  }
  return clusters;
}

/**
 * Benches that are part of a larger structure (a gazebo with a picnic table): the rows of seat surface at the
 * seat height. Each bench is divided into `perBench` seats along its length, and every seat faces across the
 * bench toward the middle of the structure. Returns {floorY, topY, seats: [{centre: {x, z}, front: {x, z}, width,
 * depth, bench}]} (`bench` numbers the bench a seat is on; `width` is the length of bench one seat takes, `depth`
 * its depth); null if the structure has no bench.
 */
export function detectBenches(positions, indices, perBench) {
  const tris = triangleCentres(positions, indices);
  const [floorY] = heightRange(positions);
  const topY = seatHeight(tris, floorY);
  if (topY === null) return null;
  const points = [];
  for (const t of tris) {
    if (t.up && Math.abs(t.y - topY) <= SEAT_BAND) sampleTriangle(positions, t, BENCH_LINK / 2, points);
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]);
    maxX = Math.max(maxX, positions[i]);
    minZ = Math.min(minZ, positions[i + 2]);
    maxZ = Math.max(maxZ, positions[i + 2]);
  }
  const middle = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };

  const seats = [];
  let bench = 0;
  for (const members of clusterPoints(points, BENCH_LINK)) {
    let meanX = 0;
    let meanZ = 0;
    for (const p of members) {
      meanX += p[0];
      meanZ += p[1];
    }
    meanX /= members.length;
    meanZ /= members.length;
    let sxx = 0;
    let szz = 0;
    let sxz = 0;
    for (const p of members) {
      sxx += (p[0] - meanX) ** 2;
      szz += (p[1] - meanZ) ** 2;
      sxz += (p[0] - meanX) * (p[1] - meanZ);
    }
    const angle = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    const along = { x: Math.cos(angle), z: Math.sin(angle) };
    const across = { x: -along.z, z: along.x };
    let uLow = Infinity;
    let uHigh = -Infinity;
    let vLow = Infinity;
    let vHigh = -Infinity;
    for (const p of members) {
      const u = p[0] * along.x + p[1] * along.z;
      const v = p[0] * across.x + p[1] * across.z;
      uLow = Math.min(uLow, u);
      uHigh = Math.max(uHigh, u);
      vLow = Math.min(vLow, v);
      vHigh = Math.max(vHigh, v);
    }
    const length = uHigh - uLow;
    const depth = vHigh - vLow;
    if (length < BENCH_MIN_LENGTH || length < depth) continue;
    const vMid = (vLow + vHigh) / 2;
    const towardMiddle = (middle.x * across.x + middle.z * across.z) - vMid;
    if (Math.abs(towardMiddle) < BENCH_MIN_OFFSET) continue;
    const sign = towardMiddle > 0 ? 1 : -1;
    const front = { x: across.x * sign, z: across.z * sign };
    for (let i = 0; i < perBench; i++) {
      const u = uLow + (length * (i + 0.5)) / perBench;
      seats.push({
        centre: { x: along.x * u + across.x * vMid, z: along.z * u + across.z * vMid },
        front,
        width: length / perBench,
        depth,
        bench,
      });
    }
    bench += 1;
  }
  return seats.length > 0 ? { floorY, topY, seats } : null;
}
