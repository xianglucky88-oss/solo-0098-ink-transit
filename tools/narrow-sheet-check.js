import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import {
    createAcceptanceJob,
    scheduleNarrowJob,
    formatTimeline,
} from '../domain/narrow-sheet.js';

const isDirectRun = Boolean(process.argv[1])
    && pathToFileURL(process.argv[1]).href === import.meta.url;

function runCase(label, paperChangeSeconds, budget, expected) {
    const result = scheduleNarrowJob(createAcceptanceJob(paperChangeSeconds, budget));
    assert.equal(result.status, expected.status, `${label}: status`);

    if (expected.status === 'budget-exceeded') {
        assert.equal(result.scheduled.length, 0, `${label}: 不得排入任何笔`);
        assert.deepEqual(result.state, { time: 0, sheetId: 'A', x: 6 }, `${label}: 机位/幅位必须原样保留`);
        assert.deepEqual(result.excluded.map(item => item.strokeId), ['验收水平笔']);
        assert.equal(result.excluded[0].earliestEnd, expected.end, `${label}: 最早完工时刻`);
        assert.deepEqual(result.deviceDrafts.A.actions, [], `${label}: 甲设备稿扣笔`);
        assert.deepEqual(result.deviceDrafts.B.actions, [], `${label}: 乙设备稿扣笔`);
        assert.deepEqual(result.collage, [], `${label}: 拼稿扣笔`);
        console.log(`sheet | ${label} | 未排 | 最早完工=${expected.end}s | 机位保留=A@纸x6`);
        return result;
    }

    assert.equal(result.scheduled.length, 1, `${label}: 应完整排入一笔`);
    const plan = result.scheduled[0].plan;
    assert.equal(plan.orientation, expected.orientation, `${label}: 笔向`);
    assert.equal(plan.end, expected.end, `${label}: 完工时刻`);
    assert.equal(plan.changeCount, expected.changes, `${label}: 换纸次数`);
    assert.equal(plan.drawTime, 16, `${label}: 落笔程总长 0→8→5→10 应为 16`);
    assert.equal(plan.emptyTime + plan.paperChangeTime + plan.drawTime, expected.end, `${label}: 机时合计`);

    const handoff = plan.handoffs[0];
    assert.equal(handoff.x, expected.handoffX, `${label}: 交接纸坐标`);
    assert.equal(handoff.fromSheetId, expected.fromSheet, `${label}: 交接前幅`);
    assert.equal(handoff.toSheetId, expected.toSheet, `${label}: 交接后幅`);

    const aTravel = plan.actions.find(action =>
        action.type === 'lift-travel' && action.sheetId === 'A' && action.phase === 'dock-to-handoff');
    const bTravel = plan.actions.find(action =>
        action.type === 'lift-travel' && action.sheetId === 'B' && action.phase === 'dock-to-handoff');

    if (expected.aEmpty) {
        assert.ok(aTravel, `${label}: 应有甲幅停靠点空走`);
        assert.equal(aTravel.fromDeviceX, expected.aEmpty.from);
        assert.equal(aTravel.toDeviceX, expected.aEmpty.to);
        assert.equal(aTravel.distance, expected.aEmpty.distance);
    } else {
        assert.equal(aTravel ?? null, null, `${label}: 不应有甲幅交接后空走`);
    }
    if (expected.bEmpty) {
        assert.ok(bTravel, `${label}: 应有乙幅停靠点空走`);
        assert.equal(bTravel.fromDeviceX, expected.bEmpty.from);
        assert.equal(bTravel.toDeviceX, expected.bEmpty.to);
        assert.equal(bTravel.distance, expected.bEmpty.distance);
    } else {
        assert.equal(bTravel ?? null, null, `${label}: 不应有乙幅交接后空走`);
    }

    const aLastDraw = plan.actions.filter(action => action.type === 'draw' && action.sheetId === 'A').at(-1);
    if (expected.bHandoffDevice === 0) {
        const bHandoffDraw = plan.actions.find(action =>
            action.type === 'draw' && action.sheetId === 'B' && action.toDeviceX === 0);
        assert.ok(bHandoffDraw, `${label}: 乙稿应在设备坐标 0 交接`);
        assert.equal(bHandoffDraw.toPaperX, 4);
    }
    if (expected.aConnectDevice === 104) {
        assert.equal(aTravel.toDeviceX, 104);
        assert.equal(aLastDraw.fromDeviceX, 104);
        assert.equal(aLastDraw.toDeviceX, 100);
    }

    // 拼稿必须还原为所选笔向的完整原笔，并保留原段次。
    const collage = result.collage[0];
    assert.deepEqual(collage.collagePath, expected.collagePath, `${label}: 拼稿路径`);
    assert.deepEqual(collage.segments.map(segment => segment.sourceIndex), expected.sourceIndices,
        `${label}: 原段次顺序`);
    assert.ok(collage.segments.every(segment =>
        segment.sourceDirection === expected.sourceDirection), `${label}: 原笔向标记`);

    // 两份设备稿的所有落笔段都必须在各自安全区的设备坐标内。
    for (const draft of Object.values(result.deviceDrafts)) {
        for (const action of draft.actions.filter(action => action.type === 'draw')) {
            const minDevice = draft.coordinateSystem.offset + draft.safeRange[0];
            const maxDevice = draft.coordinateSystem.offset + draft.safeRange[1];
            assert.ok(
                [action.fromDeviceX, action.toDeviceX].every(x => x >= minDevice - 1e-7 && x <= maxDevice + 1e-7),
                `${label}: ${draft.sheetId} 段越界`,
            );
        }
    }

    console.log(`sheet | ${label} | ${plan.orientation} | 完工=${plan.end}s | 换纸=${plan.changeCount} | 空走=${plan.emptyTime}s | 拼稿=[${collage.collagePath.join(',')}]`);
    if (isDirectRun) {
        console.log(formatTimeline(result).split('\n').map(line => `  ${line}`).join('\n'));
    }
    return result;
}

export function verifyNarrowSheetAcceptance() {
    runCase('换纸2秒', 2, Number.POSITIVE_INFINITY, {
        status: 'complete',
        orientation: 'reverse',
        end: 24,
        changes: 2,
        handoffX: 4,
        fromSheet: 'B',
        toSheet: 'A',
        bHandoffDevice: 0,
        aConnectDevice: 104,
        aEmpty: { from: 100, to: 104, distance: 4 },
        bEmpty: null,
        collagePath: [10, 5, 8, 4, 0],
        sourceIndices: [2, 1, 0, 0],
        sourceDirection: 'reverse',
    });

    runCase('换纸8秒', 8, Number.POSITIVE_INFINITY, {
        status: 'complete',
        orientation: 'forward',
        end: 34,
        changes: 1,
        handoffX: 6,
        fromSheet: 'A',
        toSheet: 'B',
        bEmpty: { from: 6, to: 2, distance: 4 },
        aEmpty: null, // A 起点空走是 initial-position，不是 dock-to-handoff
        collagePath: [0, 6, 8, 5, 10],
        sourceIndices: [0, 0, 1, 2],
        sourceDirection: 'forward',
    });

    runCase('换纸6秒同分', 6, Number.POSITIVE_INFINITY, {
        status: 'complete',
        orientation: 'forward',
        end: 32,
        changes: 1,
        handoffX: 6,
        fromSheet: 'A',
        toSheet: 'B',
        bEmpty: { from: 6, to: 2, distance: 4 },
        aEmpty: null,
        collagePath: [0, 6, 8, 5, 10],
        sourceIndices: [0, 0, 1, 2],
        sourceDirection: 'forward',
    });

    runCase('换纸2秒预算23', 2, 23, {
        status: 'budget-exceeded',
        end: 24,
    });

    console.log('sheet | 窄幅跨幅交接验收全部通过');
}

if (isDirectRun) {
    verifyNarrowSheetAcceptance();
}
