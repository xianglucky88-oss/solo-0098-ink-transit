const TIME_EPS = 1e-9;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const timeAt = (r, count) => r.plan.done[count - 1]?.end ?? 0;

export function pointAtArc(event, arc) {
    const total = event.distance ?? event.pieces.at(-1)?.arcEnd ?? 0;
    const target = clamp(arc, 0, total);
    for (const piece of event.pieces) {
        if (target <= piece.arcEnd + TIME_EPS) {
            const fraction = piece.length > 0 ? clamp((target - piece.arcStart) / piece.length, 0, 1) : 0;
            return [
                piece.from[0] + (piece.to[0] - piece.from[0]) * fraction,
                piece.from[1] + (piece.to[1] - piece.from[1]) * fraction,
            ];
        }
    }
    return event.finish ?? event.points.at(-1);
}

export function pointsAlongArc(event, startArc, endArc) {
    const start = clamp(startArc, 0, event.distance ?? Infinity);
    const end = clamp(endArc, 0, event.distance ?? Infinity);
    if (end <= start + TIME_EPS)
        return [pointAtArc(event, start)];

    const points = [pointAtArc(event, start)];
    for (const piece of event.pieces) {
        if (piece.arcEnd <= start + TIME_EPS || piece.arcStart >= end - TIME_EPS)
            continue;
        if (piece.arcStart >= start - TIME_EPS && piece.arcEnd <= end + TIME_EPS) {
            points.push(piece.to);
        } else if (piece.arcStart < start) {
            if (piece.arcEnd <= end)
                points.push(piece.to);
            else
                points.push(pointAtArc(event, end));
        } else if (piece.arcEnd > end) {
            points.push(pointAtArc(event, end));
        } else {
            points.push(piece.to);
        }
    }

    const last = points.at(-1);
    const target = pointAtArc(event, end);
    if (!last || Math.hypot(last[0] - target[0], last[1] - target[1]) > TIME_EPS)
        points.push(target);
    return points;
}

/**
 * Replays one committed stroke at an arbitrary absolute review time. Wetness is
 * evaluated at the actual deposition time of each point, not at stroke completion.
 */
export function eventReplay(event, time) {
    const totalPaint = event.paintTime ?? Math.max(0, event.end - event.start);
    if (time < event.start - TIME_EPS) {
        return {
            status: 'future',
            paintedArc: 0,
            paintedPoints: [event.origin],
            wetRanges: [],
            wetLength: 0,
            wetAny: false,
            head: event.origin,
        };
    }

    const localTime = clamp(time - event.start, 0, totalPaint);
    let paintedArc = 0;
    for (const piece of event.pieces) {
        if (localTime <= piece.localEnd + TIME_EPS) {
            const fraction = piece.duration > 0 ? clamp((localTime - piece.localStart) / piece.duration, 0, 1) : 0;
            paintedArc = piece.arcStart + fraction * piece.length;
            break;
        }
        paintedArc = piece.arcEnd;
    }
    if (localTime >= totalPaint - TIME_EPS)
        paintedArc = event.distance;

    const paintedPoints = pointsAlongArc(event, 0, paintedArc);
    const wetRanges = [];
    const dryThreshold = time - event.dry;
    let wetLength = 0;

    for (const piece of event.pieces) {
        const depositedStart = event.start + piece.localStart;
        const depositedEnd = event.start + piece.localEnd;
        if (depositedEnd + event.dry <= time + TIME_EPS)
            continue;

        let wetArcStart = piece.arcStart;
        if (depositedStart + event.dry > time + TIME_EPS) {
            wetArcStart = piece.arcStart;
        } else if (depositedEnd > dryThreshold) {
            const fraction = clamp((dryThreshold - depositedStart) / (depositedEnd - depositedStart), 0, 1);
            wetArcStart = piece.arcStart + fraction * piece.length;
        } else {
            continue;
        }

        const rangeStart = Math.max(wetArcStart, 0);
        const rangeEnd = Math.min(piece.arcEnd, paintedArc);
        if (rangeEnd > rangeStart + TIME_EPS) {
            wetRanges.push({
                startArc: rangeStart,
                endArc: rangeEnd,
                length: rangeEnd - rangeStart,
                points: pointsAlongArc(event, rangeStart, rangeEnd),
            });
            wetLength += rangeEnd - rangeStart;
        }
    }

    return {
        status: time >= event.end - TIME_EPS ? 'done' : 'drawing',
        paintedArc,
        paintedPoints,
        wetRanges,
        wetLength,
        wetAny: wetRanges.length > 0,
        head: pointAtArc(event, paintedArc),
    };
}

function phaseAt(r, events, time) {
    const park = r.spec.park;
    let position = park;
    let phase = { type: 'idle', label: '未开始', eventId: null, position: park };

    for (let index = 0; index < events.length; index++) {
        const event = events[index];
        const previousEnd = index === 0 ? 0 : events[index - 1].end;
        const swapEnd = previousEnd + event.swap;
        const travelEnd = event.ready;
        const waitEnd = event.start;
        const drawEnd = event.end;

        if (time < previousEnd - TIME_EPS)
            break;

        if (event.swap > 0 && time >= previousEnd - TIME_EPS && time < swapEnd - TIME_EPS) {
            position = event.from;
            phase = { type: 'swap', label: `换笔 ${event.pen}`, eventId: event.id, position };
            break;
        }
        if (event.travel > 0 && time >= swapEnd - TIME_EPS && time < travelEnd - TIME_EPS) {
            const fraction = clamp((time - swapEnd) / event.travel, 0, 1);
            position = [
                event.from[0] + (event.origin[0] - event.from[0]) * fraction,
                event.from[1] + (event.origin[1] - event.from[1]) * fraction,
            ];
            phase = { type: 'travel', label: `抬笔空程 → ${event.id}`, eventId: event.id, position };
            break;
        }
        if (event.wait > TIME_EPS && time >= travelEnd - TIME_EPS && time < waitEnd - TIME_EPS) {
            position = event.origin;
            phase = { type: 'wait', label: `等干 ${event.id}`, eventId: event.id, position };
            break;
        }
        if (time >= event.start - TIME_EPS && time < drawEnd - TIME_EPS) {
            const replay = eventReplay(event, time);
            position = replay.head;
            phase = { type: 'draw', label: `落笔 ${event.id}`, eventId: event.id, position };
            break;
        }
        if (time >= drawEnd - TIME_EPS) {
            position = event.finish;
            phase = { type: 'done', label: `${event.id} 已完成`, eventId: event.id, position };
        }
    }

    if (time >= r.plan.time - TIME_EPS && events.length === r.plan.done.length)
        position = r.plan.done.at(-1)?.finish ?? park;

    return { ...phase, position };
}

export function snapshotAt(r, time, options = {}) {
    const events = options.events ?? r.plan.done;
    const states = events.map(event => ({ event, ...eventReplay(event, time) }));
    const wet = states.filter(state => state.wetAny).map(state => state.event);
    const paintedLength = states.reduce((sum, state) => sum + state.paintedArc, 0);
    const wetLength = states.reduce((sum, state) => sum + state.wetLength, 0);
    const waitMarkers = events
        .filter(event => time >= event.ready - TIME_EPS)
        .flatMap(event => (event.waitRestrictions ?? []).map(restriction => ({ ...restriction, eventId: event.id })));
    const phase = phaseAt(r, events, time);
    return { time, events, states, wet, paintedLength, wetLength, waitMarkers, head: phase.position, phase };
}

export function snapshot(r, count) {
    const events = r.plan.done.slice(0, count);
    const time = timeAt(r, count);
    const result = snapshotAt(r, time, { events });
    return { ...result, time };
}
