export function orientations(stroke) {
    const normal = { points: stroke.points, reversed: false };
    return stroke.reversible ? [normal, { points: stroke.points.slice().reverse(), reversed: true }] : [normal];
}
