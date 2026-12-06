import { number } from './format.js';
export function controls(state) {
    if (state.result?.kind === 'fill') {
        const r = state.result;
        const times = [...new Set(r.fill.events.filter(e => e.paints).map(e => e.end))].filter(t => t < r.fill.time - 1e-9);
        return [{ label: '回看时刻', value: String(state.options.at ?? r.fill.time), options: [[String(r.fill.time), '完工'], ...times.map(t => [String(t), `${number(t)} 秒`])], run: value => { state.options.at = Number(value); state.view = 'fill-review'; } }];
    }
    const length = state.result.plan.done.length;
    return [{ label: '查看执行步', value: String(state.options.step ?? length), options: Array.from({ length: length + 1 }, (_, i) => [String(i), i ? `${i} · ${state.result.plan.done[i - 1].id}` : '未落笔']), run: value => { state.options.step = Number(value); state.view = 'timeline'; } }];
}
