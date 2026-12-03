export function totals(schedule) {
    const result = { travel: 0, swap: 0, wait: 0, paint: 0, distance: 0 };
    for (const event of schedule.done) {
        result.travel += event.travel;
        result.swap += event.swap;
        result.wait += event.wait;
        result.paint += event.end - event.start;
        result.distance += event.movement;
    }
    return result;
}
