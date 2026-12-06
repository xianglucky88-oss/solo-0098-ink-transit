import { revision, finite, integer, sequence, requireThat } from './guard.js';

// 列右为东、行下为南；列、行均从零起。
const DIRS = [[1, 0, '东'], [-1, 0, '西'], [0, 1, '南'], [0, -1, '北']];
const FREE = 4; // 笔态：起笔未定向（首格已涂，走向待选）
const EPS = 1e-9;

export const cellKey = ([c, r]) => c * 1024 + r;
export const cellName = ([c, r]) => `(${c},${r})`;
export const centerOf = ([c, r], side) => [(c + 0.5) * side, (r + 0.5) * side];

// 铺墨工单：mode="fill"，单色方笔，恰盖一格。
export function fillPlan(raw) {
    const spec = fillInput(raw);
    const groups = blocks(spec.marks);
    const solvers = groups.map(group => blockSolver(group, spec));
    const B = groups.length, N = spec.marks.length, W = N + 1;
    const globalCell = [];
    const giOf = groups.map(group => group.map(m => {
        const gi = globalCell.length;
        globalCell.push(m);
        return gi;
    }));
    // 每块：各入口位置（起点及其他块的格心）到本块各收尾格的最短耗时
    const tables = groups.map((group, bi) => {
        const positions = [spec.start], seen = new Set([cellKey(spec.start)]);
        groups.forEach((other, bj) => {
            if (bj === bi)
                return;
            for (const m of other) {
                const k = cellKey(m);
                if (!seen.has(k)) {
                    seen.add(k);
                    positions.push(m);
                }
            }
        });
        const ends = solvers[bi].table(positions);
        return new Map(positions.map((p, i) => [cellKey(p), ends[i]]));
    });
    // 外层调度：块子集 × 当前位置（0=起点，1..N=全局格），只交整块
    const dp = new Float64Array((1 << B) * W).fill(Infinity);
    const parentLoc = new Int32Array((1 << B) * W).fill(-1);
    const parentMove = new Int16Array((1 << B) * W).fill(-1);
    dp[0] = 0;
    for (let mask = 0; mask < (1 << B); mask++)
        for (let loc = 0; loc < W; loc++) {
            const base = dp[mask * W + loc];
            if (base === Infinity)
                continue;
            const pos = loc === 0 ? spec.start : globalCell[loc - 1];
            for (let bi = 0; bi < B; bi++) {
                if ((mask >> bi) & 1)
                    continue;
                const ends = tables[bi].get(cellKey(pos));
                const nmask = mask | (1 << bi);
                for (let li = 0; li < groups[bi].length; li++) {
                    const ni = nmask * W + giOf[bi][li] + 1, w = base + ends[li];
                    if (w < dp[ni]) {
                        dp[ni] = w;
                        parentLoc[ni] = mask * W + loc;
                        parentMove[ni] = bi * 32 + li;
                    }
                }
            }
        }
    // 涂满格数最多为先，并列取最短工时
    let best = { mask: 0, loc: 0, cells: 0, time: 0 };
    for (let mask = 0; mask < (1 << B); mask++) {
        let cells = 0;
        for (let bi = 0; bi < B; bi++)
            if ((mask >> bi) & 1)
                cells += groups[bi].length;
        if (cells < best.cells)
            continue;
        for (let loc = 0; loc < W; loc++) {
            const t = dp[mask * W + loc];
            if (t > spec.budget + EPS)
                continue;
            if (cells > best.cells || (cells === best.cells && t < best.time - EPS))
                best = { mask, loc, cells, time: t };
        }
    }
    // 回放外层决策，重建各块笔画
    const chain = [];
    for (let cursor = best.mask * W + best.loc; parentLoc[cursor] >= 0;) {
        const move = parentMove[cursor], prev = parentLoc[cursor], pl = prev % W;
        chain.push({ bi: Math.floor(move / 32), li: move % 32, entry: pl === 0 ? spec.start : globalCell[pl - 1] });
        cursor = prev;
    }
    chain.reverse();
    // 生成机时单：抬笔空行按实际格心计程，落笔固定时长，走笔匀速
    const step = spec.cellSide / spec.paintSpeed, factor = spec.cellSide / spec.liftSpeed;
    const events = [], painted = [], paintedAt = new Map(), strokes = [];
    let time = 0, pos = spec.start, seq = 0;
    for (const { bi, li, entry } of chain) {
        for (const stroke of solvers[bi].planFrom(entry, li)) {
            const first = stroke.cells[0], no = strokes.length + 1;
            if (pos[0] !== first[0] || pos[1] !== first[1]) {
                const span = Math.hypot(pos[0] - first[0], pos[1] - first[1]), dt = span * factor;
                events.push({ seq: ++seq, action: '抬笔', from: pos, to: first, span, start: time, end: time + dt });
                time += dt;
            }
            const t0 = time;
            events.push({ seq: ++seq, action: '落笔', stroke: no, orient: stroke.orient, cell: first, center: centerOf(first, spec.cellSide), start: time, end: time + spec.penDown, paints: first });
            time += spec.penDown;
            painted.push(first);
            paintedAt.set(cellKey(first), time);
            for (let n = 1; n < stroke.cells.length; n++) {
                const to = stroke.cells[n];
                events.push({ seq: ++seq, action: '走笔', stroke: no, orient: stroke.orient, from: stroke.cells[n - 1], to, center: centerOf(to, spec.cellSide), start: time, end: time + step, paints: to });
                time += step;
                painted.push(to);
                paintedAt.set(cellKey(to), time);
            }
            strokes.push({ seq: no, block: bi + 1, orient: stroke.orient, cells: stroke.cells, start: t0, end: time });
            pos = stroke.cells[stroke.cells.length - 1];
        }
    }
    return {
        kind: 'fill',
        spec,
        fill: {
            blocks: groups.map((cells, bi) => ({ id: bi + 1, cells, delivered: chain.some(item => item.bi === bi) })),
            deliveredCount: chain.length,
            strokes,
            events,
            painted,
            paintedAt,
            cells: painted.length,
            time,
            remaining: spec.budget - time,
        },
    };
}

function fillInput(raw) {
    revision(raw);
    requireThat(raw.mode === 'fill', '铺墨工单须标明 mode="fill"。');
    const cellSide = finite(raw.cellSide, 1e-6, 1e6, '格边长');
    const marks = sequence(raw.marks, 1, 20, '标记格').map(p => gridCell(p, '标记格'));
    requireThat(new Set(marks.map(cellKey)).size === marks.length, '标记格不得重复。');
    return {
        cellSide,
        marks,
        start: gridCell(raw.start, '起点'),
        paintSpeed: finite(raw.paintSpeed, 1e-6, 1e6, '走速'),
        liftSpeed: finite(raw.liftSpeed, 1e-6, 1e6, '空行速度'),
        penDown: finite(raw.penDown, 1e-6, 1e6, '落笔固定时长'),
        swap: finite(raw.swap ?? 0, 0, 1e6, '换笔时长'),
        budget: finite(raw.budget, 0, 1e9, '耗时预算'),
        reviewAt: raw.reviewAt == null ? null : finite(raw.reviewAt, 0, 1e9, '回看时刻'),
    };
}

function gridCell(p, label) {
    const [c, r] = sequence(p, 2, 2, label);
    return [integer(c, 0, 999, `${label}列`), integer(r, 0, 999, `${label}行`)];
}

// 四邻连通划整块
export function blocks(marks) {
    const rest = new Map(marks.map(m => [cellKey(m), m]));
    const found = [];
    for (const first of marks) {
        if (!rest.delete(cellKey(first)))
            continue;
        const group = [], queue = [first];
        while (queue.length) {
            const [c, r] = queue.pop();
            group.push([c, r]);
            for (const [dc, dr] of DIRS) {
                const k = cellKey([c + dc, r + dr]), next = rest.get(k);
                if (next) {
                    rest.delete(k);
                    queue.push(next);
                }
            }
        }
        found.push(group.sort((a, b) => a[0] - b[0] || a[1] - b[1]));
    }
    return found.sort((a, b) => a[0][0] - b[0][0] || a[0][1] - b[0][1]);
}

// 单块求解：给定入口位置，求涂满全块且收尾于各格的最短耗时，并可重放笔画。
// 状态 (已涂子集, 所在格, 笔态)：笔态为走向（东/南/西/北）或“起笔未定向”。
// 继续走笔只能沿原向；抬笔换笔后可在任一未涂格另起一笔。不可重复涂格。
function blockSolver(cells, spec) {
    const k = cells.length, full = (1 << k) - 1, size = (full + 1) * k * 5;
    const step = spec.cellSide / spec.paintSpeed; // 走一格耗时
    const factor = spec.cellSide / spec.liftSpeed; // 空行每格耗时
    const index = new Map(cells.map((m, i) => [cellKey(m), i]));
    const dist = cells.map(a => cells.map(b => Math.hypot(a[0] - b[0], a[1] - b[1])));
    const nxt = cells.map(([c, r]) => DIRS.map(([dc, dr]) => index.get(cellKey([c + dc, r + dr])) ?? -1));
    // init[j]：首笔直落 j 格的耗时（含落笔固定时长）；不可为首格取 Infinity
    function sweep(init) {
        const dp = new Float64Array(size).fill(Infinity);
        for (let j = 0; j < k; j++)
            if (init[j] < Infinity)
                dp[((1 << j) * k + j) * 5 + FREE] = init[j];
        for (let mask = 1; mask <= full; mask++)
            for (let i = 0; i < k; i++) {
                if (!((mask >> i) & 1))
                    continue;
                const row = (mask * k + i) * 5;
                for (let d = 0; d < 5; d++) {
                    const v = dp[row + d];
                    if (v === Infinity)
                        continue;
                    for (const dd of (d === FREE ? [0, 1, 2, 3] : [d])) {
                        const j = nxt[i][dd];
                        if (j >= 0 && !((mask >> j) & 1)) {
                            const t = ((mask | (1 << j)) * k + j) * 5 + dd;
                            if (v + step < dp[t])
                                dp[t] = v + step;
                        }
                    }
                    const lift = v + spec.penDown + spec.swap;
                    for (let j = 0; j < k; j++) {
                        if ((mask >> j) & 1)
                            continue;
                        const t = ((mask | (1 << j)) * k + j) * 5 + FREE, w = lift + dist[i][j] * factor;
                        if (w < dp[t])
                            dp[t] = w;
                    }
                }
            }
        const end = new Float64Array(k).fill(Infinity);
        for (let e = 0; e < k; e++)
            for (let d = 0; d < 5; d++)
                end[e] = Math.min(end[e], dp[(full * k + e) * 5 + d]);
        return { dp, end };
    }
    const entry = pos => cells.map((_, j) => spec.penDown + Math.hypot(pos[0] - cells[j][0], pos[1] - cells[j][1]) * factor);
    // 各入口位置到本块每格的收尾最短耗时；入口多于格数时改按首格扫描
    function table(positions) {
        if (positions.length <= k)
            return positions.map(pos => sweep(entry(pos)).end);
        const byFirst = cells.map((_, first) => sweep(cells.map((_, j) => (j === first ? spec.penDown : Infinity))).end);
        return positions.map(pos => cells.map((_, e) => Math.min(...byFirst.map((ends, first) => ends[e] + Math.hypot(pos[0] - cells[first][0], pos[1] - cells[first][1]) * factor))));
    }
    // 重放入口 pos、收尾 cells[e] 的最优笔画序列
    function planFrom(pos, e) {
        const { dp } = sweep(entry(pos));
        let mask = full, i = e, d = 0;
        for (let dd = 1; dd < 5; dd++)
            if (dp[(full * k + e) * 5 + dd] < dp[(full * k + e) * 5 + d])
                d = dd;
        const events = [];
        for (;;) {
            const v = dp[(mask * k + i) * 5 + d];
            if (mask === (1 << i)) {
                events.push({ move: false, i });
                break;
            }
            if (d !== FREE) {
                const [dc, dr] = DIRS[d];
                const pi = index.get(cellKey([cells[i][0] - dc, cells[i][1] - dr]));
                const pm = mask ^ (1 << i);
                // 前驱可能是同向续走，也可能是起笔未定向后的首步，按取值核对
                const vf = dp[(pm * k + pi) * 5 + FREE];
                events.push({ move: true, i });
                mask = pm;
                i = pi;
                if (Math.abs(vf + step - v) <= EPS * Math.max(1, v))
                    d = FREE;
            }
            else {
                const pm = mask ^ (1 << i);
                let found = null;
                for (let p2 = 0; p2 < k && !found; p2++) {
                    if (!((pm >> p2) & 1))
                        continue;
                    for (let d2 = 0; d2 < 5; d2++) {
                        const pv = dp[(pm * k + p2) * 5 + d2];
                        if (Math.abs(pv + spec.penDown + spec.swap + dist[p2][i] * factor - v) <= EPS * Math.max(1, v)) {
                            found = [p2, d2];
                            break;
                        }
                    }
                }
                requireThat(found, '机时单重建失败。');
                events.push({ move: false, i });
                mask = pm;
                [i, d] = found;
            }
        }
        events.reverse();
        const strokes = [];
        for (const ev of events) {
            if (!ev.move)
                strokes.push({ cells: [cells[ev.i]] });
            else
                strokes[strokes.length - 1].cells.push(cells[ev.i]);
        }
        for (const s of strokes) {
            if (s.cells.length < 2) {
                s.orient = '点';
                continue;
            }
            const [a, b] = [s.cells[0], s.cells[1]];
            s.orient = DIRS.find(([dc, dr]) => dc === Math.sign(b[0] - a[0]) && dr === Math.sign(b[1] - a[1]))[2];
        }
        return strokes;
    }
    return { table, planFrom };
}

// 回看：标示 at 时刻已涂格及未做整块（缺角整块留白，不计交付）
export function fillReview(result, at) {
    const { spec, fill } = result;
    const t = at ?? spec.reviewAt ?? fill.time;
    const painted = fill.events.filter(e => e.paints && e.end <= t + EPS).map(e => ({ cell: e.paints, at: e.end }));
    const doneBlocks = fill.blocks.filter(b => b.cells.every(m => (fill.paintedAt.get(cellKey(m)) ?? Infinity) <= t + EPS));
    return { at: t, painted, doneBlocks, undoneBlocks: fill.blocks.filter(b => !doneBlocks.includes(b)) };
}
