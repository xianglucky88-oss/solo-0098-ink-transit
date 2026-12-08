import { svg, polyline, circle, line, xml } from './svg.js';
import { snapshot } from './inspect.js';
export function drawing(r, count = r.plan.done.length, { final = false } = {}) {
    const [width, height] = r.spec.sheet, { events, wet, head } = snapshot(r, count);
    const waiting = new Set(wet.map(e => e.id));
    let body = `<rect width="${width}" height="${height}" fill="#fffcf2"/>`;
    if (r.spec.machine && r.plan.scale) {
        const metadata = { kind: 'ink-transit-clean-proof', tipLinesOnly: true, selectedScale: r.plan.scale, angleUnit: r.spec.machine.angleUnit };
        body += `<metadata id="eccentric-selection">${xml(JSON.stringify(metadata))}</metadata>`;
    }
    if (!final) {
        body += r.spec.strokes.map(e => polyline(e.points, '#cbc4b3', 1)).join('');
        body += events.map(e => line(...e.from, ...e.origin, '#ab9c77', .8)).join('');
    }
    for (const path of events) {
        if (!final && waiting.has(path.id))
            body += polyline(path.points, '#edcf9b', 7);
        body += polyline(path.points, path.color, 2.8);
    }
    if (!final)
        body += circle(...head, 5, '#753f2c');
    return { svg: svg(width, height, body, final ? '走笔清稿' : '执行次序与湿痕') };
}
