import { drawing } from './drawing.js';
import { machineDrawing } from './machine-drawing.js';
import { snapshot } from './inspect.js';
import { number } from './format.js';
import { files } from './artifact.js';
export const views = [
    ['job', '笔划作业', r => ({ art: drawing(r, 0), metrics: [['笔具', r.spec.pens.size], ['笔划', r.spec.strokes.length], ['机台', r.spec.machine ? '偏心笔座' : '原走笔机']], columns: ['笔划', '墨组', '笔具', '长度'], rows: r.spec.strokes.map(s => [s.id, s.pen.group, s.pen.id, number(s.distance)]) })],
    ['transit', '抬笔行程', r => ({ metrics: [['抬笔里程', number(r.totals.distance)]], columns: ['下一笔', '出发点', '抵达点', '用时'], rows: r.plan.done.map(e => [e.id, e.from.join(','), e.origin.join(','), number(e.travel)]) })],
    ['order', '落笔顺序', r => ({ columns: ['次序', '笔划', '落笔', '完成'], rows: r.plan.done.map((e, i) => [i + 1, e.id, number(e.start), number(e.end)]) })],
    ['wet', '湿墨交叉', r => ({ columns: ['笔划', '同组交叉', '实际阻挡', '等干'], rows: r.plan.done.map(e => [e.id, [...r.cross.get(e.id)].join('、'), e.blocking.join('、'), number(e.wait)]) })],
    ['swap', '换笔时刻', r => ({ metrics: [['用时', number(r.totals.swap)]], columns: ['笔划', '选中笔具', '换笔秒数'], rows: r.plan.done.filter(e => e.swap > 0).map(e => [e.id, e.pen, e.swap]) })],
    ['budget', '耗时预算', r => ({ metrics: [['总预算', r.spec.budget], ['抬笔/移轴', number(r.totals.travel)], ['换笔', number(r.totals.swap)], ['等待', number(r.totals.wait)], ['落笔', number(r.totals.paint)], ...(r.spec.machine ? [['抬笔预转', number(r.totals.preturn)], ['折点转动', number(r.totals.foldTurn)], ['所选刻度', r.plan.scale?.label ?? '—']] : []), ['余额', number(r.spec.budget - r.plan.time)]], tables: [{ columns: ['笔划', '移轴用时', '换笔', '等待', '落笔', '完工', '预转'], rows: r.plan.done.map(e => [e.id, number(e.travel), number(e.swap), number(e.wait), number(e.end - e.start), number(e.end), number(e.preturn ?? 0)]) }] })],
    ['timeline', '逐步校样', (r, o) => { const count = o.step ?? r.plan.done.length, s = snapshot(r, count); return { art: drawing(r, count), metrics: [['执行时刻', number(s.time)], ['当前仍湿', s.wet.map(e => e.id).join('、') || '无']], description: '灰线是输入笔划，浅黄描边显示此执行时刻仍湿的笔划。' }; }],
    ['reverse', '换向检查', r => ({ columns: ['笔划', '允许换向', '实际方向'], rows: r.spec.strokes.map(s => { const e = r.plan.done.find(e => e.id === s.id); return [s.id, s.reversible ? '是' : '否', e ? (e.reversed ? '反向' : '正向') : '未排']; }) })],
    ['remaining', '未完成笔划', r => ({ metrics: [['未排笔划', r.plan.remaining.length]], columns: ['笔划', '当前最早可完成'], rows: r.plan.remaining.map(s => [s.id, number(s.earliestEnd)]), description: '以当前执行前缀为准，列出预算内无法继续编排的笔划。' })],
    ['machine', '偏心机台', r => {
        if (!r.spec.machine)
            return { art: drawing(r), metrics: [['机台模式', '原走笔机，无偏心工单']], description: '载入含 machine 偏心距、编码器、角限、压夹矩形和安装刻度的工单后，这里比较各刻度计划。' };
        const plan = r.plan;
        const comparisonTable = {
            caption: '各安装刻度的逐笔贪心计划',
            columns: ['刻度', '偏移值', '预算内落笔', '总机时', '余项', '结论'],
            rows: (plan.scaleComparisons ?? []).map(item => [
                item.label,
                `${number(item.value)} ${item.unit}`,
                item.completed,
                number(item.totalTime),
                item.remaining,
                item.index === plan.selection?.selectedIndex ? '选用' : '',
            ]),
        };
        const eventTable = {
            caption: '所选刻度的设备状态',
            columns: ['次序', '笔划', '笔向', '落笔', '收笔', '折转', '卷绕末读数'],
            rows: plan.done.map((event, index) => [
                index + 1,
                event.id,
                event.reversed ? '反向' : '正向',
                number(event.start),
                number(event.end),
                number(event.machine?.foldTime ?? 0),
                number(event.machine?.endEncoderReading ?? 0),
            ]),
        };
        return {
            art: machineDrawing(r),
            metrics: [
                ['所选刻度', `${plan.scale?.label}（${plan.scale?.value} ${r.spec.machine.angleUnit}）`],
                ['偏心距', number(r.spec.machine.eccentricity)],
                ['预算内已排', `${plan.done.length}/${r.spec.strokes.length}`],
                ['总机时', number(plan.time)],
                ['机械角限', `${number(r.spec.machine.angleLimit.rawMin)}…${number(r.spec.machine.angleLimit.rawMax)}`],
                ['压夹矩形', `${r.spec.machine.clamp.minX},${r.spec.machine.clamp.minY}…${r.spec.machine.clamp.maxX},${r.spec.machine.clamp.maxY}`],
            ],
            tables: [comparisonTable, eventTable],
            description: '清稿彩色线只来自实际笔尖路径；紫色轨迹记录轴心、折点扫弧和卷绕编码器状态。同一几何朝向若末读数相差一圈，在 JSON 中仍按不同卷绕状态保留。',
        };
    }],
    ['export', '交付执行稿', r => ({ files: files(r), metrics: [['交付状态', r.plan.remaining.length ? '部分完成' : '完整'], ...(r.spec.machine ? [['所选刻度', r.plan.scale?.label ?? '—']] : [])], description: 'SVG 只绘制已排笔尖清稿，JSON 附带动作次序、湿墨状态、偏心机台时刻和预算剩余任务。' })],
].map(([id, label, read]) => ({ id, label, read: (r, o = {}) => ({ art: drawing(r), metrics: [['已排笔划', r.plan.done.length]], ...read(r, o) }) }));
