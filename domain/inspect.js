export const timeAt = (r, count) => r.plan.done[count - 1]?.end ?? 0;
export function snapshot(r, count) {
    const events = r.plan.done.slice(0, count), time = timeAt(r, count);
    return { events, time, wet: events.filter(e => e.dryAt > time), head: events.at(-1)?.finish ?? r.plan.initialTip ?? r.spec.park ?? [0, 0] };
}
