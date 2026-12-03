const EPS = 1e-8;
const sign = n => Math.abs(n) < EPS ? 0 : Math.sign(n);
const direction = (a, b, p) => sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
function covers(a, b, p) { return p.every((value, i) => value >= Math.min(a[i], b[i]) - EPS && value <= Math.max(a[i], b[i]) + EPS); }
export function intersects([a, b], [c, d]) {
    const u = direction(a, b, c), v = direction(a, b, d), w = direction(c, d, a), z = direction(c, d, b);
    return u * v < 0 && w * z < 0 || u === 0 && covers(a, b, c) || v === 0 && covers(a, b, d) || w === 0 && covers(c, d, a) || z === 0 && covers(c, d, b);
}
