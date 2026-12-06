import { xml } from '../svg.js';

// 把机时单中的实际成稿与补墨座绘制成 SVG（数学坐标 y 向上，自动适配视口）。
export function inkDraftSvg(record, options = {}) {
    const width = options.width ?? 860;
    const height = options.height ?? 560;
    const pad = 70;
    const items = [];
    for (const s of record.draft?.strokes ?? [])
        items.push(...s.points);
    for (const st of record.draft?.stations ?? [])
        items.push(st.at);
    if (record.origin)
        items.push(record.origin);
    if (!items.length)
        items.push([0, 0], [1, 1]);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of items) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const spanX = Math.max(maxX - minX, 1e-6);
    const spanY = Math.max(maxY - minY, 1e-6);
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
    const offsetX = (width - spanX * scale) / 2 - minX * scale;
    const offsetY = (height - spanY * scale) / 2 + maxY * scale;
    const X = x => offsetX + x * scale;
    const Y = y => offsetY - y * scale;
    const body = [];
    body.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#fbfaf6"/>`);

    // 坐标刻度参考框
    body.push(`<rect x="${pad / 2}" y="${pad / 2}" width="${width - pad}" height="${height - pad}" fill="none" stroke="#e3ded2" stroke-width="1"/>`);

    const penColors = new Map();
    const palette = ['#45556e', '#b74840', '#1b8173', '#8a6d1d', '#7a3e9d', '#2f7d8c'];
    let colorIdx = 0;
    const colorOf = pen => {
        if (!penColors.has(pen))
            penColors.set(pen, palette[colorIdx++ % palette.length]);
        return penColors.get(pen);
    };

    // 起点
    if (record.origin) {
        const [ox, oy] = record.origin;
        body.push(`<rect x="${X(ox) - 5}" y="${Y(oy) - 5}" width="10" height="10" fill="#222" transform="rotate(45 ${X(ox)} ${Y(oy)})"/>`);
        body.push(`<text x="${X(ox) + 10}" y="${Y(oy) + 4}" font-size="15" fill="#222">起点 (${ox},${oy})</text>`);
    }

    // 补墨座
    for (const st of record.draft?.stations ?? []) {
        const [sx, sy] = st.at;
        body.push(`<circle cx="${X(sx)}" cy="${Y(sy)}" r="9" fill="#fff" stroke="#c0392b" stroke-width="2.5"/>`);
        body.push(`<circle cx="${X(sx)}" cy="${Y(sy)}" r="3" fill="#c0392b"/>`);
        const inv = record.stationInventories?.find(i => i.id === st.id);
        const stockText = inv ? `库存余 ${Object.entries(inv.remaining).map(([p, n]) => `${p}:${n}`).join(' ')}` : '';
        body.push(`<text x="${X(sx) + 12}" y="${Y(sy) - 12}" font-size="14" fill="#c0392b">补墨座「${xml(st.id)}」 ${xml(`(${sx},${sy})`)}</text>`);
        if (stockText)
            body.push(`<text x="${X(sx) + 12}" y="${Y(sy) + 22}" font-size="12" fill="#7a3b32">${xml(stockText)}</text>`);
    }

    // 实际成稿笔划（按执行顺序）
    for (const stroke of record.draft?.strokes ?? []) {
        const color = colorOf(stroke.pen);
        const pts = stroke.points.map(p => `${X(p[0]).toFixed(2)},${Y(p[1]).toFixed(2)}`).join(' ');
        body.push(`<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>`);
        const a = stroke.points[0], b = stroke.points[stroke.points.length - 1];
        // 方向箭头（取末段中点指向收笔）
        const prev = stroke.points[stroke.points.length - 2] ?? a;
        const mx = X((prev[0] + b[0]) / 2), my = Y((prev[1] + b[1]) / 2);
        const dx = X(b[0]) - X(prev[0]), dy = Y(b[1]) - Y(prev[1]);
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len;
        const ax = X(b[0]) - ux * 12, ay = Y(b[1]) - uy * 12;
        const px = -uy, py = ux;
        body.push(`<polygon points="${X(b[0])},${Y(b[1])} ${ax + px * 5},${ay + py * 5} ${ax - px * 5},${ay - py * 5}" fill="${color}"/>`);
        const midX = X((a[0] + b[0]) / 2), midY = Y((a[1] + b[1]) / 2);
        body.push(`<text x="${midX + 8}" y="${midY - 8}" font-size="16" font-weight="700" fill="${color}">${xml(stroke.id)}${stroke.direction === 'reverse' ? '（反向）' : ''}</text>`);
        void mx; void my;
    }

    const title = record.status === 'accepted'
        ? `走笔校样 · 实际成稿（完工 ${record.completionText ?? record.completion}s，选画 ${record.optionalSelected ?? 0} 笔）`
        : `退单 · ${record.reasonLabel ?? record.reason}`;
    body.push(`<text x="${width / 2}" y="34" text-anchor="middle" font-size="20" font-weight="700" fill="#1f2933">${xml(title)}</text>`);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${xml(title)}" font-family="system-ui, 'Noto Sans CJK SC', sans-serif">${body.join('')}</svg>`;
}
