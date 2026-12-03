export function xml(value) {
    return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
}
export function svg(width, height, body, label) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${xml(label)}">${body}</svg>`;
}
export function line(x1, y1, x2, y2, color, width = 1) {
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}"/>`;
}
export function circle(x, y, r, color) { return `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`; }
export function text(x, y, value, color = 'currentColor') { return `<text x="${x}" y="${y}" fill="${color}">${xml(value)}</text>`; }
export function polyline(points, color, width = 1) {
    return `<polyline points="${points.map(point => point.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;
}
