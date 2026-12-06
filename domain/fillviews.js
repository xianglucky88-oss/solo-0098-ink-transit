import { number, jsonFile, svgFile } from './format.js';
import { fillArt } from './fillart.js';
import { fillReview, cellName } from './fill.js';

const cellList = list => list.map(cellName).join(' ');
const center = xy => xy.map(v => number(v, 4)).join(',');

function sheetRow(e) {
    if (e.action === '抬笔')
        return [e.seq, '抬笔空行', `${cellName(e.from)}→${cellName(e.to)}`, '—', '—', number(e.start, 4), number(e.end, 4), `空行 ${number(e.span, 4)} 格`];
    if (e.action === '落笔')
        return [e.seq, `落笔·第${e.stroke}笔`, cellName(e.cell), center(e.center), e.orient, number(e.start, 4), number(e.end, 4), `涂好 ${cellName(e.paints)}`];
    return [e.seq, `走笔·第${e.stroke}笔`, `${cellName(e.from)}→${cellName(e.to)}`, center(e.center), e.orient, number(e.start, 4), number(e.end, 4), `涂好 ${cellName(e.paints)}`];
}

function fillFiles(r) {
    const status = r.fill.blocks.every(b => b.delivered) ? 'complete' : 'partial';
    const packet = {
        version: 1,
        unit: 's',
        mode: 'fill',
        status,
        cellSide: r.spec.cellSide,
        budget: r.spec.budget,
        elapsed: r.fill.time,
        paintedCells: r.fill.painted,
        deliveredBlocks: r.fill.blocks.filter(b => b.delivered).map(b => b.cells),
        undoneBlocks: r.fill.blocks.filter(b => !b.delivered).map(b => b.cells),
        events: r.fill.events,
    };
    return [svgFile(`ink-fill-${status}`, fillArt(r, r.fill.time).svg, '下载铺墨清稿'), jsonFile(`ink-fill-${status}`, packet, '下载机时单')];
}

export const fillViews = [
    ['fill-job', '铺墨工单', r => ({
        metrics: [['格边长', r.spec.cellSide], ['走速', r.spec.paintSpeed], ['空行速度', r.spec.liftSpeed], ['落笔', `${r.spec.penDown} 秒`], ['换笔', `${r.spec.swap} 秒`], ['预算', `${r.spec.budget} 秒`], ['标记格', r.spec.marks.length], ['整块', r.fill.blocks.length]],
        columns: ['整块', '格数', '标记格'],
        rows: r.fill.blocks.map(b => [`整块${b.id}`, b.cells.length, cellList(b.cells)]),
        description: '方笔正对纸边、恰盖一格；标记格按四邻连通划为整块。',
    })],
    ['fill-plan', '铺墨方案', r => ({
        metrics: [['交付整块', r.fill.deliveredCount], ['涂满格数', r.fill.cells], ['总工时', number(r.fill.time, 4)], ['预算', r.spec.budget], ['余额', number(r.fill.remaining, 4)]],
        columns: ['笔', '整块', '朝向', '格数', '路径', '起止'],
        rows: r.fill.strokes.map(s => [s.seq, `整块${s.block}`, s.orient, s.cells.length, s.cells.map(cellName).join('→'), `${number(s.start, 4)}–${number(s.end, 4)}`]),
        description: '预算内只交整块，涂满格数最多者优先，并列取最短工时；未选整块一格也不画。',
    })],
    ['fill-sheet', '机时单', r => ({
        metrics: [['总工时', number(r.fill.time, 4)], ['动作数', r.fill.events.length]],
        columns: ['序', '动作', '格', '格心', '朝向', '开始', '结束', '备注'],
        rows: r.fill.events.map(sheetRow),
        description: '机时单可按格心、朝向和时间重放。',
    })],
    ['fill-review', '回看', (r, o) => {
        const review = fillReview(r, o.at ?? r.spec.reviewAt ?? r.fill.time);
        return {
            art: fillArt(r, review.at),
            metrics: [['回看时刻', number(review.at, 4)], ['已涂格', review.painted.length], ['已完成整块', review.doneBlocks.length]],
            columns: ['回看', '格', '涂好时刻'],
            rows: [
                ...review.painted.map(p => ['已涂', cellName(p.cell), number(p.at, 4)]),
                ...review.undoneBlocks.flatMap(b => b.cells.map(m => [`未做整块${b.id}`, cellName(m), '—'])),
            ],
            description: '回看标示已涂格及未做整块；缺角整块留白，不计交付。',
        };
    }],
    ['fill-final', '清稿', r => ({
        metrics: [['涂满格数', r.fill.cells], ['总工时', number(r.fill.time, 4)]],
        description: '清稿填实际整格：实色为已涂格，红虚框为未做整块。',
    })],
    ['fill-export', '交付铺墨稿', r => ({
        files: fillFiles(r),
        metrics: [['交付状态', r.fill.blocks.every(b => b.delivered) ? '完整' : '部分完成']],
        description: '清稿 SVG 只填已涂整格，JSON 附机时单、已涂格与未做整块。',
    })],
].map(([id, label, read]) => ({ id, label, read: (r, o = {}) => ({ art: fillArt(r, r.fill.time), metrics: [['涂满格数', r.fill.cells]], ...read(r, o) }) }));
