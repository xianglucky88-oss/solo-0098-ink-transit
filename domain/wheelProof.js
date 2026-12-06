// 走笔校样 · 双垫压纸轮格点工单
// 规则来源（题面）：
// - 候选为整数格点轴对齐整笔，每条至多画一次，可标必做；笔端、转折、停位都在整格。
// - 空行沿有向格路按原速度走；轮只在空行接纸，每格到达推进一格相位，跨空程连续。
// - 两垫初始各可带一枚色印。到位垫若带印，只能转入空格并清空垫；转出的印重计干时，
//   且当拍不再被提。空垫可提走仍湿的“原印”。恰干算干。
// - 落笔含首尾格，按实际到格时刻在空格或干印上重着色；一笔内自己的墨不阻塞自己。
// - 沿用笔具速度、笔向、换笔和湿交；等待只可用工单准许位置和整数秒数，整笔中途不停。
// - 验收必做笔、成品许可色和垫的清空要求；预算内取最早交单，无须返起点；
//   同刻少画再按工单顺序。
import { integer, requireThat, sequence } from './guard.js';

const ORIGIN = '原印'; // 纸面原印：仍湿时可被空垫提走
const MOVED = '移印';  // 轮转移印：重计干时，当拍（及以后）不可再被提走

// ---------------------------------------------------------------------------
// 工单解析与校验
// ---------------------------------------------------------------------------
export function parseWheelJob(raw) {
    requireThat(raw && raw.version === 1, '仅接受 version=1 的格点工单。');
    const cells = integer(raw.cells, 1, 4096, '格数');
    const budget = integer(raw.budget, 0, 1_000_000, '预算秒数');
    const start = integer(raw.start, 0, cells - 1, '起点格');
    const wheel = raw.wheel === undefined ? true : raw.wheel;
    requireThat(typeof wheel === 'boolean', 'wheel 须为布尔。');
    const wheelDry = wheel ? integer(raw.wheelDry ?? 3, 0, 1_000_000, '轮移印干时') : 0;
    const penDry = integer(raw.penDry ?? 1, 0, 1_000_000, '笔落墨干时');
    const step = integer(raw.stepSeconds ?? 1, 1, 1000, '每格秒数');

    const stamps = new Map();
    for (const item of sequence(raw.stamps ?? [], 0, cells, '初始色印')) {
        const at = integer(item.cell, 0, cells - 1, '色印格位');
        requireThat(!stamps.has(at), '同一格初始至多一枚印。');
        requireThat(typeof item.color === 'string' && item.color.trim(), '色印须有颜色。');
        const dryAt = integer(item.dryAt, 0, 1_000_000, '色印恰干时刻');
        stamps.set(at, { color: item.color, placedAt: 0, dryAt, kind: ORIGIN });
    }

    const pads = [false, false].map((_, i) => {
        const carry = raw.pads?.[i] ?? null;
        if (!carry)
            return null;
        requireThat(typeof carry.color === 'string' && carry.color.trim(), '垫载印须有颜色。');
        const dryAt = integer(carry.dryAt, 0, 1_000_000, '垫载印恰干时刻');
        return { color: carry.color, placedAt: 0, dryAt, kind: ORIGIN };
    });

    const ids = new Set();
    const strokes = sequence(raw.strokes ?? [], 0, 256, '候选笔').map((s, order) => {
        requireThat(typeof s.id === 'string' && s.id.trim() && !ids.has(s.id), '笔划标识须唯一。');
        ids.add(s.id);
        const path = sequence(s.path, 2, cells, '笔划格路').map(p => integer(p, 0, cells - 1, '笔划格位'));
        for (let i = 1; i < path.length; i++)
            requireThat(Math.abs(path[i] - path[i - 1]) === 1, '笔划须为相邻整数格的轴对齐整笔。');
        requireThat(new Set(path).size === path.length, '一笔内格位不可重复。');
        requireThat(typeof s.color === 'string' && s.color.trim(), '笔划须有颜色。');
        return { id: s.id, path, color: s.color, required: s.required === true, reversible: s.reversible === true, order };
    });

    const waitCells = new Set((raw.waitCells ?? []).map(p => integer(p, 0, cells - 1, '准许等待格位')));
    const maxWait = integer(raw.maxWait ?? 0, 0, 1_000_000, '准许等待秒数');

    const requireEmpty = new Set((raw.requireEmpty ?? []).map(p => integer(p, 0, cells - 1, '须空格位')));
    const requireColor = new Map();
    for (const item of sequence(raw.requireColor ?? [], 0, cells, '成品许可色')) {
        const at = integer(item.cell, 0, cells - 1, '许可色格位');
        requireThat(!requireColor.has(at), '一格至多一条成品许可色。');
        requireThat(typeof item.color === 'string' && item.color.trim(), '许可色须有颜色。');
        requireColor.set(at, item.color);
    }
    const requirePadsClear = raw.requirePadsClear !== false;

    return {
        cells, budget, start, wheel, wheelDry, penDry, step, stamps, pads, strokes,
        waitCells, maxWait, requireEmpty, requireColor, requirePadsClear,
    };
}

// ---------------------------------------------------------------------------
// 状态
// ---------------------------------------------------------------------------
export function initialState(job) {
    return {
        time: 0,
        point: job.start,
        phase: 0,                 // 已发生的空行接纸次数；到位垫 = phase % 2
        cells: new Map(job.stamps),
        pads: job.pads.map(p => (p ? { ...p } : null)),
        used: new Set(),
        trace: [],
    };
}

const isWet = (stamp, time) => time < stamp.dryAt; // 恰干算干

function clone(state) {
    return {
        ...state,
        cells: new Map(state.cells),
        pads: state.pads.map(p => (p ? { ...p } : null)),
        used: new Set(state.used),
        trace: state.trace.slice(),
    };
}

// 空行到达一格：推进相位并让到位垫接纸。返回受阻原因或 null。
function wheelContact(state, cell, time, job, events) {
    if (!job.wheel)
        return null;
    state.phase += 1;
    const idx = state.phase % 2;
    const pad = state.pads[idx];
    const stamp = state.cells.get(cell);
    if (pad) {
        // 到位垫带印：只能转入空格并清空垫。
        if (stamp)
            return `垫${idx}带印${pad.color}在 ${time}s 到达格${cell}，该格非空，无法转入。`;
        state.cells.set(cell, { color: pad.color, placedAt: time, dryAt: time + job.wheelDry, kind: MOVED });
        events.push({ time, cell, pad: idx, action: '转入', stamp: state.cells.get(cell) });
        state.pads[idx] = null;
        return null;
    }
    if (stamp && isWet(stamp, time) && stamp.kind === ORIGIN) {
        // 空垫提走仍湿的原印；移印与干印不提。
        state.pads[idx] = { ...stamp };
        state.cells.delete(cell);
        events.push({ time, cell, pad: idx, action: '提走', stamp });
    } else {
        events.push({ time, cell, pad: idx, action: '空过', stamp: stamp ?? null });
    }
    return null;
}

// 沿有向空行格路逐格推进。
export function tryTransit(state, job, route) {
    const next = clone(state);
    for (const cell of route) {
        requireThat(Math.abs(cell - next.point) === 1, '空行须沿相邻格路。');
        next.time += job.step;
        next.point = cell;
        const events = [];
        const blocked = wheelContact(next, cell, next.time, job, events);
        next.trace.push({ time: next.time, kind: '空行', from: state.point, cell, phase: next.phase, events });
        if (blocked)
            return { ok: false, reason: blocked };
    }
    return { ok: true, state: next };
}

// 等待：只可在准许格位、整数秒，不推进相位，轮不接纸。
export function tryWait(state, job, seconds) {
    requireThat(Number.isInteger(seconds) && seconds > 0, '等待须为正整数秒。');
    if (!job.waitCells.has(state.point))
        return { ok: false, reason: `格${state.point}不准许等待。` };
    if (seconds > job.maxWait)
        return { ok: false, reason: `等待 ${seconds}s 超出准许的 ${job.maxWait}s。` };
    const next = clone(state);
    next.time += seconds;
    next.trace.push({ time: next.time, kind: '等待', cell: next.point, seconds });
    return { ok: true, state: next };
}

// 落笔一笔：含首尾格，逐格按实际到格时刻重着色；一笔内自己的墨不阻塞自己。
export function tryStroke(state, job, stroke, reversed) {
    if (state.used.has(stroke.id))
        return { ok: false, reason: `笔划 ${stroke.id} 每单至多画一次。` };
    if (reversed && !stroke.reversible)
        return { ok: false, reason: `笔划 ${stroke.id} 不可反走。` };
    const path = reversed ? stroke.path.slice().reverse() : stroke.path;
    if (path[0] !== state.point)
        return { ok: false, reason: `笔划 ${stroke.id} 起点 ${path[0]} 与当前格 ${state.point} 不符。` };
    const next = clone(state);
    const marks = [];
    for (let i = 0; i < path.length; i++) {
        const cell = path[i];
        // 落笔含首尾格，按实际到格时刻重着色：首格即当前时刻，之后每跨一格 +1 秒。
        if (i > 0) {
            next.time += job.step;
            requireThat(Math.abs(cell - path[i - 1]) === 1, '笔划须逐格相邻。');
        }
        const existing = next.cells.get(cell);
        const ownWet = existing && marks.includes(cell) && isWet(existing, next.time);
        if (existing && isWet(existing, next.time) && !ownWet)
            return { ok: false, reason: `${next.time}s 落笔格${cell}遇仍湿的${existing.kind}（${existing.color}），不可重着色。` };
        const stamp = { color: stroke.color, placedAt: next.time, dryAt: next.time + job.penDry, kind: ORIGIN };
        next.cells.set(cell, stamp);
        marks.push(cell);
        next.trace.push({ time: next.time, kind: '落笔', stroke: stroke.id, cell, color: stroke.color, reversed });
    }
    next.point = path.at(-1);
    next.used.add(stroke.id);
    return { ok: true, state: next };
}

// ---------------------------------------------------------------------------
// 验收
// ---------------------------------------------------------------------------
export function accepts(job, state) {
    for (const stroke of job.strokes)
        if (stroke.required && !state.used.has(stroke.id))
            return { ok: false, reason: `必做笔划 ${stroke.id} 未画。` };
    for (const cell of job.requireEmpty)
        if (state.cells.has(cell))
            return { ok: false, reason: `格${cell} 须为空，仍有印。` };
    for (const [cell, color] of job.requireColor) {
        const stamp = state.cells.get(cell);
        if (!stamp)
            return { ok: false, reason: `格${cell} 须为 ${color}，现为空。` };
        if (stamp.color !== color)
            return { ok: false, reason: `格${cell} 须为 ${color}，现为 ${stamp.color}。` };
    }
    if (job.requirePadsClear)
        for (let i = 0; i < state.pads.length; i++)
            if (state.pads[i])
                return { ok: false, reason: `垫${i} 未清空，仍载 ${state.pads[i].color} 印。` };
    return { ok: true };
}

// ---------------------------------------------------------------------------
// 预算内最早交单搜索（Dijkstra：时刻 → 同刻少画 → 工单顺序）
// ---------------------------------------------------------------------------
function stateKey(state) {
    // 含绝对时刻：同一物理格局在不同时刻的未来可达性不同（湿印会随时间变干）。
    const cells = [...state.cells.entries()].sort((a, b) => a[0] - b[0])
        .map(([c, s]) => `${c}:${s.color}:${s.kind}:${s.placedAt}:${s.dryAt}`).join('|');
    const pads = state.pads.map(p => (p ? `${p.color}:${p.kind}:${p.placedAt}:${p.dryAt}` : '∅')).join('|');
    const used = [...state.used].sort().join(',');
    return [state.time, state.point, state.phase, cells, pads, used].join('#');
}

export function earliestPlan(raw) {
    const job = parseWheelJob(raw);
    const start = initialState(job);
    const queue = [{ state: start, priority: [0, 0, 0] }];
    // 每个完整状态键只保留最早到达；优先队列按时刻排序，保证最早交单最优。
    const bestTime = new Map([[stateKey(start), 0]]);
    let guard = 0;
    while (queue.length) {
        queue.sort((a, b) => {
            for (let i = 0; i < 3; i++)
                if (a.priority[i] !== b.priority[i])
                    return a.priority[i] - b.priority[i];
            return 0;
        });
        const { state } = queue.shift();
        const verdict = accepts(job, state);
        if (verdict.ok)
            return { ok: true, job, state, time: state.time };
        if (++guard > 200_000)
            return { ok: false, job, reason: '搜索超出状态上限。' };

        const consider = result => {
            if (!result.ok || result.state.time > job.budget)
                return;
            const key = stateKey(result.state);
            const known = bestTime.get(key);
            if (known !== undefined && known <= result.state.time)
                return;
            bestTime.set(key, result.state.time);
            const priority = [result.state.time, result.state.used.size, result.state.trace.length];
            queue.push({ state: result.state, priority });
        };

        // 等待
        if (job.waitCells.has(state.point))
            for (let s = 1; s <= job.maxWait; s++)
                consider(tryWait(state, job, s));

        // 空行：只沿有向格路（本题 0→1→2→…），不允许反向空转。
        const target = state.point + 1;
        if (target < job.cells)
            consider(tryTransit(state, job, [target]));

        // 落笔候选
        for (const stroke of job.strokes) {
            if (state.used.has(stroke.id) || stroke.path[0] !== state.point)
                continue;
            consider(tryStroke(state, job, stroke, false));
            if (stroke.reversible && stroke.path.at(-1) === state.point)
                consider(tryStroke(state, job, stroke, true));
        }
    }
    return { ok: false, job, reason: `预算 ${job.budget}s 内无可行交单。` };
}

// ---------------------------------------------------------------------------
// 机时单：可追溯空行接触对胶垫与纸格的变化，并能复现清稿
// ---------------------------------------------------------------------------
export function replay(job, actions) {
    let state = initialState(job);
    for (const action of actions) {
        const result = action.kind === '等待'
            ? tryWait(state, job, action.seconds)
            : action.kind === '空行'
                ? tryTransit(state, job, action.route)
                : tryStroke(state, job, job.strokes.find(s => s.id === action.stroke), action.reversed === true);
        if (!result.ok)
            throw new Error(result.reason);
        state = result.state;
    }
    return state;
}

export function timeSheet(state) {
    return state.trace.map(row => {
        if (row.kind === '空行')
            return `${row.time}s 空行至格${row.cell}（相位${row.phase}，垫${row.phase % 2}）` +
                row.events.map(e => describeContact(e)).join('');
        if (row.kind === '等待')
            return `${row.time}s 于格${row.cell}等待 ${row.seconds}s（轮不接纸）`;
        return `${row.time}s 落笔格${row.cell} ${row.color}（${row.stroke}${row.reversed ? '，反走' : ''}）`;
    });
}

function describeContact(e) {
    if (e.action === '转入')
        return `：垫${e.pad}带印${e.stamp.color}转入空格，垫清空，移印 ${e.stamp.dryAt}s 恰干`;
    if (e.action === '提走')
        return `：空垫${e.pad}提走仍湿原印${e.stamp.color}`;
    return `：垫${e.pad}空过`;
}

export function cleanProof(job, state) {
    const cells = [];
    for (let c = 0; c < job.cells; c++) {
        const stamp = state.cells.get(c);
        cells.push(stamp ? { cell: c, color: stamp.color, dryAt: stamp.dryAt, kind: stamp.kind } : { cell: c, empty: true });
    }
    return {
        deliveredAt: state.time,
        cells,
        pads: state.pads.map((p, i) => ({ pad: i, clear: p === null, carrying: p ? p.color : null })),
        strokes: [...state.used],
        acceptance: accepts(job, state),
    };
}
