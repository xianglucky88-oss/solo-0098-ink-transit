import { input } from './input.js';
import { crossings } from './crossings.js';
import { schedule } from './schedule.js';
import { planMachine } from './eccentric.js';
import { totals } from './totals.js';
export function plan(raw) {
    const spec = input(raw), cross = crossings(spec.strokes);
    const planResult = spec.machine ? planMachine(spec, cross) : schedule(spec, cross);
    return { spec, cross, plan: planResult, totals: totals(planResult) };
}
