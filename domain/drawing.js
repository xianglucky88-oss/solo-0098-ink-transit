import { svg, polyline, circle, xml } from './svg.js';
import { snapshot, snapshotAt } from './inspect.js';

const markerColor = '#b3402a';

function waitMarker(marker, width) {
    const [x, y] = marker.position;
    const label = `${marker.eventId}·${marker.priorId}`;
    const labelX = x + 9;
    const labelY = y < 18 ? y + 18 : y - 8;
    const anchor = x > width - 70 ? 'end' : 'start';
    const textX = anchor === 'end' ? x - 9 : labelX;
    return `<g><circle cx="${x}" cy="${y}" r="6" fill="${markerColor}" stroke="#fff8e8" stroke-width="2"><title>${xml(`等待 ${marker.eventId}：${marker.priorId} 在 (${x.toFixed(1)},${y.toFixed(1)}) 仍湿`)}</title></circle>`
        + `<text x="${textX}" y="${labelY}" text-anchor="${anchor}" fill="${markerColor}" font-size="12" font-weight="650">${xml(label)}</text></g>`;
}

export function drawing(r, count = r.plan.done.length, { final = false, time = null } = {}) {
    const [width, height] = r.spec.sheet;
    let snap;
    if (time != null && !final) {
        const visibleEvents = r.plan.done.filter((event, index) =>
            index === 0 || time >= r.plan.done[index - 1].end - 1e-9);
        snap = snapshotAt(r, time, { events: visibleEvents });
    } else {
        snap = snapshot(r, count);
    }

    let body = `<rect width="${width}" height="${height}" fill="#fffcf2"/>`;
    if (!final) {
        body += r.spec.strokes.map(stroke => polyline(stroke.points, '#cbc4b3', 1)).join('');
        body += snap.events.map(event => lineSafe(event.from, event.origin, '#ab9c77', 0.8)).join('');
    }

    for (const state of snap.states) {
        const event = state.event;
        if (!final) {
            for (const range of state.wetRanges)
                body += polyline(range.points, '#edcf9b', 7);
        }
        if (final || state.status === 'done')
            body += polyline(event.points, event.color, 2.8);
        else if (state.status === 'drawing')
            body += polyline(state.paintedPoints, event.color, 2.8);
    }

    if (!final) {
        body += snap.waitMarkers.map(marker => waitMarker(marker, width)).join('');
        body += circle(...snap.head, 5, '#753f2c');
    }

    return { svg: svg(width, height, body, final ? '走笔清稿' : '执行次序与点级湿痕') };
}

function lineSafe(from, to, color, width) {
    return `<line x1="${from[0]}" y1="${from[1]}" x2="${to[0]}" y2="${to[1]}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
}
