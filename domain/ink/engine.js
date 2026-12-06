import { parseInkOrder, capacityViolations, EPS } from './input.js';
import { inkCrossings, wetRelease } from './wet.js';

export const NO_REFILL = -1;
const TIME_EPS = 1e-9;

// 一笔的两个方向候选：正向（素材给定顺序，dirRank=0）在前；可逆时反向（dirRank=1）。
export function orientationsOf(stroke) {
    const forward = {
        reversed: false, dirRank: 0, points: stroke.points,
        start: stroke.points[0], end: stroke.points[stroke.points.length - 1],
    };
    if (!stroke.reversible)
        return [forward];
    const points = stroke.points.slice().reverse();
    return [{ reversed: false, dirRank: 0, points: stroke.points, start: stroke.points[0], end: stroke.points.at(-1) },
        { reversed: true, dirRank: 1, points, start: points[0], end: points.at(-1) }];
}

function pointAt(strokeIndex, dirRank, spec) {
    const s = spec.strokeList[strokeIndex];
    const o = orientationsOf(s)[dirRank];
    return o.end;
}

function initialState(spec) {
    const ink = new Map(spec.pens.map(p => [p.id, p.initial]));
    const stock = spec.stations.map(st => {
        const m = new Map();
        for (const p of spec.pens)
            m.set(p.id, st.stock.get(p.id) ?? 0);
        return m;
    });
    return {
        mask: 0, time: 0, pos: spec.origin.slice(), lastPenId: null,
        ink, stock, dryAt: spec.strokeList.map(() => null),
        path: [], keys: [],
    };
}

function cloneState(state) {
    return {
        mask: state.mask, time: state.time, pos: state.pos.slice(), lastPenId: state.lastPenId,
        ink: new Map(state.ink),
        stock: state.stock.map(m => new Map(m)),
        dryAt: state.dryAt.slice(),
        path: state.path.slice(),
        keys: state.keys.slice(),
    };
}

// 计算一个步骤的全部时间片段与资源变化；不修改入参 state。
export function advance(spec, cross, state, strokeIndex, ori, refillChoice) {
    const stroke = spec.strokeList[strokeIndex];
    const pen = stroke.pen;
    const segments = [];
    let t = state.time;
    let pos = state.pos.slice();

    // 换笔：前后笔具不同则计一次换笔耗时（相同笔具不重复计费）。
    if (state.lastPenId !== null && state.lastPenId !== pen.id) {
        const start = t, end = t + spec.swapTime;
        segments.push({ kind: 'swap', fromPen: state.lastPenId, pen: pen.id, start, end, duration: spec.swapTime });
        t = end;
    }

    let refill = null;
    if (refillChoice !== NO_REFILL) {
        const station = spec.stations[refillChoice];
        if (!station)
            return { ok: false, reason: 'bad-station' };
        const available = state.stock[refillChoice].get(pen.id) ?? 0;
        if (available <= 0)
            return { ok: false, reason: 'no-stock' };
        const dTo = Math.hypot(pos[0] - station.at[0], pos[1] - station.at[1]);
        const travelTo = dTo / spec.travelSpeed;
        if (dTo > EPS)
            segments.push({
                kind: 'travel', purpose: 'to-station', from: pos.slice(), to: station.at.slice(),
                distance: dTo, speed: spec.travelSpeed, start: t, end: t + travelTo, duration: travelTo,
            });
        t += travelTo;
        pos = station.at.slice();

        const inkBefore = state.ink.get(pen.id);
        const stockBefore = available;
        const start = t, end = t + station.replaceTime;
        refill = {
            kind: 'refill', stationIndex: refillChoice, stationId: station.id, at: station.at.slice(),
            pen: pen.id, start, end, duration: station.replaceTime,
            waste: inkBefore, inkBefore, inkAfter: pen.capacity,
            stockBefore, stockAfter: stockBefore - 1,
        };
        segments.push(refill);
        t = end;
    }

    // 空走到落笔起点。
    const dStart = Math.hypot(pos[0] - ori.start[0], pos[1] - ori.start[1]);
    const travelStart = dStart / spec.travelSpeed;
    if (dStart > EPS)
        segments.push({
            kind: 'travel', purpose: 'to-stroke', from: pos.slice(), to: ori.start.slice(),
            distance: dStart, speed: spec.travelSpeed, start: t, end: t + travelStart, duration: travelStart,
        });
    t += travelStart;
    pos = ori.start.slice();
    const ready = t;

    // 湿碰等干（等干不耗墨）。
    const { releaseAt, wait, blockers } = wetRelease(cross, strokeIndex, state.dryAt, ready);
    if (wait > TIME_EPS)
        segments.push({ kind: 'wait', blockers: blockers.map(i => spec.strokeList[i].id), start: ready, end: releaseAt, duration: wait });
    t = releaseAt;

    const inkBeforeDraw = refill ? pen.capacity : state.ink.get(pen.id);
    if (inkBeforeDraw + EPS < stroke.need)
        return { ok: false, reason: 'ink-insufficient', inkBefore: inkBeforeDraw, need: stroke.need };

    const drawDuration = stroke.distance / pen.speed;
    const drawStart = t, drawEnd = t + drawDuration;
    const inkAfterDraw = inkBeforeDraw - stroke.need;
    const draw = {
        kind: 'draw', strokeIndex, id: stroke.id, pen: pen.id,
        direction: ori.reversed ? 'reverse' : 'forward', dirRank: ori.dirRank,
        reversed: ori.reversed, points: ori.points.map(p => p.slice()),
        length: stroke.distance, speed: pen.speed,
        inkUsed: stroke.need, inkBefore: inkBeforeDraw, inkAfter: inkAfterDraw,
        start: drawStart, end: drawEnd, duration: drawDuration,
        from: ori.start.slice(), to: ori.end.slice(),
    };
    segments.push(draw);

    const key = [stroke.index, ori.dirRank, refillChoice];
    const step = { strokeIndex, refillChoice, key, ori, segments, refill, draw };
    const next = cloneState(state);
    next.mask = state.mask | (1 << strokeIndex);
    next.time = drawEnd;
    next.pos = ori.end.slice();
    next.lastPenId = pen.id;
    next.ink.set(pen.id, inkAfterDraw);
    if (refill)
        next.stock[refillChoice].set(pen.id, refill.stockAfter);
    next.dryAt[strokeIndex] = drawEnd + pen.dry;
    next.path = [...state.path, step];
    next.keys = [...state.keys, key];

    return { ok: true, step, next, end: drawEnd };
}

function refillChoices(spec, state, stroke) {
    const choices = [NO_REFILL];
    for (let i = 0; i < spec.stations.length; i++) {
        if ((state.stock[i].get(stroke.pen.id) ?? 0) > 0)
            choices.push(i);
    }
    return choices;
}

// 下界构造：
//  routeLB：忽略换囊/换笔/等干与墨量，仅算空程 + 落笔的最短续时（Held-Karp 记忆化）。
//  lowerBound：在 routeLB 上叠加“剩余必换囊数”的库存平衡下界，以及每个换囊边界
//  最小额外行程增量 + 最少换囊时长的最便宜 r 项之和（松弛但严格不超过真实开销）。
function makeBounds(spec) {
    const routeCache = new Map();
    const costCache = new Map();
    const drawDur = s => s.distance / s.pen.speed;
    const v = spec.travelSpeed;
    const tauMin = new Map(spec.pens.map(p => [
        p.id, spec.stations.length ? Math.min(...spec.stations.map(st => st.replaceTime)) : 0,
    ]));

    const anchorPoint = (anchorIndex, dirRank) =>
        anchorIndex < 0 ? spec.origin : pointAt(anchorIndex, dirRank, spec);

    function routeLB(mask, anchorIndex, dirRank) {
        if (mask === 0)
            return 0;
        const key = `${mask}|${anchorIndex}|${dirRank}`;
        const hit = routeCache.get(key);
        if (hit !== undefined)
            return hit;
        const anchor = anchorPoint(anchorIndex, dirRank);
        let best = Infinity;
        let m = mask;
        while (m) {
            const bit = m & -m;
            const j = bitToIndex(bit);
            m ^= bit;
            const stroke = spec.strokeList[j];
            for (const ori of orientationsOf(stroke)) {
                const leg = Math.hypot(anchor[0] - ori.start[0], anchor[1] - ori.start[1]) / v;
                const rest = routeLB(mask ^ bit, j, ori.dirRank);
                const value = leg + drawDur(stroke) + rest;
                if (value < best)
                    best = value;
            }
        }
        routeCache.set(key, best);
        return best;
    }

    function refillCosts(mask, anchorIndex, dirRank) {
        const key = `${mask}|${anchorIndex}|${dirRank}`;
        const hit = costCache.get(key);
        if (hit)
            return hit;
        const anchor = anchorPoint(anchorIndex, dirRank);
        const endpoints = [anchor];
        let m = mask;
        while (m) {
            const bit = m & -m;
            const j = bitToIndex(bit);
            m ^= bit;
            const pts = spec.strokeList[j].points;
            endpoints.push(pts[0], pts[pts.length - 1]);
        }
        const byPen = new Map(spec.pens.map(p => [p.id, []]));
        m = mask;
        while (m) {
            const bit = m & -m;
            const j = bitToIndex(bit);
            m ^= bit;
            const stroke = spec.strokeList[j];
            let bestDelta = Infinity;
            for (const ori of orientationsOf(stroke)) {
                for (const st of spec.stations) {
                    for (const a of endpoints) {
                        const via = Math.hypot(a[0] - st.at[0], a[1] - st.at[1]) / v
                            + Math.hypot(st.at[0] - ori.start[0], st.at[1] - ori.start[1]) / v;
                        const direct = Math.hypot(a[0] - ori.start[0], a[1] - ori.start[1]) / v;
                        const delta = via - direct;
                        if (delta < bestDelta)
                            bestDelta = delta;
                    }
                }
            }
            if (!Number.isFinite(bestDelta))
                bestDelta = 0;
            byPen.get(stroke.pen.id).push(Math.max(0, bestDelta) + (tauMin.get(stroke.pen.id) ?? 0));
        }
        for (const arr of byPen.values())
            arr.sort((a, b) => a - b);
        costCache.set(key, byPen);
        return byPen;
    }

    function lowerBound(state, remaining, anchorIdx, anchorDir) {
        let value = state.time + routeLB(remaining, anchorIdx, anchorDir);
        if (remaining === 0)
            return value;
        const costs = refillCosts(remaining, anchorIdx, anchorDir);
        for (const pen of spec.pens) {
            let need = 0;
            let count = 0;
            let m = remaining;
            while (m) {
                const bit = m & -m;
                const j = bitToIndex(bit);
                m ^= bit;
                if (spec.strokeList[j].pen.id === pen.id) {
                    need += spec.strokeList[j].need;
                    count += 1;
                }
            }
            if (!count)
                continue;
            const ink = state.ink.get(pen.id) ?? pen.initial;
            const r = Math.max(0, Math.ceil((need - ink) / pen.capacity - 1e-9));
            if (r > 0) {
                const arr = costs.get(pen.id) ?? [];
                for (let k = 0; k < Math.min(r, arr.length); k++)
                    value += arr[k];
            }
        }
        return value;
    }

    return { routeLB, lowerBound };
}

function bitToIndex(bit) {
    return 31 - Math.clz32(bit);
}

export function comparePlans(a, b) {
    if (a.optCount !== b.optCount)
        return b.optCount - a.optCount;
    if (Math.abs(a.end - b.end) > TIME_EPS)
        return a.end - b.end;
    const len = Math.max(a.keys.length, b.keys.length);
    for (let i = 0; i < len; i++) {
        const ka = a.keys[i] ?? [Number.MAX_SAFE_INTEGER];
        const kb = b.keys[i] ?? [Number.MAX_SAFE_INTEGER];
        for (let d = 0; d < 3; d++) {
            const x = ka[d] ?? Number.MAX_SAFE_INTEGER;
            const y = kb[d] ?? Number.MAX_SAFE_INTEGER;
            if (x !== y)
                return x - y;
        }
    }
    return 0;
}

// 贪心前驱：按每一步最早完成时刻局部择路，给分支定界提供高质量 incumbent。
function greedyPlan(spec, cross, setMask, budget) {
    let state = initialState(spec);
    const steps = [];
    let guard = 0;
    while (state.mask !== setMask) {
        if (++guard > spec.strokeList.length + 2)
            return null;
        const candidates = [];
        for (let i = 0; i < spec.strokeList.length; i++) {
            if (state.mask & (1 << i) || !(setMask & (1 << i)))
                continue;
            for (const ori of orientationsOf(spec.strokeList[i])) {
                for (const rc of refillChoices(spec, state, spec.strokeList[i])) {
                    const r = advance(spec, cross, state, i, ori, rc);
                    if (!r.ok || r.end > budget + EPS)
                        continue;
                    candidates.push({ r, key: [spec.strokeList[i].index, ori.dirRank, rc] });
                }
            }
        }
        if (!candidates.length)
            return null;
        candidates.sort((a, b) => a.r.end - b.r.end || compareKey(a.key, b.key));
        const chosen = candidates[0];
        state = chosen.r.next;
        steps.push(chosen.r.step);
    }
    return finalizePlan(state, steps, spec);
}

function compareKey(a, b) {
    for (let d = 0; d < 3; d++) {
        if (a[d] !== b[d])
            return a[d] - b[d];
    }
    return 0;
}

function compareKeySeq(ka, kb) {
    const len = Math.max(ka.length, kb.length);
    for (let i = 0; i < len; i++) {
        const c = compareKey(ka[i] ?? [Number.MAX_SAFE_INTEGER], kb[i] ?? [Number.MAX_SAFE_INTEGER]);
        if (c !== 0)
            return c;
    }
    return 0;
}

// 前缀状态 D 是否在所有未来相关的资源/时刻维度上支配 S：时刻更早、各笔余墨更多、
// 各座库存更多、已画笔划干时刻更早。字典序条件由调用方按搜索阶段叠加。
function resourceDominates(d, s, spec) {
    if (d.time > s.time + TIME_EPS)
        return false;
    for (const pen of spec.pens)
        if ((d.ink.get(pen.id) ?? 0) < (s.ink.get(pen.id) ?? 0) - EPS)
            return false;
    for (let si = 0; si < spec.stations.length; si++)
        for (const pen of spec.pens)
            if ((d.stock[si].get(pen.id) ?? 0) < (s.stock[si].get(pen.id) ?? 0) - EPS)
                return false;
    for (let i = 0; i < spec.strokeList.length; i++) {
        const dd = d.dryAt[i], ss = s.dryAt[i];
        if (ss != null && (dd == null || dd > ss + TIME_EPS))
            return false;
    }
    return true;
}

// 带字典序的支配：资源支配且前缀键序列不更靠后，才能在精搜阶段安全剪枝。
function dominatesForOrder(d, s, spec) {
    return resourceDominates(d, s, spec) && compareKeySeq(d.keys, s.keys) <= 0;
}

function finalizePlan(state, steps, spec) {
    let optCount = 0;
    for (const st of steps)
        if (!spec.strokeList[st.strokeIndex].required)
            optCount += 1;
    return { end: state.time, keys: steps.map(st => st.key), steps, optCount, mask: state.mask };
}

// 对一个固定笔划集合求最优执行方案（集合内每笔必画）。
// 目标：完工最早；时刻并列时按 工单笔划序号 → 笔向（正向先于反向）→ 补墨座序号（不补最先）字典序。
// 记忆化分支定界 DFS：强化下界含换囊数与换囊绕行代价；同格前缀帕累托支配剪枝。
// 两阶段：先以“只比完工”的资源支配求最短完工 T*；再在 T*+ε 带宽内做带字典序的精搜。
const TIE_CAP_EPS = 1e-7;

export function solveFixedSet(spec, cross, setMask, budget, mode = 'full') {
    const phase1 = runFixedDFS(spec, cross, setMask, budget, false);
    if (!phase1)
        return null;
    // mode='time'：只返回最短完工方案（键无关支配，快），供跨子集筛选。
    if (mode === 'time')
        return phase1;
    const cap = Number.isFinite(budget) ? Math.min(budget, phase1.end + TIE_CAP_EPS) : phase1.end + TIE_CAP_EPS;
    const phase2 = runFixedDFS(spec, cross, setMask, cap, true);
    return phase2 ?? phase1;
}

function runFixedDFS(spec, cross, setMask, budget, tieBreak) {
    const n = spec.strokeList.length;
    const bounds = makeBounds(spec);
    let best = greedyPlan(spec, cross, setMask, budget);
    let nodes = 0;
    let lbCuts = 0;
    let domCuts = 0;
    const cells = new Map();

    const dominates = (d, s) => tieBreak
        ? dominatesForOrder(d, s, spec)
        : resourceDominates(d, s, spec);

    function consider(state, steps) {
        const plan = finalizePlan(state, steps, spec);
        if (!best) {
            best = plan;
            return;
        }
        if (tieBreak ? comparePlans(plan, best) < 0 : plan.end < best.end)
            best = plan;
    }

    function dfs(state, steps) {
        nodes += 1;
        if (state.mask === setMask) {
            consider(state, steps);
            return;
        }
        const remaining = setMask ^ state.mask;
        const lastStep = state.path.length ? state.path[state.path.length - 1] : null;
        const anchorIdx = lastStep ? lastStep.strokeIndex : -1;
        const anchorDir = lastStep ? lastStep.ori.dirRank : 0;
        const lower = bounds.lowerBound(state, remaining, anchorIdx, anchorDir);

        // 预算下界 / incumbent 定界（lowerBound 为严格下界）。
        if (Number.isFinite(budget) && lower > budget + EPS) {
            lbCuts += 1;
            return;
        }
        if (best && lower > best.end + TIME_EPS) {
            lbCuts += 1;
            return;
        }
        // 同格（同已画集合、同末笔同方向→同末点）前缀的支配剪枝。
        const cellKey = `${state.mask}|${anchorIdx}|${anchorDir}`;
        const list = cells.get(cellKey) ?? [];
        for (const d of list) {
            if (dominates(d, state)) {
                domCuts += 1;
                return;
            }
        }
        const survivors = list.filter(d => !dominates(state, d));
        survivors.push(state);
        cells.set(cellKey, survivors);

        const candidates = [];
        for (let i = 0; i < n; i++) {
            if (!(remaining & (1 << i)))
                continue;
            const stroke = spec.strokeList[i];
            for (const ori of orientationsOf(stroke)) {
                for (const rc of refillChoices(spec, state, stroke)) {
                    const r = advance(spec, cross, state, i, ori, rc);
                    if (!r.ok || r.end > budget + EPS)
                        continue;
                    candidates.push({ r, key: [stroke.index, ori.dirRank, rc] });
                }
            }
        }
        candidates.sort((a, b) => a.r.end - b.r.end || compareKey(a.key, b.key));
        for (const c of candidates)
            dfs(c.r.next, c.r.next.path);
    }

    dfs(initialState(spec), []);
    if (best)
        best.search = { nodes, lbCuts, domCuts, tieBreak };
    return best;
}

// 单支笔在给定必画笔划序列上的最少换囊数（子集帕累托 DP），用于“放开工时”库存诊断。
export function minimumRefillsForPen(pen, strokes) {
    const k = strokes.length;
    if (k === 0)
        return 0;
    const dp = Array.from({ length: 1 << k }, () => []);
    dp[0] = [{ r: 0, ink: pen.initial }];
    for (let mask = 0; mask < (1 << k); mask++) {
        dp[mask] = pruneLabels(dp[mask]);
        const labels = dp[mask];
        for (let j = 0; j < k; j++) {
            if (mask & (1 << j))
                continue;
            const d = strokes[j].need;
            const nextMask = mask | (1 << j);
            for (const label of labels) {
                if (label.ink + EPS >= d)
                    dp[nextMask].push({ r: label.r, ink: label.ink - d });
                if (pen.capacity + EPS >= d)
                    dp[nextMask].push({ r: label.r + 1, ink: pen.capacity - d });
            }
        }
    }
    const full = pruneLabels(dp[(1 << k) - 1]);
    if (!full.length)
        return Infinity;
    return Math.min(...full.map(l => l.r));
}

function pruneLabels(labels) {
    const unique = [];
    for (const l of labels) {
        if (!unique.some(u => u.r === l.r && Math.abs(u.ink - l.ink) < EPS))
            unique.push(l);
    }
    unique.sort((a, b) => a.r - b.r || b.ink - a.ink);
    const kept = [];
    let bestInk = -Infinity;
    for (const l of unique) {
        if (l.ink > bestInk + EPS) {
            kept.push(l);
            bestInk = l.ink;
        }
    }
    return kept;
}

function inventoryDiagnosis(spec) {
    const requiredByPen = new Map(spec.pens.map(p => [p.id, []]));
    for (const s of spec.strokeList)
        if (s.required)
            requiredByPen.get(s.pen.id).push(s);
    const perPen = [];
    let shortage = false;
    for (const pen of spec.pens) {
        const list = requiredByPen.get(pen.id);
        const needed = minimumRefillsForPen(pen, list);
        let available = 0;
        const byStation = spec.stations.map(st => {
            const n = st.stock.get(pen.id) ?? 0;
            available += n;
            return { station: st.id, cartridges: n };
        });
        const short = needed > available;
        if (short)
            shortage = true;
        perPen.push({ pen: pen.id, requiredStrokes: list.map(s => s.id), minimumRefills: needed, availableCartridges: available, byStation, shortage: short });
    }
    return { shortage, perPen };
}

// 对一个候选笔划集合做“放开工时”的资源可行性预检：按笔具分别求最少换囊数，
// 与各补墨座该笔库存合计比较。不满足则该集合在任何工时下都不可交付，可跳过精确排程。
function setResourceFeasible(spec, mask) {
    const byPen = new Map(spec.pens.map(p => [p.id, []]));
    let m = mask;
    while (m) {
        const bit = m & -m;
        const i = bitToIndex(bit);
        m ^= bit;
        byPen.get(spec.strokeList[i].pen.id).push(spec.strokeList[i]);
    }
    for (const pen of spec.pens) {
        const list = byPen.get(pen.id);
        if (!list.length)
            continue;
        const needed = minimumRefillsForPen(pen, list);
        let stock = 0;
        for (const st of spec.stations)
            stock += st.stock.get(pen.id) ?? 0;
        if (!Number.isFinite(needed) || needed > stock)
            return false;
    }
    return true;
}

// 候选集合在根状态下的强化下界（不含湿碰/换笔；严格不超过该集合任意方案的完工）。
function rootLowerBound(spec, mask) {
    const bounds = makeBounds(spec);
    return bounds.lowerBound(initialState(spec), mask, -1, 0);
}

// 子集遍历的廉价启发式分数：落笔长度 + 各笔最近端点到起点的距离，越小越可能早完工。
function subsetHeuristic(spec, mask) {
    let score = 0;
    let m = mask;
    while (m) {
        const bit = m & -m;
        const i = bitToIndex(bit);
        m ^= bit;
        const s = spec.strokeList[i];
        score += s.distance;
        const p0 = s.points[0], p1 = s.points[s.points.length - 1];
        score += Math.min(Math.hypot(spec.origin[0] - p0[0], spec.origin[1] - p0[1]),
            Math.hypot(spec.origin[0] - p1[0], spec.origin[1] - p1[1]));
    }
    return score;
}

// 顶层求解：先保必画，再最大化选画数量，再最早完工，再字典序在先。
export function solveSpec(spec) {
    const cross = inkCrossings(spec.strokeList);
    const requiredMask = spec.strokeList.reduce((m, s, i) => m | (s.required ? 1 << i : 0), 0);
    const optionalIndices = spec.strokeList.map((s, i) => (s.required ? -1 : i)).filter(i => i >= 0);

    // 诊断一：必画单笔耗墨超过容量。
    const overCapacity = capacityViolations(spec);
    if (overCapacity.length)
        return reject(spec, 'stroke_over_capacity', `必画笔「${overCapacity.map(s => s.id).join('、')}」单笔耗墨超过笔容量，补囊补到上限也画不完整笔。`, {
            strokes: overCapacity.map(s => ({ id: s.id, pen: s.pen.id, length: s.distance, inkNeed: s.need, capacity: s.pen.capacity })),
        });

    // 预算内的必画方案（空必画集对应空方案）。
    const mandatory = solveFixedSet(spec, cross, requiredMask, spec.budget);
    if (mandatory) {
        let best = mandatory;
        let chosenOptionalCount = 0;
        // 选画数量从多到少：首个存在可行子集的数量即最优；同数量内取完工最早、次序在先者。
        for (let q = optionalIndices.length; q >= 1; q--) {
            const subsetMasks = combinations(optionalIndices, q)
                .map(subset => ({
                    subset,
                    mask: requiredMask | subset.reduce((mm, i) => mm | (1 << i), 0),
                }))
                .filter(c => setResourceFeasible(spec, c.mask))
                .sort((a, b) => subsetHeuristic(spec, a.mask) - subsetHeuristic(spec, b.mask));

            // 第一轮：每个子集只求最短完工（键无关），并以根下界跳过明显更慢者。
            const screened = [];
            let tMin = Infinity;
            for (const { mask } of subsetMasks) {
                if (Number.isFinite(tMin) && rootLowerBound(spec, mask) > tMin + TIME_EPS)
                    continue;
                const timePlan = solveFixedSet(spec, cross, mask, spec.budget, 'time');
                if (!timePlan)
                    continue;
                screened.push({ mask, timePlan, end: timePlan.end });
                if (timePlan.end < tMin)
                    tMin = timePlan.end;
            }
            if (!screened.length)
                continue;

            // 第二轮：仅对完工与全局最短并列（EPS 带内）的子集做完整字典序精搜。
            let qBest = null;
            for (const s of screened.filter(x => x.end <= tMin + TIME_EPS)) {
                const full = solveFixedSet(spec, cross, s.mask, spec.budget, 'full');
                const plan = full ?? s.timePlan;
                if (!qBest || comparePlans(plan, qBest) < 0)
                    qBest = plan;
            }
            if (qBest) {
                best = qBest;
                chosenOptionalCount = q;
                break;
            }
        }
        return accept(spec, best, chosenOptionalCount);
    }

    // 必画在预算内无解：诊断二（放开工时后的库存）与诊断三（工时）。
    const inventory = inventoryDiagnosis(spec);
    if (inventory.shortage)
        return reject(spec, 'inventory_shortage', '放开工时后，按各笔具最少换囊需求核算，补墨座库存仍不足以画齐必画笔。', { inventory });

    const fastest = solveFixedSet(spec, cross, requiredMask, Infinity);
    return reject(spec, 'insufficient_time', `预算 ${spec.budget} 秒内无法画齐必画笔；最快完工需 ${formatSeconds(fastest?.end)} 秒。`, {
        budget: spec.budget,
        fastestCompletion: fastest ? fastest.end : null,
        fastestCompletionText: fastest ? formatExpression(fastest.end) : null,
        shortfall: fastest ? Math.max(0, fastest.end - spec.budget) : null,
        inventory,
    });
}

// 执行一段外部给定的决策序列（用于核对/下发前仿真）。decisions 按执行顺序：
// [{ stroke: 'A' 或下标, direction?: 'forward'|'reverse', refill?: '座id' 或下标 或 null }]
export function executeDecisions(rawSpec, decisions) {
    const spec = parseInkOrder(rawSpec);
    const cross = inkCrossings(spec.strokeList);
    let state = initialState(spec);
    const steps = [];
    for (const d of decisions) {
        const strokeIndex = resolveStroke(spec, d.stroke);
        const stroke = spec.strokeList[strokeIndex];
        const oris = orientationsOf(stroke);
        let ori = oris[0];
        if (d.direction === 'reverse') {
            ori = oris.find(o => o.reversed);
            if (!ori)
                throw new Error(`笔划「${stroke.id}」为单向，不能反向。`);
        }
        let rc = NO_REFILL;
        if (d.refill !== undefined && d.refill !== null) {
            rc = typeof d.refill === 'number' ? d.refill : spec.stations.findIndex(st => st.id === d.refill);
            if (rc < 0)
                throw new Error(`未知补墨座「${d.refill}」。`);
        }
        const r = advance(spec, cross, state, strokeIndex, ori, rc);
        if (!r.ok)
            return { ok: false, reason: r.reason, at: stroke.id, state };
        state = r.next;
        steps.push(r.step);
    }
    const plan = finalizePlan(state, steps, spec);
    return { ok: true, plan, record: buildRecord(spec, plan) };
}

function resolveStroke(spec, ref) {
    if (typeof ref === 'number')
        return ref;
    const i = spec.strokeList.findIndex(s => s.id === ref);
    if (i < 0)
        throw new Error(`未知笔划「${ref}」。`);
    return i;
}

function combinations(items, k) {
    const out = [];
    const rec = (start, pick) => {
        if (pick.length === k) {
            out.push(pick.slice());
            return;
        }
        for (let i = start; i < items.length; i++) {
            pick.push(items[i]);
            rec(i + 1, pick);
            pick.pop();
        }
    };
    rec(0, []);
    return out;
}

export function formatSeconds(value, places = 4) {
    if (!Number.isFinite(value))
        return '—';
    return Number(value.toFixed(places)).toString();
}

// 把数值尝试还原为 n + √m 的直观表达（仅用于诊断文案；记录中同时保留精确数值）。
function formatExpression(value) {
    const int = Math.round(value);
    for (let m = 1; m <= 40; m++) {
        const base = value - Math.sqrt(m);
        const n = Math.round(base);
        if (Math.abs(base - n) < 1e-8 && Number.isInteger(n) && n >= 0)
            return `${n}+√${m}`;
    }
    return formatSeconds(value, 6);
}

function stationInventories(spec, plan) {
    return spec.stations.map((st, si) => {
        const initial = {};
        const remaining = {};
        const used = {};
        for (const p of spec.pens) {
            initial[p.id] = st.stock.get(p.id) ?? 0;
            remaining[p.id] = initial[p.id];
            used[p.id] = 0;
        }
        for (const step of plan.steps) {
            if (step.refill && step.refill.stationIndex === si) {
                const pid = step.refill.pen;
                remaining[pid] = step.refill.stockAfter;
                used[pid] += 1;
            }
        }
        return { id: st.id, at: st.at.slice(), replaceTime: st.replaceTime, initial, remaining, used };
    });
}

export function buildRecord(spec, plan) {
    const actions = [];
    let seq = 0;
    for (const step of plan.steps)
        for (const seg of step.segments)
            actions.push({ seq: seq++, ...seg });
    const refills = plan.steps.map(s => s.refill).filter(Boolean);
    const strokeResults = plan.steps.map(step => ({
        order: step.draw.strokeIndex,
        id: step.draw.id,
        pen: step.draw.pen,
        direction: step.draw.direction,
        reversed: step.draw.reversed,
        points: step.draw.points.map(p => p.slice()),
        length: step.draw.length,
        duration: step.draw.duration,
        start: step.draw.start,
        end: step.draw.end,
        inkUsed: step.draw.inkUsed,
        inkBefore: step.draw.inkBefore,
        endInk: step.draw.inkAfter,
        endPoint: step.draw.to.slice(),
    }));
    const totals = { travel: 0, swap: 0, replace: 0, wait: 0, paint: 0, travelDistance: 0 };
    for (const a of actions) {
        if (a.kind === 'travel') { totals.travel += a.duration; totals.travelDistance += a.distance; }
        else if (a.kind === 'swap') totals.swap += a.duration;
        else if (a.kind === 'refill') totals.replace += a.duration;
        else if (a.kind === 'wait') totals.wait += a.duration;
        else if (a.kind === 'draw') totals.paint += a.duration;
    }
    const selected = strokeResults.map(r => r.id);
    const mandatorySelected = strokeResults.filter(r => spec.strokeList[r.order].required).length;
    const optionalSelected = strokeResults.filter(r => !spec.strokeList[r.order].required).length;
    return {
        schema: 'ink-machine-record/1',
        status: 'accepted',
        unit: 's',
        origin: spec.origin.slice(),
        budget: spec.budget,
        completion: plan.end,
        completionText: formatExpression(plan.end),
        totals: { ...totals, completion: plan.end },
        selected,
        mandatoryCount: spec.strokeList.filter(s => s.required).length,
        mandatorySelected,
        optionalCount: spec.strokeList.filter(s => !s.required).length,
        optionalSelected,
        actions,
        refills: refills.map(r => ({ ...r, at: r.at.slice() })),
        strokeResults,
        stationInventories: stationInventories(spec, plan),
        draft: {
            strokes: strokeResults.map(r => ({ id: r.id, pen: r.pen, direction: r.direction, points: r.points })),
            stations: spec.stations.map(st => ({ id: st.id, at: st.at.slice() })),
            origin: spec.origin.slice(),
        },
        tieKey: plan.keys,
    };
}

function accept(spec, plan, optionalChosen) {
    const record = buildRecord(spec, plan);
    record.optionalChosen = optionalChosen;
    return record;
}

function reject(spec, reason, message, diagnosis) {
    return {
        schema: 'ink-machine-record/1',
        status: 'rejected',
        reason,
        reasonLabel: {
            stroke_over_capacity: '必画单笔超容量',
            inventory_shortage: '放开工时仍缺库存',
            insufficient_time: '工时不足',
        }[reason],
        message,
        unit: 's',
        origin: spec.origin.slice(),
        budget: spec.budget,
        completion: null,
        actions: [],
        refills: [],
        strokeResults: [],
        draft: null,
        // 退单不扣库存、不下发动作：各座库存原样回看。
        stationInventories: spec.stations.map(st => {
            const initial = {};
            for (const p of spec.pens)
                initial[p.id] = st.stock.get(p.id) ?? 0;
            return { id: st.id, at: st.at.slice(), replaceTime: st.replaceTime, initial: { ...initial }, remaining: { ...initial }, used: {} };
        }),
        diagnosis,
    };
}

export function solveInkOrder(raw) {
    const spec = parseInkOrder(raw);
    return solveSpec(spec);
}
