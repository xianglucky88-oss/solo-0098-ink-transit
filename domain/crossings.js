import { segments, distance } from './distance.js';
import { intersects } from './intersection.js';
export function crossings(strokes) {
    const result = new Map(strokes.map(s => [s.id, new Set()]));
    const pin = strokes.map(s => segments(s.points).filter(([a, b]) => distance(a, b) > 1e-9));
    for (let i = 0; i < strokes.length; i++)
        for (let j = 0; j < i; j++) {
            const a = strokes[i], b = strokes[j];
            if (a.pen.group === b.pen.group && pin[i].some(first => pin[j].some(second => intersects(first, second)))) {
                result.get(a.id).add(b.id);
                result.get(b.id).add(a.id);
            }
        }
    return result;
}
