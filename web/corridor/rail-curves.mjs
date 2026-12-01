// A tangent cubic has linear x and y(t) = start + rise * (3t² - 2t³).
function height(line, x) {
  const [a, y, b, z] = line,
    t = (x - a) / (b - a);
  return y + (z - y) * t * t * (3 - 2 * t);
}
function slope([a, y, b, z], x) {
  const t = (x - a) / (b - a);
  return ((6 * (z - y)) / (b - a)) * t * (1 - t);
}

// Intersections between cubic rails, including tangent touches and overlaps.
// A common rail endpoint is a permissible meeting. A contact in the middle
// of either rail would indicate a junction absent from the physical graph.
export function railConflict(u, v) {
  const lo = Math.max(u[0], v[0]),
    hi = Math.min(u[2], v[2]);
  if (hi < lo || Math.min(u[1], u[3]) > Math.max(v[1], v[3]) || Math.min(v[1], v[3]) > Math.max(u[1], u[3]))
    return false;
  const tol = 1e-7;
  const diff = (t) => height(u, lo + (hi - lo) * t) - height(v, lo + (hi - lo) * t);
  const shared = (x) => (x === u[0] || x === u[2]) && (x === v[0] || x === v[2]);
  if (hi === lo) return Math.abs(diff(0)) < tol && !shared(lo);
  const derivative = (t) => slope(u, lo + (hi - lo) * t) - slope(v, lo + (hi - lo) * t);
  const c = derivative(0),
    mid = derivative(0.5),
    end = derivative(1);
  const a = 2 * (end + c - 2 * mid),
    b = end - c - a;
  const roots = [];
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) roots.push(-c / b);
  } else if (b * b >= 4 * a * c) {
    const d = Math.sqrt(b * b - 4 * a * c);
    roots.push((-b - d) / (2 * a), (-b + d) / (2 * a));
  }
  const extrema = roots.filter((t) => t > 1e-8 && t < 1 - 1e-8).map(diff);
  const values = [diff(0), ...extrema, diff(0.5), diff(1)];
  return (
    (Math.min(...values) < -tol && Math.max(...values) > tol) ||
    values.every((v) => Math.abs(v) < tol) ||
    extrema.some((v) => Math.abs(v) < tol) ||
    (Math.abs(values[0]) < tol && !shared(lo)) ||
    (Math.abs(values.at(-1)) < tol && !shared(hi))
  );
}

// Every rail uses the same smooth, increasing horizontal projection between
// successive track endpoints. Zooming can never move one curve across another.
export function curvedProjection(knots, project) {
  const xs = knots.map(project);
  const secants = knots.slice(1).map((x, i) => (xs[i + 1] - xs[i]) / (x - knots[i]));
  const tangents = xs.map((_, i) => {
    if (i === 0) return secants[0];
    if (i === xs.length - 1) return secants[i - 1];
    const a = secants[i - 1],
      b = secants[i];
    return (2 * a * b) / (a + b);
  });
  const indices = new Map(knots.map((x, i) => [x, i]));
  return function path(x1, y1, x2, y2) {
    let d = 'M ' + xs[indices.get(x1)] + ' ' + y1;
    const run = x2 - x1,
      rise = y2 - y1;
    for (let i = indices.get(x1); i < indices.get(x2); i++) {
      const h = (knots[i + 1] - knots[i]) / 3;
      const a = (knots[i] - x1) / run,
        b = (knots[i + 1] - x1) / run;
      const ya = y1 + rise * a * a * (3 - 2 * a),
        yb = y1 + rise * b * b * (3 - 2 * b);
      d +=
        ' C ' +
        (xs[i] + h * tangents[i]) +
        ' ' +
        (ya + (6 * rise * a * (1 - a) * h) / run) +
        ' ' +
        (xs[i + 1] - h * tangents[i + 1]) +
        ' ' +
        (yb - (6 * rise * b * (1 - b) * h) / run) +
        ' ' +
        xs[i + 1] +
        ' ' +
        yb;
    }
    return d;
  };
}

// Prefer a single cubic in display coordinates. Only overlapping turnouts
// whose order would change under zoom need the common horizontal projection.
export function turnoutPaths(rails) {
  const roads = rails.filter((r) => r.road && r.x2 > r.x1).sort((a, b) => a.x1 - b.x1);
  const knots = [...new Set(roads.flatMap((r) => [r.x1, r.x2]))].sort((a, b) => a - b);
  const adjacent = new Map(),
    pairs = [];
  for (const [i, a] of roads.entries()) {
    for (let j = i + 1; j < roads.length && roads[j].x1 < a.x2; j++) {
      const b = roads[j];
      if (
        !(a.curve || b.curve) ||
        Math.max(a.y1, a.y2) < Math.min(b.y1, b.y2) ||
        Math.max(b.y1, b.y2) < Math.min(a.y1, a.y2)
      )
        continue;
      pairs.push([a, b]);
      if (!a.curve || !b.curve) continue;
      for (const [first, second] of [
        [a, b],
        [b, a],
      ]) {
        if (!adjacent.has(first)) adjacent.set(first, []);
        adjacent.get(first).push(second);
      }
    }
  }
  return function at(project) {
    const mapped = new Map(roads.map((r) => [r, [project(r.x1), r.y1, project(r.x2), r.y2]]));
    const warped = new Set();
    for (const [a, b] of pairs) {
      if (!railConflict(mapped.get(a), mapped.get(b))) continue;
      if (a.curve) warped.add(a);
      if (b.curve) warped.add(b);
    }
    for (const r of warped) for (const neighbour of adjacent.get(r) ?? []) warped.add(neighbour);
    const common = warped.size && curvedProjection(knots, project);
    return function path(rail) {
      if (warped.has(rail)) return common(rail.x1, rail.y1, rail.x2, rail.y2);
      const [a, y, b, z] = mapped.get(rail),
        run = (b - a) / 3;
      return 'M ' + a + ' ' + y + ' C ' + (a + run) + ' ' + y + ' ' + (b - run) + ' ' + z + ' ' + b + ' ' + z;
    };
  };
}
