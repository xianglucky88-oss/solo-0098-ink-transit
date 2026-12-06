import test from 'node:test';
import assert from 'node:assert/strict';
import {
    solveInkOrder, executeDecisions, acceptanceOrder, drawAThenRefillDecisions,
    solveFixedSet, parseInkOrder, inkCrossings, renderMachineSheet, inkDraftSvg,
    minimumRefillsForPen,
} from '../domain/ink/index.js';

const approx = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const SQRT5 = Math.sqrt(5);

function base(overrides = {}) {
    return {
        version: 1,
        origin: [0, 0],
        budget: 100,
        travelSpeed: 1,
        swapTime: 0,
        pens: [{ id: 'P', capacity: 4, initial: 2, rate: 1, speed: 1, dry: 0, group: '同墨' }],
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 1 } }],
        strokes: [
            { id: 'A', pen: 'P', points: [[1, 0], [2, 0]], required: true, reversible: false },
            { id: 'B', pen: 'P', points: [[0, 1], [0, 4]], required: true, reversible: false },
        ],
        ...overrides,
    };
}

test('验收：预算 8.5 先补再画 A、B，6+√5 完工，A 余墨 3，库存 0', () => {
    const r = solveInkOrder(acceptanceOrder(8.5));
    assert.equal(r.status, 'accepted');
    assert.deepEqual(r.selected, ['A', 'B']);
    approx(r.completion, 6 + SQRT5);
    assert.equal(r.completionText, '6+√5');
    assert.equal(r.totals.replace, 1);
    approx(r.totals.travelDistance, 1 + SQRT5);
    approx(r.totals.paint, 4);

    const ref = r.refills[0];
    assert.deepEqual([ref.stationId, ...ref.at], ['补墨座', 0, 0]);
    approx(ref.start, 0); approx(ref.end, 1);
    approx(ref.waste, 2); approx(ref.inkBefore, 2); approx(ref.inkAfter, 4);
    assert.equal(ref.stockBefore, 1); assert.equal(ref.stockAfter, 0);

    const A = r.strokeResults.find(s => s.id === 'A');
    const B = r.strokeResults.find(s => s.id === 'B');
    approx(A.start, 2); approx(A.end, 3); approx(A.endInk, 3);
    approx(B.start, 3 + SQRT5); approx(B.end, 6 + SQRT5); approx(B.endInk, 0);

    assert.equal(r.stationInventories[0].initial.P, 1);
    assert.equal(r.stationInventories[0].remaining.P, 0);
    assert.equal(r.stationInventories[0].used.P, 1);

    // 机时单与 SVG 均可生成且包含关键信息。
    const sheet = renderMachineSheet(r);
    assert.match(sheet, /废墨 2/);
    assert.match(sheet, /A（P，正向）.*收笔余墨 3/s);
    const svg = inkDraftSvg(r);
    assert.match(svg, /<svg/);
    assert.match(svg, /补墨座/);
});

test('旁证：先画 A 再补 B 需 9 秒，废墨 1，B 收笔余墨 1', () => {
    const out = executeDecisions(acceptanceOrder(8.5), drawAThenRefillDecisions);
    assert.equal(out.ok, true);
    approx(out.record.completion, 9);
    const ref = out.record.refills[0];
    approx(ref.waste, 1);
    assert.equal(ref.stationId, '补墨座');
    approx(out.record.strokeResults.find(s => s.id === 'B').endInk, 1);
    assert.equal(out.record.stationInventories[0].remaining.P, 0);
});

test('验收：预算 8 退单，诊断工时不足，不扣库存、不下发动作、无清稿', () => {
    const r = solveInkOrder(acceptanceOrder(8));
    assert.equal(r.status, 'rejected');
    assert.equal(r.reason, 'insufficient_time');
    assert.equal(r.reasonLabel, '工时不足');
    assert.deepEqual(r.actions, []);
    assert.deepEqual(r.refills, []);
    assert.deepEqual(r.strokeResults, []);
    assert.equal(r.draft, null);
    assert.equal(r.stationInventories[0].remaining.P, 1);
    assert.equal(r.stationInventories[0].initial.P, 1);
    approx(r.diagnosis.fastestCompletion, 6 + SQRT5);
    assert.ok(r.diagnosis.shortfall > 0);
    const sheet = renderMachineSheet(r);
    assert.match(sheet, /【退单】工时不足/);
    assert.match(sheet, /库存未扣减/);
});

test('诊断一：必画单笔耗墨超过容量', () => {
    const r = solveInkOrder(base({
        budget: 100,
        pens: [{ id: 'P', capacity: 2, initial: 2, rate: 1, speed: 1 }],
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 9 } }],
        strokes: [base().strokes[1]], // B 长 3 > 容量 2
    }));
    assert.equal(r.status, 'rejected');
    assert.equal(r.reason, 'stroke_over_capacity');
    assert.deepEqual(r.actions, []);
    assert.equal(r.diagnosis.strokes[0].id, 'B');
    assert.equal(r.stationInventories[0].remaining.P, 9);
});

test('诊断二：放开工时仍缺库存', () => {
    const r = solveInkOrder(base({
        budget: 100,
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 0 } }],
        strokes: [base().strokes[1]], // B 长 3、初余 2、容量 4：至少需 1 囊
    }));
    assert.equal(r.status, 'rejected');
    assert.equal(r.reason, 'inventory_shortage');
    assert.equal(r.diagnosis.inventory.perPen[0].minimumRefills, 1);
    assert.equal(r.diagnosis.inventory.perPen[0].availableCartridges, 0);
    assert.equal(r.stationInventories[0].remaining.P, 0);
});

test('诊断优先级：超容量优先于缺库存与工时', () => {
    const r = solveInkOrder(base({
        budget: 1,
        pens: [{ id: 'P', capacity: 1, initial: 1, rate: 1, speed: 1 }],
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 0 } }],
        strokes: [{ id: 'X', pen: 'P', points: [[0, 0], [9, 0]], required: true }],
    }));
    assert.equal(r.reason, 'stroke_over_capacity');
});

test('选画最大化：宽松预算纳入全部选画笔；预算收紧时优先保必画', () => {
    const raw = base({
        budget: 100,
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 3 } }],
        strokes: [
            ...base().strokes,
            { id: 'C', pen: 'P', points: [[3, 0], [4, 0]], required: false },
            { id: 'D', pen: 'P', points: [[5, 0], [6, 0]], required: false },
        ],
    });
    const r = solveInkOrder(raw);
    assert.equal(r.status, 'accepted');
    assert.equal(r.optionalSelected, 2);
    assert.deepEqual([...r.selected].sort(), ['A', 'B', 'C', 'D']);
    assert.ok(r.refills.length >= 1 && r.refills.length <= 3);
    // 库存扣减与换囊记录一致。
    const used = r.stationInventories.reduce((sum, st) => sum + Object.values(st.used).reduce((a, b) => a + b, 0), 0);
    assert.equal(used, r.refills.length);

    // 预算只够必画最快方案 8.236：选画笔全部放弃，仍交付必画。
    const tight = solveInkOrder(base({ budget: 8.3, strokes: [...base().strokes, { id: 'C', pen: 'P', points: [[3, 0], [4, 0]], required: false }] }));
    assert.equal(tight.status, 'accepted');
    assert.equal(tight.optionalSelected, 0);
    assert.deepEqual(tight.selected, ['A', 'B']);

    // 预算 8：必画都不够 → 退单，即使存在选画笔。
    const reject = solveInkOrder(base({ budget: 8, strokes: [...base().strokes, { id: 'C', pen: 'P', points: [[3, 0], [4, 0]], required: false }] }));
    assert.equal(reject.status, 'rejected');
    assert.equal(reject.reason, 'insufficient_time');
});

test('确定性：同素材重复求解结果逐字段一致', () => {
    const a = solveInkOrder(base({ budget: 12, stations: [
        { id: '座1', at: [0, 0], replaceTime: 1, stock: { P: 2 } },
        { id: '座2', at: [5, 5], replaceTime: 2, stock: { P: 2 } },
    ], strokes: [
        { id: 'A', pen: 'P', points: [[1, 0], [2, 0]], required: true, reversible: true },
        { id: 'B', pen: 'P', points: [[0, 1], [0, 4]], required: true, reversible: true },
        { id: 'C', pen: 'P', points: [[4, 4], [7, 4]], required: false, reversible: true },
    ] }));
    const b = solveInkOrder(JSON.parse(JSON.stringify(base({ budget: 12, stations: [
        { id: '座1', at: [0, 0], replaceTime: 1, stock: { P: 2 } },
        { id: '座2', at: [5, 5], replaceTime: 2, stock: { P: 2 } },
    ], strokes: [
        { id: 'A', pen: 'P', points: [[1, 0], [2, 0]], required: true, reversible: true },
        { id: 'B', pen: 'P', points: [[0, 1], [0, 4]], required: true, reversible: true },
        { id: 'C', pen: 'P', points: [[4, 4], [7, 4]], required: false, reversible: true },
    ] }))));
    assert.deepEqual(a.actions, b.actions);
    assert.deepEqual(a.strokeResults, b.strokeResults);
    assert.deepEqual(a.tieKey, b.tieKey);
});

test('湿碰规则：同墨组相交且未干的前笔阻挡落笔', () => {
    // 横笔 H 与竖笔 V 相交于 (1,1)；H 先画，干燥 10 秒，迫使 V 等待。
    const raw = base({
        budget: 100,
        pens: [{ id: 'P', capacity: 10, initial: 10, rate: 1, speed: 1, dry: 10, group: '同墨' }],
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 5 } }],
        strokes: [
            { id: 'H', pen: 'P', points: [[0, 1], [2, 1]], required: true, reversible: false },
            { id: 'V', pen: 'P', points: [[1, 0], [1, 2]], required: true, reversible: false },
        ],
    });
    const r = solveInkOrder(raw);
    assert.equal(r.status, 'accepted', r.message);
    const v = r.strokeResults.find(s => s.id === 'V');
    // H：起点 (0,1) 距原点 1 → 1s 空走，画 2s → H 完成 t=3，dryAt=13。
    // V 起点 (1,0)：H 收笔 (2,1) → (1,0) 距离 √2，ready≈3+√2≈4.414 < 13 → 等干到 13。
    assert.ok(v.start >= 13 - 1e-9, `V 落笔应在 H 干后，实际 ${v.start}`);
    const wait = r.actions.find(a => a.kind === 'wait');
    assert.ok(wait && wait.blockers.includes('H'));
    // 不同墨组不阻挡。
    const raw2 = base({
        budget: 100,
        pens: [
            { id: 'P', capacity: 10, initial: 10, rate: 1, speed: 1, dry: 10, group: 'A' },
            { id: 'Q', capacity: 10, initial: 10, rate: 1, speed: 1, dry: 10, group: 'B' },
        ],
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 5, Q: 5 } }],
        strokes: [
            { id: 'H', pen: 'P', points: [[0, 1], [2, 1]], required: true, reversible: false },
            { id: 'V', pen: 'Q', points: [[1, 0], [1, 2]], required: true, reversible: false },
        ],
    });
    const r2 = solveInkOrder(raw2);
    assert.equal(r2.status, 'accepted');
    assert.ok(!r2.actions.some(a => a.kind === 'wait'));
});

test('换笔耗时与余墨按笔具分别留存', () => {
    const raw = base({
        budget: 100,
        swapTime: 3,
        pens: [
            { id: 'P', capacity: 4, initial: 2, rate: 1, speed: 1 },
            { id: 'Q', capacity: 4, initial: 2, rate: 1, speed: 1 },
        ],
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 1, Q: 1 } }],
        strokes: [
            { id: 'A', pen: 'P', points: [[1, 0], [2, 0]], required: true, reversible: false },
            { id: 'B', pen: 'Q', points: [[0, 1], [0, 4]], required: true, reversible: false },
        ],
    });
    const r = solveInkOrder(raw);
    assert.equal(r.status, 'accepted', r.message);
    const swaps = r.actions.filter(a => a.kind === 'swap');
    assert.equal(swaps.length, 1);
    approx(swaps[0].duration, 3);
    assert.equal(swaps[0].fromPen, 'P');
    assert.equal(swaps[0].pen, 'Q');
    // Q 的初余 2 未被 P 的使用影响；B 长 3，需在 Q 侧补一囊。
    const qRefill = r.refills.find(x => x.pen === 'Q');
    assert.ok(qRefill, 'Q 笔应独立换囊');
    approx(qRefill.waste, 2);
    assert.equal(r.stationInventories[0].remaining.P, 1); // P 未补（初余够 A）
    assert.equal(r.stationInventories[0].remaining.Q, 0);
});

test('笔向候选：可逆笔划的反向可缩短空程并被采用', () => {
    // 墨量放开，只比几何：A 收笔恰在 B 的素材终点 (10,3)。
    const inkFree = {
        pens: [{ id: 'P', capacity: 100, initial: 100, rate: 1, speed: 1 }],
        stations: [],
    };
    const mk = reversible => base({
        budget: 100, ...inkFree,
        strokes: [
            { id: 'A', pen: 'P', points: [[0, 0], [10, 3]], required: true, reversible: false },
            { id: 'B', pen: 'P', points: [[10, 0], [10, 3]], required: true, reversible },
        ],
    });
    const fixed = solveInkOrder(mk(false));
    const rev = solveInkOrder(mk(true));
    assert.equal(fixed.status, 'accepted');
    assert.equal(rev.status, 'accepted');
    assert.ok(rev.completion < fixed.completion, `${rev.completion} 应短于 ${fixed.completion}`);
    const b = rev.strokeResults.find(s => s.id === 'B');
    assert.equal(b.direction, 'reverse');
    assert.deepEqual(b.points[0], [10, 3]); // 实际落笔路径为反向坐标
});

test('补墨座顺序：同刻并列时取序号在先的座', () => {
    // 两座同位置、同换囊时间、库存各 1；构造仅换囊座不同且完工时刻相同的对称局面，
    // 字典序应选中座1（索引 0）。
    const raw = base({
        budget: 100,
        stations: [
            { id: '座1', at: [0, 0], replaceTime: 1, stock: { P: 1 } },
            { id: '座2', at: [0, 0], replaceTime: 1, stock: { P: 1 } },
        ],
    });
    const r = solveInkOrder(raw);
    assert.equal(r.status, 'accepted');
    assert.equal(r.refills[0].stationId, '座1');
    assert.equal(r.stationInventories[0].remaining.P, 0);
    assert.equal(r.stationInventories[1].remaining.P, 1);
});

test('输入校验：超过 12 笔、未知笔具、重复标识、预算非法均报错', () => {
    assert.throws(() => parseInkOrder(base({ strokes: Array.from({ length: 13 }, (_, i) => ({ id: 'S' + i, pen: 'P', points: [[i, 0], [i + 1, 0]] })) })), /1–12/);
    assert.throws(() => parseInkOrder(base({ strokes: [{ id: 'X', pen: 'NOPE', points: [[0, 0], [1, 0]] }] })), /已知笔具/);
    assert.throws(() => parseInkOrder(base({ pens: [{ id: 'P', capacity: 4, initial: 9, rate: 1 }] })), /初余/);
    assert.throws(() => solveInkOrder({ version: 2 }), /version=1/);
    assert.throws(() => executeDecisions(acceptanceOrder(), [{ stroke: 'A', direction: 'reverse' }]), /单向/);
});

test('最少换囊 DP：库存平衡下界与精确计数一致', () => {
    const pen = { id: 'P', capacity: 4, initial: 2 };
    const mk = need => ({ need });
    assert.equal(minimumRefillsForPen(pen, [mk(1), mk(1), mk(1), mk(1), mk(1), mk(1)]), 1); // 初 2 画 2，一囊补 4 画完
    assert.equal(minimumRefillsForPen(pen, [mk(3), mk(3)]), 2);
    assert.equal(minimumRefillsForPen(pen, [mk(3), mk(1)]), 1);
    assert.equal(minimumRefillsForPen(pen, [mk(4), mk(4)]), 2); // 初余 2 不足以画首笔 4，先补
});

test('12 笔规模在宽松预算下可在数秒内精确求解', () => {
    const strokes = Array.from({ length: 12 }, (_, i) => ({
        id: 'S' + i, pen: 'P',
        points: [[(i % 4) * 3, Math.floor(i / 4) * 3], [(i % 4) * 3 + 1, Math.floor(i / 4) * 3]],
        required: true, reversible: true,
    }));
    const raw = base({
        budget: 1e9,
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 12 } }],
        strokes,
    });
    const t = Date.now();
    const r = solveInkOrder(raw);
    const ms = Date.now() - t;
    assert.equal(r.status, 'accepted');
    assert.equal(r.selected.length, 12);
    assert.ok(ms < 10000, `12 笔求解耗时 ${ms}ms 过长`);
});
