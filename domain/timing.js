import { distance } from './distance.js';
import { release } from './drying.js';
export function timing(spec, cross, previous, stroke, orientation) {
    const pen = stroke.pen, origin = orientation.points[0], finish = orientation.points.at(-1);
    const movement = distance(previous.point, origin), travel = movement / spec.liftSpeed, swap = pen.id === previous.pen ? 0 : spec.swap;
    const ready = previous.time + swap + travel;
    const { releaseAt: start, blocking } = release(cross, stroke, previous.done, ready);
    const end = start + stroke.distance / pen.speed;
    return { id: stroke.id, pen: pen.id, color: pen.color, origin, finish, points: orientation.points, reversed: orientation.reversed, from: previous.point, wait: start - ready, travel, movement, swap, ready, start, end, dryAt: end + pen.dry, blocking, order: stroke.order };
}
