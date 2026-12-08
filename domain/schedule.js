import { orientations } from './orientations.js';
import { timing, compareCandidate, TIME_EPS } from './timing.js';
import { buildContacts } from './crossings.js';

export function schedule(spec, cross, contacts) {
    const contactBook = contacts ?? buildContacts(spec.strokes);
    let state = { point: spec.park, time: 0, pen: null, done: [] };
    const pending = spec.strokes.slice();

    while (pending.length) {
        const choices = pending.flatMap(stroke =>
            orientations(stroke).map(orientation => timing(spec, cross, state, stroke, orientation, { contacts: contactBook }))
        );
        choices.sort(compareCandidate);
        const selected = choices[0];

        if (selected.end > spec.budget + TIME_EPS) {
            return {
                ...state,
                remaining: pending.map(stroke => {
                    const strokeChoices = choices.filter(choice => choice.id === stroke.id);
                    return {
                        id: stroke.id,
                        earliestEnd: Math.min(...strokeChoices.map(choice => choice.end)),
                        earliestStart: Math.min(...strokeChoices.map(choice => choice.start)),
                        orientations: strokeChoices.map(choice => ({
                            reversed: choice.reversed,
                            start: choice.start,
                            end: choice.end,
                            wait: choice.wait,
                            gears: choice.gearChoices.map(gear => gear.speed),
                        })),
                    };
                }),
            };
        }

        pending.splice(pending.findIndex(stroke => stroke.id === selected.id), 1);
        state = {
            point: selected.finish,
            time: selected.end,
            pen: selected.pen,
            done: [...state.done, selected],
        };
    }

    return { ...state, remaining: [] };
}
