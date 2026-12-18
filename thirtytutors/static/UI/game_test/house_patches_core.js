// Plain geometry for the surface patches of the placement mode (no three.js): the frame of a plane, the texture
// mapping that continues the texture of a picked triangle, the run of collinear open edges, and the overlap test
// of two flat rectangles. Vectors are arrays [x, y, z].

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);

export function normalize(a) {
  const l = length(a);
  return l < 1e-12 ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * The axes of a patch drawn on a plane with the given normal: u to the right, v up the plane, n towards the viewer,
 * with u x v = n. On a wall v is the world up direction; on a floor or ceiling v points along -z.
 */
export function planeFrame(normal) {
  const n = normalize(normal);
  const up = Math.abs(n[1]) > 0.9 ? [0, 0, -1] : [0, 1, 0];
  const v = normalize(sub(up, mul(n, dot(up, n))));
  const u = normalize(cross(v, n));
  return { u, v, n };
}

/**
 * The texture mapping of a triangle, extended over its whole plane: uvAt(map, point) gives the texture
 * coordinates a point of the plane (or beside it: the part along the normal is ignored) would have if the triangle's
 * texture continued. Null when the triangle or its coordinates have no area.
 */
export function uvMapOf(p0, p1, p2, uv0, uv1, uv2) {
  const e1 = sub(p1, p0);
  const e2 = sub(p2, p0);
  const d1 = [uv1[0] - uv0[0], uv1[1] - uv0[1]];
  const d2 = [uv2[0] - uv0[0], uv2[1] - uv0[1]];
  const gram = dot(e1, e1) * dot(e2, e2) - dot(e1, e2) ** 2;
  if (gram < 1e-14 || Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) < 1e-12) return null;
  return { p0: [...p0], e1, e2, uv0: [...uv0], d1, d2 };
}

export function uvAt(map, point) {
  const d = sub(point, map.p0);
  const a = dot(map.e1, map.e1);
  const b = dot(map.e1, map.e2);
  const c = dot(map.e2, map.e2);
  const det = a * c - b * b;
  const r1 = dot(map.e1, d);
  const r2 = dot(map.e2, d);
  const s = (c * r1 - b * r2) / det;
  const t = (a * r2 - b * r1) / det;
  return [map.uv0[0] + s * map.d1[0] + t * map.d2[0], map.uv0[1] + s * map.d1[1] + t * map.d2[1]];
}

/**
 * The rectangle a drag draws on a plane: two corner points (3D, on or near the plane) in the plane's frame.
 * Returns { position, width, height } where position is the middle of the rectangle's bottom edge, or null when it
 * is smaller than `minSize` metres in either direction.
 */
export function rectangleOf(origin, frame, pointA, pointB, minSize = 0.01) {
  const a1 = dot(sub(pointA, origin), frame.u);
  const b1 = dot(sub(pointA, origin), frame.v);
  const a2 = dot(sub(pointB, origin), frame.u);
  const b2 = dot(sub(pointB, origin), frame.v);
  const width = Math.abs(a2 - a1);
  const height = Math.abs(b2 - b1);
  if (width < minSize || height < minSize) return null;
  const position = add(add(origin, mul(frame.u, (a1 + a2) / 2)), mul(frame.v, Math.min(b1, b2)));
  return { position, width, height };
}

/** The four corners of a patch, in the order that faces the viewer (bottom left, bottom right, top right, top left). */
export function cornersOf(position, frame, width, height) {
  const left = mul(frame.u, -width / 2);
  const right = mul(frame.u, width / 2);
  const up = mul(frame.v, height);
  return [add(position, left), add(position, right), add(add(position, right), up), add(add(position, left), up)];
}

/**
 * The open edges (segments: x1, y1, z1, x2, y2, z2 per edge) that continue the edge number `index` in a straight line.
 * Returns { from, to } the two ends of the whole run, or null.
 */
export function collinearRun(segments, index, cosine = 0.999) {
  const count = segments.length / 6;
  if (index < 0 || index >= count) return null;
  const point = (i, end) => [segments[i * 6 + end * 3], segments[i * 6 + end * 3 + 1], segments[i * 6 + end * 3 + 2]];
  const key = (p) => `${p[0].toFixed(4)},${p[1].toFixed(4)},${p[2].toFixed(4)}`;
  const byPoint = new Map();
  for (let i = 0; i < count; i++) {
    for (const end of [0, 1]) {
      const k = key(point(i, end));
      if (!byPoint.has(k)) byPoint.set(k, []);
      byPoint.get(k).push(i);
    }
  }
  const origin = point(index, 0);
  const direction = normalize(sub(point(index, 1), origin));
  if (length(direction) === 0) return null;
  const seen = new Set([index]);
  const stack = [index];
  let low = 0;
  let high = dot(sub(point(index, 1), origin), direction);
  while (stack.length) {
    const i = stack.pop();
    for (const end of [0, 1]) {
      for (const other of byPoint.get(key(point(i, end))) || []) {
        if (seen.has(other)) continue;
        const a = point(other, 0);
        const b = point(other, 1);
        if (Math.abs(dot(normalize(sub(b, a)), direction)) < cosine) continue;
        const offAxis = length(sub(sub(a, origin), mul(direction, dot(sub(a, origin), direction))));
        if (offAxis > 0.01) continue;
        seen.add(other);
        stack.push(other);
        for (const p of [a, b]) {
          const t = dot(sub(p, origin), direction);
          low = Math.min(low, t);
          high = Math.max(high, t);
        }
      }
    }
  }
  return { from: add(origin, mul(direction, low)), to: add(origin, mul(direction, high)) };
}

/** Whether two convex quads in a plane (arrays of four [x, y]) overlap by more than `tolerance`; touching edges do not. */
export function quadsOverlap(p, q, tolerance = 0.002) {
  for (const poly of [p, q]) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const axis = [b[1] - a[1], a[0] - b[0]];
      const l = Math.hypot(axis[0], axis[1]);
      if (l < 1e-12) continue;
      axis[0] /= l;
      axis[1] /= l;
      const project = (shape) => {
        const values = shape.map((s) => s[0] * axis[0] + s[1] * axis[1]);
        return [Math.min(...values), Math.max(...values)];
      };
      const [minP, maxP] = project(p);
      const [minQ, maxQ] = project(q);
      if (Math.max(minQ - maxP, minP - maxQ) >= -tolerance) return false;
    }
  }
  return true;
}
