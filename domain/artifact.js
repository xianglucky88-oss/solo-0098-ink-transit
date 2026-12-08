import { jsonFile, svgFile } from './format.js';
import { drawing } from './drawing.js';
import { buildActions } from './actions.js';
export function files(r) {
    const status = r.plan.remaining.length ? 'partial' : 'complete';
    const packet = {
        version: 1,
        unit: 's',
        status,
        sheet: r.spec.sheet,
        budget: r.spec.budget,
        elapsed: r.plan.time,
        events: r.plan.done,
        actions: buildActions(r.plan.done),
        unscheduled: r.plan.remaining,
    };
    return [svgFile(`ink-transit-${status}`, drawing(r, r.plan.done.length, { final: true }).svg, '下载执行清稿'), jsonFile(`ink-transit-${status}`, packet, '下载走笔序列')];
}
