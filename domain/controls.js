export function controls(state) {
    const length = state.result.plan.done.length;
    return [{ label: '查看执行步', value: String(state.options.step ?? length), options: Array.from({ length: length + 1 }, (_, i) => [String(i), i ? `${i} · ${state.result.plan.done[i - 1].id}` : '未落笔']), run: value => { state.options.step = Number(value); state.view = 'timeline'; } }];
}
