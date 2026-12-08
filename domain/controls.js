export function controls(state) {
    const length = state.result.plan.done.length;
    const end = state.result.plan.time || 0;
    return [
        {
            label: '查看执行步',
            value: String(state.options.step ?? length),
            options: Array.from({ length: length + 1 }, (_, i) => [String(i), i ? `${i} · ${state.result.plan.done[i - 1].id}` : '未落笔']),
            run: value => {
                state.options.step = Number(value);
                state.options.time = undefined;
                state.view = 'timeline';
            },
        },
        {
            id: 'review-time',
            label: '任意时刻回看',
            type: 'range',
            min: 0,
            max: end,
            step: Math.max(1e-6, end / 1000),
            value: state.options.time ?? end,
            run: value => {
                state.options.time = Number(value);
                state.options.step = undefined;
                state.view = 'timeline';
            },
        },
    ];
}
