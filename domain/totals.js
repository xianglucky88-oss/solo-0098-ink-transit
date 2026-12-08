export function totals(schedule) {
    const result = { travel: 0, swap: 0, wait: 0, paint: 0, distance: 0, preturn: 0, foldTurn: 0 };
    for (const event of schedule.done) {
        result.travel += event.travel ?? 0;
        result.swap += event.swap ?? 0;
        result.wait += event.wait ?? 0;
        result.paint += event.end - event.start;
        result.distance += event.movement ?? 0;
        result.preturn += event.preturn ?? 0;
        result.foldTurn += event.machine?.foldTime ?? 0;
    }
    return result;
}
