import { input } from './input.js';
import { crossings } from './crossings.js';
import { schedule } from './schedule.js';
import { totals } from './totals.js';
export function plan(raw) {
    const spec = input(raw), cross = crossings(spec.strokes), result = schedule(spec, cross);
    return { spec, cross, plan: result, totals: totals(result) };
}
