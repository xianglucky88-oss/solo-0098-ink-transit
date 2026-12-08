import { segments, distance } from './distance.js';
import { segmentContact } from './intersection.js';

export function positiveSegments(stroke) {
    return segments(stroke.points)
        .map(([a, b], index) => ({ index, a, b, length: distance(a, b) }))
        .filter(segment => segment.length > 1e-9);
}

export function buildContacts(strokes) {
    const segmentsByStroke = new Map(strokes.map(stroke => [stroke.id, positiveSegments(stroke)]));
    const list = [];
    const byStroke = new Map(strokes.map(stroke => [stroke.id, []]));

    for (let i = 0; i < strokes.length; i++) {
        const aStroke = strokes[i];
        const aSegments = segmentsByStroke.get(aStroke.id);
        for (let j = 0; j < i; j++) {
            const bStroke = strokes[j];
            if (aStroke.pen.group !== bStroke.pen.group)
                continue;
            const bSegments = segmentsByStroke.get(bStroke.id);

            for (const aSegment of aSegments) {
                for (const bSegment of bSegments) {
                    const contact = segmentContact([aSegment.a, aSegment.b], [bSegment.a, bSegment.b]);
                    if (!contact)
                        continue;
                    const record = {
                        id: `contact-${list.length + 1}`,
                        aId: aStroke.id,
                        bId: bStroke.id,
                        group: aStroke.pen.group,
                        aSegment: aSegment.index,
                        bSegment: bSegment.index,
                        kind: contact.kind,
                        checks: contact.checks.map(check => ({ ...check })),
                    };
                    list.push(record);
                    byStroke.get(aStroke.id).push(record);
                    byStroke.get(bStroke.id).push(record);
                }
            }
        }
    }

    return { list, byStroke, segmentsByStroke };
}

export function crossMap(contacts, strokes = []) {
    const result = new Map(strokes.map(stroke => [stroke.id, new Set()]));
    for (const contact of contacts.list) {
        if (!result.has(contact.aId)) result.set(contact.aId, new Set());
        if (!result.has(contact.bId)) result.set(contact.bId, new Set());
        result.get(contact.aId).add(contact.bId);
        result.get(contact.bId).add(contact.aId);
    }
    return result;
}

export function crossings(strokes) {
    return crossMap(buildContacts(strokes), strokes);
}
