import { formatSeconds } from './engine.js';

const f = (v, places = 3) => (Number.isFinite(v) ? formatSeconds(v, places) : '—');

function row(cells, widths) {
    return cells.map((cell, i) => String(cell).padEnd(widths[i] ?? 12)).join('  ');
}

// 把机时单渲染为可在终端/日志回看的中文校样单。
export function renderMachineSheet(record) {
    const lines = [];
    if (record.status === 'rejected') {
        lines.push(`【退单】${record.reasonLabel}（${record.reason}）`);
        lines.push(record.message);
        lines.push(`预算 ${f(record.budget, 2)}s；未下发任何动作，各座库存未扣减。`);
        const d = record.diagnosis ?? {};
        if (d.fastestCompletion != null)
            lines.push(`放开预算后的最快完工：${f(d.fastestCompletion, 6)}s（${d.fastestCompletionText ?? ''}），超出预算 ${f(d.shortfall, 6)}s。`);
        if (d.inventory?.perPen) {
            lines.push('库存核算：');
            for (const p of d.inventory.perPen)
                lines.push(`  笔具 ${p.pen}：最少换囊 ${p.minimumRefills}，各座库存合计 ${p.availableCartridges}${p.shortage ? '（不足）' : ''}；${p.byStation.map(s => `${s.station}=${s.cartridges}`).join('，')}`);
        }
        if (d.strokes)
            lines.push(`超容量笔划：${d.strokes.map(s => `${s.id} 需墨 ${f(s.inkNeed, 3)} > 容量 ${f(s.capacity, 3)}`).join('；')}`);
        lines.push('各座库存（原样）：');
        for (const st of record.stationInventories)
            lines.push(`  ${st.id} @(${st.at.join(',')}) 换囊 ${f(st.replaceTime, 2)}s：${Object.entries(st.initial).map(([p, n]) => `${p}:${n}囊`).join('，') || '无笔具库存'}`);
        return lines.join('\n');
    }

    lines.push(`【合格机时单】完工 ${record.completionText}s（精确 ${f(record.completion, 6)}s）｜必画 ${record.mandatorySelected}/${record.mandatoryCount}，选画 ${record.optionalSelected}/${record.optionalCount}`);
    lines.push('');
    lines.push('动作时间线：');
    lines.push(row(['#', '时刻起', '时刻止', '动作', '明细'], [4, 10, 10, 10, 60]));
    for (const a of record.actions) {
        let detail = '';
        let label = a.kind;
        if (a.kind === 'travel') {
            label = a.purpose === 'to-station' ? '空走→补座' : '空走→落笔';
            detail = `${a.from.map(v => f(v, 2)).join(',')} → ${a.to.map(v => f(v, 2)).join(',')}，里程 ${f(a.distance, 3)}，耗时 ${f(a.duration)}s`;
        } else if (a.kind === 'swap') {
            label = '换笔';
            detail = `${a.fromPen} → ${a.pen}，耗时 ${f(a.duration)}s`;
        } else if (a.kind === 'refill') {
            label = '换囊';
            detail = `座「${a.stationId}」@(${a.at.join(',')}) 笔具 ${a.pen}；废墨 ${f(a.waste, 3)}（换前余 ${f(a.inkBefore, 3)} → 补满 ${f(a.inkAfter, 3)}）；库存 ${a.stockBefore}→${a.stockAfter}；动作 ${f(a.start)}–${f(a.end)}s`;
        } else if (a.kind === 'wait') {
            label = '等干';
            detail = `等待交叉笔划 ${a.blockers.join('、')} 释放，耗时 ${f(a.duration)}s`;
        } else if (a.kind === 'draw') {
            label = '落笔';
            detail = `笔划 ${a.id}（${a.direction === 'reverse' ? '反向' : '正向'}）笔具 ${a.pen}，长 ${f(a.length, 3)}，耗墨 ${f(a.inkUsed, 3)}，余墨 ${f(a.inkBefore, 3)}→${f(a.inkAfter, 3)}；${f(a.start)}–${f(a.end)}s`;
        }
        lines.push(row([a.seq + 1, f(a.start), f(a.end), label, detail], [4, 10, 10, 10, 60]));
    }
    lines.push('');
    lines.push('换囊记录：');
    if (!record.refills.length)
        lines.push('  无换囊。');
    for (const r of record.refills)
        lines.push(`  座「${r.stationId}」@(${r.at.join(',')})｜动作起止 ${f(r.start, 3)}–${f(r.end, 3)}s（用时 ${f(r.duration)}s）｜废墨 ${f(r.waste, 3)}｜笔具 ${r.pen} 余墨 ${f(r.inkBefore, 3)}→${f(r.inkAfter, 3)}｜该座该笔库存 ${r.stockBefore}→${r.stockAfter}`);
    lines.push('');
    lines.push('每笔收笔余墨：');
    for (const s of record.strokeResults)
        lines.push(`  ${s.id}（${s.pen}，${s.direction === 'reverse' ? '反向' : '正向'}）：收笔时刻 ${f(s.end, 6)}s，长度 ${f(s.length, 3)}，耗墨 ${f(s.inkUsed, 3)}，收笔余墨 ${f(s.endInk, 3)}，收笔点 (${s.endPoint.map(v => f(v, 3)).join(',')})`);
    lines.push('');
    lines.push('各座库存回看：');
    for (const st of record.stationInventories)
        lines.push(`  「${st.id}」@(${st.at.join(',')})：初始 ${Object.entries(st.initial).map(([p, n]) => `${p}=${n}`).join('，') || '—'}；剩余 ${Object.entries(st.remaining).map(([p, n]) => `${p}=${n}`).join('，') || '—'}；耗用 ${Object.entries(st.used).map(([p, n]) => `${p}=${n}`).join('，') || '—'}`);
    lines.push('');
    lines.push(`分项耗时：空走 ${f(record.totals.travel)}s（里程 ${f(record.totals.travelDistance, 3)}）｜换笔 ${f(record.totals.swap)}s｜换囊 ${f(record.totals.replace)}s｜等干 ${f(record.totals.wait)}s｜落笔 ${f(record.totals.paint)}s｜完工 ${f(record.totals.completion, 6)}s（预算 ${f(record.budget, 2)}s）。`);
    return lines.join('\n');
}
