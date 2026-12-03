export function release(crossings, path, strokes, ready) {
    const overlap = strokes.filter(s => crossings.get(path.id).has(s.id) && s.dryAt > ready);
    return { blocking: overlap.map(s => s.id), releaseAt: overlap.reduce((last, s) => Math.max(last, s.dryAt), ready) };
}
