import { input } from './input.js';
import { crossings } from './crossings.js';
import { schedule } from './schedule.js';
import { totals } from './totals.js';
import { fillPlan } from './fill.js';
export function plan(raw) {
    if (raw?.mode === 'fill')
        return fillPlan(raw);
    const spec = input(raw), cross = crossings(spec.strokes), result = schedule(spec, cross);
    return { spec, cross, plan: result, totals: totals(result) };
}
