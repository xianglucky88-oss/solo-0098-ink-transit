import { distance } from './distance.js';
import { buildContacts } from './crossings.js';

export const TIME_EPS = 1e-9;

export function compareTime(a, b) {
    const delta = a - b;
    if (Math.abs(delta) <= TIME_EPS)
        return 0;
    return delta < 0 ? -1 : 1;
}

export function compareCandidate(a, b) {
    return compareTime(a.end, b.end)
        || compareTime(a.start, b.start)
        || a.order - b.order
        || Number(a.reversed) - Number(b.reversed)
        || a.id.localeCompare(b.id);
}

const clamp01 = value => Math.min(1, Math.max(0, value));

function buildOrientedPath(stroke, orientation, speeds) {
    const geometry = stroke.points.slice(1).map((b, index) => ({
        sourceIndex: index,
        a: stroke.points[index],
        b,
        length: distance(stroke.points[index], b),
    })).filter(segment => segment.length > 1e-9);

    const ordered = orientation.reversed ? geometry.slice().reverse() : geometry;
    const pieces = [];
    const bySource = new Map();
    let localTime = 0;
    let arcLength = 0;

    ordered.forEach((segment, orderIndex) => {
        const speed = speeds.get(segment.sourceIndex) ?? stroke.pen.speed;
        const duration = segment.length / speed;
        const from = orientation.reversed ? segment.b : segment.a;
        const to = orientation.reversed ? segment.a : segment.b;
        const piece = {
            orderIndex,
            sourceIndex: segment.sourceIndex,
            from,
            to,
            length: segment.length,
            speed,
            duration,
            localStart: localTime,
            localEnd: localTime + duration,
            arcStart: arcLength,
            arcEnd: arcLength + segment.length,
        };
        pieces.push(piece);
        bySource.set(segment.sourceIndex, piece);
        localTime += duration;
        arcLength += segment.length;
    });

    return { pieces, bySource, paintTime: localTime, length: arcLength };
}

function localTimeAtSource(bySource, reversed, sourceIndex, u) {
    const piece = bySource.get(sourceIndex);
    if (!piece)
        return 0;
    const fraction = clamp01(reversed ? 1 - u : u);
    return piece.localStart + fraction * piece.duration;
}

function pointTimeOnEvent(event, sourceSegment, u) {
    const bySource = new Map(event.pieces.map(piece => [piece.sourceIndex, piece]));
    return event.start + localTimeAtSource(bySource, event.reversed, sourceSegment, u);
}

export function collectConstraints(state, stroke, orientation, contactBook) {
    const doneById = new Map(state.done.map(event => [event.id, event]));
    const constraints = [];

    for (const contact of contactBook.byStroke.get(stroke.id) ?? []) {
        const candidateIsA = contact.aId === stroke.id;
        const priorId = candidateIsA ? contact.bId : contact.aId;
        const prior = doneById.get(priorId);
        if (!prior)
            continue;

        for (const check of contact.checks) {
            const candidateSegment = candidateIsA ? contact.aSegment : contact.bSegment;
            const candidateU = candidateIsA ? check.aU : check.bU;
            const priorSegment = candidateIsA ? contact.bSegment : contact.aSegment;
            const priorU = candidateIsA ? check.bU : check.aU;
            const priorDepositedAt = pointTimeOnEvent(prior, priorSegment, priorU);
            const priorDryAt = priorDepositedAt + prior.dry;

            constraints.push({
                contactId: contact.id,
                kind: contact.kind,
                priorId,
                position: check.point,
                candidateSegment,
                candidateU,
                priorSegment,
                priorU,
                priorDepositedAt,
                dryDuration: prior.dry,
                priorDryAt,
            });
        }
    }

    return constraints;
}

export function evaluateAssignment(args) {
    const { spec, state, stroke, orientation, ready, constraints, speedsByGeometry, geometry } = args;
    const speedsBySource = new Map(geometry.map((segment, index) => [segment.sourceIndex, speedsByGeometry[index]]));
    const path = buildOrientedPath(stroke, orientation, speedsBySource);

    const timedConstraints = constraints.map(constraint => {
        const tau = localTimeAtSource(path.bySource, orientation.reversed, constraint.candidateSegment, constraint.candidateU);
        const requiredStart = constraint.priorDryAt - tau;
        return { ...constraint, tau, requiredStart };
    });

    const start = Math.max(ready, ...timedConstraints.map(constraint => constraint.requiredStart));
    const wait = Math.max(0, start - ready);
    const end = start + path.paintTime;

    const restrictions = timedConstraints.map(constraint => {
        const candidateArrivalAt = start + constraint.tau;
        return {
            contactId: constraint.contactId,
            kind: constraint.kind,
            priorId: constraint.priorId,
            position: constraint.position,
            priorSegment: constraint.priorSegment,
            priorU: constraint.priorU,
            candidateSegment: constraint.candidateSegment,
            candidateU: constraint.candidateU,
            tau: constraint.tau,
            priorDepositedAt: constraint.priorDepositedAt,
            dryDuration: constraint.dryDuration,
            releaseAt: constraint.priorDryAt,
            candidateArrivalAt,
            ageAtArrival: candidateArrivalAt - constraint.priorDepositedAt,
            slack: candidateArrivalAt - constraint.priorDryAt,
            requiredStart: constraint.requiredStart,
            requiredWait: Math.max(0, constraint.requiredStart - ready),
            limiting: Math.abs(constraint.requiredStart - start) <= TIME_EPS,
        };
    });

    const blocking = [...new Set(
        restrictions.filter(item => item.requiredStart > ready + TIME_EPS).map(item => item.priorId),
    )];
    const waitRestrictions = restrictions.filter(item => item.requiredStart > ready + TIME_EPS);
    const gearChoices = geometry.map((segment, index) => ({
        sourceIndex: segment.sourceIndex,
        length: segment.length,
        speed: speedsByGeometry[index],
        duration: segment.length / speedsByGeometry[index],
    }));

    return {
        id: stroke.id,
        pen: stroke.pen.id,
        penColor: stroke.pen.color,
        color: stroke.pen.color,
        group: stroke.pen.group,
        dry: stroke.pen.dry,
        speedGears: stroke.pen.gears,
        gearCount: stroke.pen.gearCount,
        order: stroke.order,
        origin: orientation.points[0],
        finish: orientation.points.at(-1),
        points: orientation.points,
        reversed: orientation.reversed,
        from: state.point,
        liftSpeed: spec.liftSpeed,
        movement: distance(state.point, orientation.points[0]),
        travel: distance(state.point, orientation.points[0]) / spec.liftSpeed,
        swap: state.pen === stroke.pen.id ? 0 : spec.swap,
        ready,
        start,
        wait,
        paintTime: path.paintTime,
        distance: path.length,
        end,
        // Conservative whole-stroke dry marker used by older snapshots/checks.
        dryAt: end + stroke.pen.dry,
        blocking,
        restrictions,
        waitRestrictions,
        pieces: path.pieces,
        gearChoices,
    };
}

function chooseGearAssignment(args) {
    const { stroke, orientation, ready, constraints, spec, state } = args;
    const geometry = stroke.points.slice(1).map((a, index) => ({
        sourceIndex: index,
        a: stroke.points[index],
        b: stroke.points[index + 1],
        length: distance(stroke.points[index], stroke.points[index + 1]),
    })).filter(segment => segment.length > 1e-9);

    const gears = [...new Set(stroke.pen.gears)];
    const fastSpeed = gears.at(-1);
    const slowSpeed = gears[0];
    const evaluate = speedsByGeometry => evaluateAssignment({
        spec, state, stroke, orientation, ready, constraints, geometry, speedsByGeometry,
    });

    let best = evaluate(geometry.map(() => fastSpeed));
    if (gears.length < 2 || geometry.length === 0 || fastSpeed === slowSpeed)
        return best;

    const assignment = geometry.map(() => fastSpeed);

    // Exact binary search over segment gears. The all-fast plan is the lower
    // bound for completion; branches whose remaining fast choices already miss
    // that bound are pruned. A branch which cannot improve the earliest start
    // at the best completion is also pruned by its maximum possible paint time.
    const search = index => {
        if (index === geometry.length) {
            const candidate = evaluate(assignment);
            if (compareCandidate(candidate, best) < 0)
                best = candidate;
            return;
        }

        for (const speed of [slowSpeed, fastSpeed]) {
            assignment[index] = speed;
            const lowerBound = evaluate(assignment);
            if (compareTime(lowerBound.end, best.end) > 0)
                continue;

            let maximumPaintTime = lowerBound.paintTime;
            for (let next = index + 1; next < geometry.length; next++)
                maximumPaintTime += geometry[next].length * (1 / slowSpeed - 1 / fastSpeed);
            if (maximumPaintTime <= best.paintTime + TIME_EPS)
                continue;

            search(index + 1);
        }
        assignment[index] = fastSpeed;
    };

    search(0);
    return best;
}

export function timing(spec, _cross, state, stroke, orientation, context = {}) {
    const contactBook = context.contacts ?? buildContacts(spec.strokes);
    const movement = distance(state.point, orientation.points[0]);
    const swap = state.pen === stroke.pen.id ? 0 : spec.swap;
    const ready = state.time + swap + movement / spec.liftSpeed;
    const constraints = collectConstraints(state, stroke, orientation, contactBook);
    return chooseGearAssignment({ spec, state, stroke, orientation, ready, constraints });
}

// Backwards-compatible name for the old release calculation. Point-level
// constraints replace whole-stroke release; this helper remains for tests.
export function release(contacts, path, done, ready) {
    const blocking = done.filter(event => contacts.get(path.id)?.has(event.id) && event.dryAt > ready);
    return {
        blocking: blocking.map(event => event.id),
        releaseAt: blocking.reduce((last, event) => Math.max(last, event.dryAt), ready),
    };
}
