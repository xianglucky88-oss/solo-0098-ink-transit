export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const segments = points => points.slice(1).map((p, i) => [points[i], p]);
export const length = points => segments(points).reduce((sum, [a, b]) => sum + distance(a, b), 0);
