#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
    solveInkOrder, executeDecisions, acceptanceOrder, drawAThenRefillDecisions,
    renderMachineSheet, inkDraftSvg,
} from '../domain/ink/index.js';

function parseArgs(argv) {
    const opts = { flags: new Set(), values: new Map(), positional: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a.startsWith('--')) {
            const key = a.slice(2);
            const next = argv[i + 1];
            if (next !== undefined && !next.startsWith('--')) {
                opts.values.set(key, next);
                i += 1;
            } else {
                opts.flags.add(key);
            }
        } else {
            opts.positional.push(a);
        }
    }
    return opts;
}

const args = parseArgs(process.argv.slice(2));

const approx = (actual, expected, eps = 1e-9) =>
    assert.ok(Math.abs(actual - expected) <= eps, `期望 ${expected}，实际 ${actual}`);

// 题面验收预言：预算 8.5 的正解与预算 8 的退单，外加“先画 A 再补=9 秒”的旁证。
export function acceptanceChecks() {
    const record = solveInkOrder(acceptanceOrder(8.5));
    assert.equal(record.status, 'accepted', '预算 8.5 应交付');
    assert.deepEqual(record.selected, ['A', 'B'], '应按先 A 后 B 成稿');
    approx(record.completion, 6 + Math.sqrt(5), 1e-9);
    assert.equal(record.completionText, '6+√5', `完工表达应为 6+√5，实际 ${record.completionText}`);

    const refill = record.refills[0];
    assert.ok(refill, '应有一次换囊记录');
    assert.equal(refill.stationId, '补墨座');
    assert.deepEqual(refill.at, [0, 0], '换囊位置在 (0,0)');
    approx(refill.start, 0);
    approx(refill.end, 1);
    approx(refill.duration, 1);
    approx(refill.waste, 2, 1e-9, '提前换囊应记废墨为换前余墨 2');
    approx(refill.inkBefore, 2);
    approx(refill.inkAfter, 4);
    assert.equal(refill.stockBefore, 1);
    assert.equal(refill.stockAfter, 0);

    const a = record.strokeResults.find(s => s.id === 'A');
    const b = record.strokeResults.find(s => s.id === 'B');
    assert.ok(a && b, '两笔收笔记录齐全');
    approx(a.endInk, 3, 1e-9, 'A 收笔余墨应为 3');
    approx(a.start, 2, 1e-9, '换囊 1s + 空走 1s 后 A 于 t=2 落笔');
    approx(a.end, 3);
    approx(b.endInk, 0, 1e-9, 'B 收笔余墨应为 0');
    approx(b.end, 6 + Math.sqrt(5), 1e-9);

    const station = record.stationInventories[0];
    assert.equal(station.initial.P, 1);
    assert.equal(station.remaining.P, 0, '库存应扣至 0');
    assert.equal(station.used.P, 1);

    // 时间线关键片段：(0,0)→(1,0) 空走 1；(2,0)→(0,1) 空程 √5。
    const legs = record.actions.filter(x => x.kind === 'travel');
    approx(legs[0].distance, 1);
    approx(legs[0].duration, 1);
    approx(legs[1].distance, Math.sqrt(5), 1e-9);
    approx(legs[1].duration, Math.sqrt(5), 1e-9);
    assert.equal(record.actions.every(x => Number.isFinite(x.start) && Number.isFinite(x.end)), true);

    // 旁证：先画 A 再去座补 B，整条路线 9 秒、废墨 1、B 收笔余墨 1。
    const alt = executeDecisions(acceptanceOrder(8.5), drawAThenRefillDecisions);
    assert.equal(alt.ok, true, '先 A 再补的决策序列应可执行');
    approx(alt.record.completion, 9, 1e-9, '先画 A 再补应完工于 9 秒');
    const altRefill = alt.record.refills[0];
    approx(altRefill.waste, 1, 1e-9, 'A 用掉 1 墨后换囊，废墨应为 1');
    approx(alt.record.strokeResults.find(s => s.id === 'B').endInk, 1);
    assert.equal(alt.record.stationInventories[0].remaining.P, 0);

    // 预算 8：退单、诊断工时不足、不扣库存、不下发动作。
    const rejected = solveInkOrder(acceptanceOrder(8));
    assert.equal(rejected.status, 'rejected', '预算 8 应退单');
    assert.equal(rejected.reason, 'insufficient_time', `诊断应为工时不足，实际 ${rejected.reason}`);
    assert.deepEqual(rejected.actions, [], '退单不得下发动作');
    assert.deepEqual(rejected.refills, [], '退单不得产生换囊动作');
    assert.equal(rejected.draft, null, '退单不给部分清稿');
    assert.equal(rejected.stationInventories[0].remaining.P, 1, '退单不扣库存');
    assert.equal(rejected.stationInventories[0].initial.P, 1);
    approx(rejected.diagnosis.fastestCompletion, 6 + Math.sqrt(5), 1e-9);
    assert.ok(rejected.diagnosis.shortfall > 0);

    // 诊断一：必画单笔超容量。
    const over = solveInkOrder({
        ...acceptanceOrder(100),
        budget: 100,
        pens: [{ id: 'P', capacity: 2, initial: 2, rate: 1, speed: 1 }],
        strokes: [acceptanceOrder().strokes[1]], // B 长 3 > 容量 2
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 9 } }],
    });
    assert.equal(over.status, 'rejected');
    assert.equal(over.reason, 'stroke_over_capacity');
    assert.deepEqual(over.actions, []);

    // 诊断二：放开工时仍缺库存（B 需在 A? 这里单笔 B 长3、初余2、容量4：不补画不完；库存 0）。
    const noStock = solveInkOrder({
        ...acceptanceOrder(100),
        budget: 100,
        stations: [{ id: '座', at: [0, 0], replaceTime: 1, stock: { P: 0 } }],
        strokes: [acceptanceOrder().strokes[1]],
    });
    assert.equal(noStock.status, 'rejected');
    assert.equal(noStock.reason, 'inventory_shortage', `应诊断缺库存，实际 ${noStock.reason}（${noStock.message}）`);
    assert.equal(noStock.stationInventories[0].remaining.P, 0);

    // 选画：预算宽松时可选笔应被画上；预算收紧到必画都不够时退单。
    const withOptional = solveInkOrder({
        ...acceptanceOrder(100),
        strokes: [
            ...acceptanceOrder().strokes,
            { id: 'C', pen: 'P', points: [[3, 0], [4, 0]], required: false, reversible: false },
        ],
        stations: [{ id: '补墨座', at: [0, 0], replaceTime: 1, stock: { P: 2 } }],
    });
    assert.equal(withOptional.status, 'accepted');
    assert.equal(withOptional.optionalSelected, 1, '选画笔 C 应纳入');
    assert.ok(withOptional.selected.includes('C'));

    // 确定性：同一素材两次求解结果一致。
    const r1 = solveInkOrder(acceptanceOrder(8.5));
    const r2 = solveInkOrder(acceptanceOrder(8.5));
    assert.deepEqual(r1.actions, r2.actions);
    assert.deepEqual(r1.strokeResults, r2.strokeResults);

    return { record, rejected };
}

function printCheck() {
    const t0 = Date.now();
    acceptanceChecks();
    console.log(`ink check OK（验收预言 + 诊断/选画/确定性断言，${Date.now() - t0}ms）`);
}

async function main() {
    if (args.flags.has('check')) {
        printCheck();
        return;
    }
    let raw;
    const file = args.positional[0];
    if (file) {
        raw = JSON.parse(await readFile(file, 'utf8'));
    } else {
        const budgetArg = args.values.get('budget');
        raw = acceptanceOrder(budgetArg === undefined ? 8.5 : Number(budgetArg));
    }
    const record = solveInkOrder(raw);
    if (args.flags.has('json')) {
        process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
    } else {
        console.log(renderMachineSheet(record));
    }
    const out = args.values.get('out');
    if (out)
        await writeFile(out, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    const svgOut = args.values.get('svg');
    if (svgOut && record.status === 'accepted')
        await writeFile(svgOut, inkDraftSvg(record), 'utf8');
    if (record.status !== 'accepted' && !args.flags.has('json'))
        process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => {
        console.error(`墨囊调度失败：${error.message}`);
        process.exit(1);
    });
}
