const EPS = 1e-9;

export function buildActions(events) {
    const actions = [];
    events.forEach((event, index) => {
        const previousEnd = index === 0 ? 0 : events[index - 1].end;

        if (event.swap > EPS) {
            actions.push({
                kind: 'swap',
                eventId: event.id,
                start: previousEnd,
                end: previousEnd + event.swap,
                duration: event.swap,
                fromPen: index === 0 ? null : events[index - 1].pen,
                pen: event.pen,
            });
        }

        const travelStart = previousEnd + event.swap;
        if (event.travel > EPS) {
            actions.push({
                kind: 'travel',
                eventId: event.id,
                start: travelStart,
                end: event.ready,
                duration: event.travel,
                distance: event.movement,
                speed: event.liftSpeed,
                from: event.from,
                to: event.origin,
            });
        }

        if (event.wait > EPS) {
            actions.push({
                kind: 'wait',
                eventId: event.id,
                start: event.ready,
                end: event.start,
                duration: event.wait,
                at: event.origin,
                position: event.origin,
                restrictions: event.waitRestrictions,
            });
        }

        actions.push({
            kind: 'draw',
            eventId: event.id,
            start: event.start,
            end: event.end,
            duration: event.paintTime,
            length: event.distance,
            points: event.points,
            pieces: event.pieces,
            gears: event.gearChoices,
        });
    });
    return actions;
}

export function actionTotals(actions) {
    const totals = { swap: 0, travel: 0, wait: 0, draw: 0, travelDistance: 0 };
    for (const action of actions) {
        if (action.kind === 'swap') totals.swap += action.duration;
        if (action.kind === 'travel') {
            totals.travel += action.duration;
            totals.travelDistance += action.distance;
        }
        if (action.kind === 'wait') totals.wait += action.duration;
        if (action.kind === 'draw') totals.draw += action.duration;
    }
    return totals;
}
