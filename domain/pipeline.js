import { input } from './input.js';
import { buildContacts, crossMap } from './crossings.js';
import { schedule } from './schedule.js';
import { totals } from './totals.js';
export function plan(raw) {
    const spec = input(raw);
    const contacts = buildContacts(spec.strokes);
    const cross = crossMap(contacts, spec.strokes);
    const result = schedule(spec, cross, contacts);
    return { spec, cross, contacts, plan: result, totals: totals(result) };
}
