export function number(value, places = 2) { return Number.isFinite(value) ? Number(value.toFixed(places)) : '—'; }
export function jsonFile(name, data, label = '下载 JSON') {
    return { name: `${name}.json`, body: JSON.stringify(data, null, 2), type: 'application/json', label };
}
export function svgFile(name, source, label = '下载 SVG') {
    return { name: `${name}.svg`, body: source, type: 'image/svg+xml', label };
}
