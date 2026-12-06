import { svg, circle, xml } from './svg.js';
import { cellKey, fillReview } from './fill.js';

// 铺墨清稿 / 回看快照：实色为已涂格，红虚框为未做整块，圆点为格心，圆圈为起点。
export function fillArt(result, at) {
    const { spec, fill } = result;
    const s = spec.cellSide;
    const review = fillReview(result, at);
    const painted = new Set(review.painted.map(p => cellKey(p.cell)));
    const all = [...spec.marks, spec.start];
    const c0 = Math.min(...all.map(m => m[0])), c1 = Math.max(...all.map(m => m[0]));
    const r0 = Math.min(...all.map(m => m[1])), r1 = Math.max(...all.map(m => m[1]));
    const pad = s * 0.9;
    const width = (c1 - c0 + 1) * s + pad * 2, height = (r1 - r0 + 1) * s + pad * 2;
    const X = c => (c - c0) * s + pad, Y = r => (r - r0) * s + pad;
    const label = (x, y, value) => `<text x="${x}" y="${y}" font-size="${s * 0.3}" fill="#8a8474" text-anchor="middle">${xml(value)}</text>`;
    const marked = new Set(spec.marks.map(cellKey));
    let body = `<rect width="${width}" height="${height}" fill="#fffcf2"/>`;
    for (let c = c0; c <= c1; c++)
        for (let r = r0; r <= r1; r++) {
            const k = cellKey([c, r]);
            if (!marked.has(k))
                body += `<rect x="${X(c)}" y="${Y(r)}" width="${s}" height="${s}" fill="#f7f3e8" stroke="#e3dcc8" stroke-width="${s * 0.02}"/>`;
            else if (painted.has(k))
                body += `<rect x="${X(c)}" y="${Y(r)}" width="${s}" height="${s}" fill="#45556e" stroke="#2f3a4a" stroke-width="${s * 0.04}"/>`;
            else
                body += `<rect x="${X(c)}" y="${Y(r)}" width="${s}" height="${s}" fill="#fffdf5" stroke="#b74840" stroke-width="${s * 0.06}" stroke-dasharray="${s * 0.2} ${s * 0.14}"/>`;
        }
    for (const m of spec.marks)
        body += circle(X(m[0]) + s / 2, Y(m[1]) + s / 2, s * 0.07, painted.has(cellKey(m)) ? '#edcf9b' : '#ab9c77');
    body += `<circle cx="${X(spec.start[0]) + s / 2}" cy="${Y(spec.start[1]) + s / 2}" r="${s * 0.24}" fill="none" stroke="#753f2c" stroke-width="${s * 0.06}"/>`;
    for (let c = c0; c <= c1; c++)
        body += label(X(c) + s / 2, pad * 0.62, `列${c}`);
    for (let r = r0; r <= r1; r++)
        body += label(pad * 0.52, Y(r) + s / 2 + s * 0.1, `行${r}`);
    const caption = at == null || at >= fill.time ? '铺墨清稿' : `回看 ${at} 秒`;
    return { svg: svg(width, height, body, caption) };
}
