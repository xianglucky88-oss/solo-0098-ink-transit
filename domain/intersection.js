const PARAM_EPS = 1e-9;
const CROSS_EPS = 1e-7;
const LENGTH_EPS = 1e-9;

const sign = n => Math.abs(n) < PARAM_EPS ? 0 : Math.sign(n);
const direction = (a, b, p) => sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
function covers(a, b, p) { return p.every((value, i) => value >= Math.min(a[i], b[i]) - 1e-8 && value <= Math.max(a[i], b[i]) + 1e-8); }
export function intersects([a, b], [c, d]) {
    const u = direction(a, b, c), v = direction(a, b, d), w = direction(c, d, a), z = direction(c, d, b);
    return u * v < 0 && w * z < 0 || u === 0 && covers(a, b, c) || v === 0 && covers(a, b, d) || w === 0 && covers(c, d, a) || z === 0 && covers(c, d, b);
}

const clamp01 = value => Math.min(1, Math.max(0, value));
const addScaled = (a, delta, t) => [a[0] + delta[0] * t, a[1] + delta[1] * t];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const subtract = (a, b) => [a[0] - b[0], a[1] - b[1]];

function parameterOnSegment(a, delta, lengthSquared, point) {
    return clamp01(dot(subtract(point, a), delta) / lengthSquared);
}

/**
 * Returns the exact geometric contact(s) of two positive straight segments.
 * A crossing is one check; a collinear positive-length redraw returns the two
 * overlap endpoints. Parameters are always measured along each listed segment.
 */
export function segmentContact(first, second) {
    const [a, b] = first, [c, d] = second;
    const r = subtract(b, a), s = subtract(d, c), q = subtract(c, a);
    const rr = dot(r, r), ss = dot(s, s);
    if (rr <= LENGTH_EPS * LENGTH_EPS || ss <= LENGTH_EPS * LENGTH_EPS)
        return null;

    const denominator = cross(r, s);
    if (Math.abs(denominator) > CROSS_EPS) {
        const t = cross(q, s) / denominator;
        const u = cross(q, r) / denominator;
        if (t >= -PARAM_EPS && t <= 1 + PARAM_EPS && u >= -PARAM_EPS && u <= 1 + PARAM_EPS) {
            const aU = clamp01(t), bU = clamp01(u);
            return {
                kind: 'point',
                checks: [{ point: addScaled(a, r, aU), aU, bU }],
            };
        }
        return null;
    }

    // Parallel segments only interact when they are collinear.
    if (Math.abs(cross(q, r)) > CROSS_EPS)
        return null;

    const tC = dot(q, r) / rr;
    const tD = dot(subtract(d, a), r) / rr;
    const lo = Math.max(0, Math.min(tC, tD));
    const hi = Math.min(1, Math.max(tC, tD));
    if (hi < lo - PARAM_EPS)
        return null;

    const aLo = clamp01(lo), aHi = clamp01(hi);
    const pLo = addScaled(a, r, aLo), pHi = addScaled(a, r, aHi);
    const overlapLength = Math.hypot(pHi[0] - pLo[0], pHi[1] - pLo[1]);

    if (overlapLength <= LENGTH_EPS) {
        const point = pLo;
        return {
            kind: 'point',
            checks: [{ point, aU: aLo, bU: parameterOnSegment(c, s, ss, point) }],
        };
    }

    const bLo = parameterOnSegment(c, s, ss, pLo);
    const bHi = parameterOnSegment(c, s, ss, pHi);
    return {
        kind: 'overlap',
        checks: [
            { point: pLo, aU: aLo, bU: bLo },
            { point: pHi, aU: aHi, bU: bHi },
        ],
    };
}
