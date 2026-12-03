import { orientations } from './orientations.js';
import { timing } from './timing.js';
export function schedule(spec, cross) {
    let state = { point: spec.park, time: 0, pen: null, done: [] };
    const pending = spec.strokes.slice();
    while (pending.length) {
        const choices = pending.flatMap(s => orientations(s).map(o => timing(spec, cross, state, s, o)));
        choices.sort((a, b) => a.end - b.end || a.order - b.order || Number(a.reversed) - Number(b.reversed));
        const selected = choices[0];
        if (selected.end > spec.budget) {
            return { ...state, remaining: pending.map(s => ({ id: s.id, earliestEnd: Math.min(...choices.filter(c => c.id === s.id).map(c => c.end)) })) };
        }
        pending.splice(pending.findIndex(s => s.id === selected.id), 1);
        state = { point: selected.finish, time: selected.end, pen: selected.pen, done: [...state.done, selected] };
    }
    return { ...state, remaining: [] };
}
