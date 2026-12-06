import assert from 'node:assert/strict';
import {
    parseWheelJob, earliestPlan, replay, timeSheet, cleanProof, tryStroke,
} from '../domain/wheelProof.js';

// 基础工单：验收从第 0 格起，只沿 0→1→2→3→4 空行；
// 第 1 格蓝印在第 2 秒干，双垫干净，轮移印 3 秒干；
// 必画黑线 3 至 4（可反走），空行和落笔每格 1 秒、换笔零。
const baseJob = ({
    blueDryAt = 2, budget = 5, wheel = true,
    requireEmpty = [0, 2], fixedReverse = false, waitMax = 1,
} = {}) => ({
    version: 1,
    cells: 5,
    start: 0,
    budget,
    wheel,
    wheelDry: 3,
    penDry: 1,
    stepSeconds: 1,
    stamps: [{ cell: 1, color: '蓝', dryAt: blueDryAt }],
    pads: [null, null],
    strokes: [{ id: '黑线3-4', path: [3, 4], color: '黑', required: true, reversible: !fixedReverse }],
    waitCells: waitMax > 0 ? [0] : [],
    maxWait: waitMax,
    requireEmpty,
    requireColor: [{ cell: 1, color: '蓝' }, { cell: 3, color: '黑' }, { cell: 4, color: '黑' }],
    requirePadsClear: true,
});

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`✓ ${name}`); };

// 情形一：蓝印第 2 秒干，预算 5，只许起点等 1 秒 → 最早先等再画 3→4，5 秒交单。
check('蓝印第2秒干·预算5·先等再画3→4·5秒交单', () => {
    const result = earliestPlan(baseJob());
    assert.ok(result.ok, result.reason);
    assert.equal(result.time, 5);
    // 用搜索结果复现清稿
    const proof = cleanProof(result.job, result.state);
    assert.deepEqual(proof.acceptance, { ok: true });
    assert.equal(proof.deliveredAt, 5);
    assert.equal(result.state.pads.every(p => p === null), true);
    assert.equal(result.state.cells.get(3).color, '黑');
    assert.equal(result.state.cells.get(4).color, '黑');
    assert.equal(result.state.cells.get(1).color, '蓝');
    assert.ok(result.state.cells.get(1).dryAt <= 5);
});

// 情形二：不等时同垫从 1 提蓝至 3，反走也无从恢复（无可行交单）。
check('不许等待·同垫提蓝至3·湿印拦黑线·正反走均不可行', () => {
    const job = parseWheelJob(baseJob({ waitMax: 0 }));
    const state = replay(job, [
        { kind: '空行', route: [1] }, { kind: '空行', route: [2] }, { kind: '空行', route: [3] },
    ]);
    // 相位1垫1在格1提走仍湿蓝原印；相位3垫1在格3转入，蓝成移印、重计干时且不可再提。
    assert.equal(state.pads[1], null);
    const moved = state.cells.get(3);
    assert.equal(moved.color, '蓝');
    assert.equal(moved.kind, '移印');
    assert.equal(moved.dryAt, 6);
    const forward = tryStroke(state, job, job.strokes[0], false);
    assert.equal(forward.ok, false);
    const reverse = tryStroke(state, job, job.strokes[0], true);
    assert.equal(reverse.ok, false);
    const result = earliestPlan(baseJob({ waitMax: 0 }));
    assert.equal(result.ok, false);
});

// 情形三：蓝印改第 1 秒干 → 可直接 4 秒交单（不等）。
check('蓝印第1秒干·不等·4秒交单', () => {
    const result = earliestPlan(baseJob({ blueDryAt: 1 }));
    assert.ok(result.ok, result.reason);
    assert.equal(result.time, 4);
    assert.equal(result.state.trace.some(t => t.kind === '等待'), false);
    assert.equal(result.state.cells.get(1).color, '蓝');
    assert.equal(result.state.cells.get(3).color, '黑');
});

// 情形四：恢复第 2 秒干，预算放到 4 秒 → 退回（不可行）。
check('蓝印第2秒干·预算4·退回', () => {
    const result = earliestPlan(baseJob({ budget: 4 }));
    assert.equal(result.ok, false);
});

// 情形五：保持四秒预算，准许第 1 格为空并固定黑线 3→4，第 3 格新移湿印仍拦住黑线。
check('预算4·准许格1空·固定3→4·移印湿痕仍拦·不可行', () => {
    const job = baseJob({
        budget: 4, fixedReverse: true,
        requireEmpty: [0, 1, 2],
        requireColor: [{ cell: 3, color: '黑' }, { cell: 4, color: '黑' }],
    });
    const result = earliestPlan(job);
    assert.equal(result.ok, false);
    // 复现被拦现场：空行 1→2→3 后，蓝移印在格3，6 秒恰干，4 秒预算内无法落笔。
    const parsed = parseWheelJob(job);
    const state = replay(parsed, [
        { kind: '空行', route: [1] }, { kind: '空行', route: [2] }, { kind: '空行', route: [3] },
    ]);
    const blocked = tryStroke(state, parsed, parsed.strokes[0], false);
    assert.equal(blocked.ok, false);
    assert.match(blocked.reason, /仍湿/);
});

// 普通无轮工单照旧：无轮则空行不接纸，蓝印原样留格1，3 空行 + 1 落笔 = 4 秒。
check('普通无轮工单照旧·4秒交单·蓝印原样保留', () => {
    const result = earliestPlan(baseJob({ wheel: false, waitMax: 0 }));
    assert.ok(result.ok, result.reason);
    assert.equal(result.time, 4);
    const blue = result.state.cells.get(1);
    assert.equal(blue.color, '蓝');
    assert.equal(blue.kind, '原印');
    assert.equal(blue.dryAt, 2);
    assert.deepEqual(cleanProof(result.job, result.state).acceptance, { ok: true });
});

// 机时单可追溯，并据动作复现同一清稿。
check('机时单可追溯且复现清稿一致', () => {
    const result = earliestPlan(baseJob());
    const sheet = timeSheet(result.state);
    assert.ok(sheet.some(line => line.includes('等待')));
    assert.ok(sheet.some(line => line.includes('空行至格1')));
    assert.ok(sheet.some(line => line.includes('落笔格3 黑')));
    // trace 为逐格记录：把同笔划的连续逐格落笔合并成一个完整落笔动作。
    const actions = [];
    for (const t of result.state.trace) {
        if (t.kind === '等待') {
            actions.push({ kind: '等待', seconds: t.seconds });
        } else if (t.kind === '空行') {
            actions.push({ kind: '空行', route: [t.cell] });
        } else {
            const last = actions.at(-1);
            if (last?.kind === '落笔' && last.stroke === t.stroke && last.reversed === t.reversed)
                continue; // 同一笔的后续格，已由完整格路在首格动作中表达
            actions.push({ kind: '落笔', stroke: t.stroke, reversed: t.reversed });
        }
    }
    const rebuilt = replay(result.job, actions);
    assert.equal(rebuilt.time, result.state.time);
    assert.deepEqual(cleanProof(result.job, rebuilt), cleanProof(result.job, result.state));
});

console.log(`\n全部 ${passed} 项断言通过。`);
