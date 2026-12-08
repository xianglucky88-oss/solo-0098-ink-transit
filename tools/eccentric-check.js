import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { product } from '../domain/product.js';
import {
    arcConnectorHitsRect,
    segmentHitsRect,
    straightConnectorHitsRect,
    rotationOptions,
    planEccentricScale,
    machineStateAt,
    machineStateAtDevicePacket,
    verifyMachinePlan,
} from '../domain/eccentric.js';
import { crossings } from '../domain/crossings.js';
import { input } from '../domain/input.js';

let passed = 0;
const check = (name, fn) => {
    fn();
    passed += 1;
    console.log(`✓ ${name}`);
};

const farClamp = () => ({ minX: 500, minY: 500, maxX: 560, maxY: 560 });

function job(overrides = {}) {
    const defaultMachine = {
        eccentricity: 5,
        initialAxis: [15, 10],
        encoderInitial: 0,
        angleUnit: 'deg',
        rotationSpeed: 90,
        angleLimit: [-360, 360],
        clampRectangle: farClamp(),
        scales: [0],
    };
    return {
        version: 1,
        sheet: [220, 220],
        park: [0, 0],
        liftSpeed: 100,
        swap: 0,
        budget: 100,
        pens: [{ id: 'P', color: '#111111', speed: 10, dry: 0, group: 'G' }],
        strokes: [],
        ...overrides,
        machine: { ...defaultMachine, ...(overrides.machine ?? {}) },
    };
}

function simpleJob(overrides = {}) {
    return job({
        strokes: [{ id: 'A', pen: 'P', points: [[10, 10], [20, 10]], reversible: false }],
        ...overrides,
    });
}

export function acceptanceChecks() {
    check('直段轴心沿行笔方向领先偏心距，且机时包含移轴与落笔', () => {
        const result = product.load(simpleJob());
        assert.equal(result.plan.done.length, 1);
        const event = result.plan.done[0];
        assert.ok(Math.abs(event.end - 1) < 1e-9, `end=${event.end}`);
        assert.deepEqual(event.machine.axisToFirst, [15, 10]);
        assert.deepEqual(event.machine.axisToFinal, [25, 10]);
        assert.equal(event.machine.foldTime, 0);
        verifyMachinePlan(result.spec, result.plan);
        const mid = machineStateAt(result.plan, 0.5, result.spec);
        assert.deepEqual(mid.tip.map(v => Number(v.toFixed(9))), [15, 10]);
        assert.deepEqual(mid.axis.map(v => Number(v.toFixed(9))), [20, 10]);
        assert.equal(mid.penDown, true);
    });

    check('压夹闭边界擦边即碰撞，离开边界才合规', () => {
        const rect = { minX: 4, minY: 0, maxX: 6, maxY: 10 };
        assert.equal(segmentHitsRect([0, 0], [10, 0], rect), true);
        assert.equal(segmentHitsRect([0, -0.002], [10, -0.002], rect), false);
        assert.equal(arcConnectorHitsRect([0, 0], 10, 0, Math.PI / 2, {
            minX: 4.15, minY: 4.15, maxX: 7.16, maxY: 7.16,
        }), true);
    });

    check('直段笔尖线未进夹但领先轴心的连接器扫掠碰夹时，该单向笔不得排入', () => {
        const clamp = { minX: 12, minY: -2, maxX: 14, maxY: 2 };
        assert.equal(straightConnectorHitsRect([0, 0], 0, 10, 5, clamp), true);
        const raw = simpleJob({
            strokes: [{ id: 'S', pen: 'P', points: [[0, 0], [10, 0]], reversible: false }],
            machine: {
                eccentricity: 5,
                initialAxis: [5, 0],
                encoderInitial: 0,
                angleUnit: 'deg',
                rotationSpeed: 90,
                angleLimit: [-360, 360],
                clampRectangle: clamp,
                scales: [0],
            },
        });
        const result = product.load(raw);
        assert.equal(result.plan.done.length, 0);
        assert.equal(result.plan.remaining.length, 1);
        assert.equal(result.plan.remaining[0].id, 'S');
        assert.equal(result.plan.remaining[0].earliestEnd, null);
        assert.match(result.plan.remaining[0].reason, /无合规/);
    });

    check('折点两端都在夹外，短弧扫掠仍碰夹时必须选合规长弧并记录卷绕', () => {
        const clamp = { minX: 54.15, minY: 54.15, maxX: 57.16, maxY: 57.16 };
        assert.equal(arcConnectorHitsRect([50, 50], 10, 0, Math.PI / 2, clamp), true);
        assert.equal(arcConnectorHitsRect([50, 50], 10, 0, -3 * Math.PI / 2, clamp), false);

        const raw = simpleJob({
            budget: 100,
            strokes: [{ id: 'F', pen: 'P', points: [[40, 50], [50, 50], [50, 60]], reversible: false }],
            machine: {
                eccentricity: 10,
                initialAxis: [50, 50],
                encoderInitial: 0,
                angleUnit: 'deg',
                rotationSpeed: 90,
                angleLimit: [-360, 360],
                clampRectangle: clamp,
                scales: [0],
            },
        });
        const result = product.load(raw);
        assert.equal(result.plan.done.length, 1);
        const event = result.plan.done[0];
        const fold = event.machine.folds[0];
        assert.equal(fold.direction, -1);
        assert.ok(Math.abs(fold.signedAngleRad + 3 * Math.PI / 2) < 1e-9);
        assert.ok(Math.abs(fold.duration - 3) < 1e-9);
        assert.ok(Math.abs(event.end - 5) < 1e-9, `end=${event.end}`);
        assert.ok(Math.abs(event.machine.endEncoderReading + 270) < 1e-8);
        verifyMachinePlan(result.spec, result.plan);

        const duringFold = machineStateAt(result.plan, 2.5, result.spec);
        assert.equal(duringFold.phaseKind, 'fold');
        assert.equal(duringFold.penDown, true);
        assert.equal(duringFold.atFold, true);
        assert.equal(duringFold.nextSegmentStarted, false);
        assert.deepEqual(duringFold.tip.map(v => Number(v.toFixed(8))), [50, 50]);

        const duringNextDraw = machineStateAt(result.plan, 4.5, result.spec);
        assert.equal(duringNextDraw.phaseKind, 'draw');
        assert.equal(duringNextDraw.segmentIndex, 1);
        assert.deepEqual(duringNextDraw.tip.map(v => Number(v.toFixed(8))), [50, 55]);
        assert.deepEqual(duringNextDraw.axis.map(v => Number(v.toFixed(8))), [50, 65]);
    });

    check('180 度顺/逆转法同完工时刻时按确定次序选正转，且两个卷绕状态相差一圈', () => {
        const options = rotationOptions(0, Math.PI);
        assert.equal(options.length, 2);
        assert.ok(Math.abs(options[0].delta - Math.PI) < 1e-12);
        assert.ok(Math.abs(options[1].delta + Math.PI) < 1e-12);
        assert.ok(Math.abs((options[0].toAngle - options[1].toAngle) - Math.PI * 2) < 1e-12);

        const raw = simpleJob({
            strokes: [{ id: 'R', pen: 'P', points: [[0, 0], [10, 0], [0, 0]], reversible: false }],
            machine: {
                eccentricity: 5,
                initialAxis: [5, 0],
                encoderInitial: 0,
                angleUnit: 'deg',
                rotationSpeed: 90,
                angleLimit: [-200, 200],
                clampRectangle: farClamp(),
                scales: [0],
            },
        });
        const result = product.load(raw);
        const fold = result.plan.done[0].machine.folds[0];
        assert.equal(fold.direction, 1);
        assert.ok(Math.abs(fold.signedAngleRad - Math.PI) < 1e-9);
        assert.ok(Math.abs(result.plan.done[0].machine.endEncoderReading - 180) < 1e-8);
        assert.equal(result.plan.done[0].machine.endWinding, 0);
        verifyMachinePlan(result.spec, result.plan);
    });

    check('安装刻度改变编码器朝向与预转时间；预算相同时选总机时较少刻度', () => {
        const raw = simpleJob({
            budget: 3,
            machine: {
                eccentricity: 5,
                initialAxis: [15, 10],
                encoderInitial: 0,
                angleUnit: 'deg',
                rotationSpeed: 90,
                angleLimit: [-360, 360],
                clampRectangle: farClamp(),
                scales: [0, 180],
            },
        });
        const result = product.load(raw);
        assert.equal(result.plan.scale.value, 0);
        assert.equal(result.plan.scaleComparisons.length, 2);
        const byScale = new Map(result.plan.scaleComparisons.map(item => [item.value, item]));
        assert.equal(byScale.get(0).completed, 1);
        assert.ok(Math.abs(byScale.get(0).totalTime - 1) < 1e-9);
        assert.equal(byScale.get(180).completed, 1);
        assert.ok(Math.abs(byScale.get(180).totalTime - 3) < 1e-9);
        verifyMachinePlan(result.spec, result.plan);

        const tight = product.load(simpleJob({
            budget: 2,
            machine: {
                eccentricity: 5,
                initialAxis: [15, 10],
                encoderInitial: 0,
                angleUnit: 'deg',
                rotationSpeed: 90,
                angleLimit: [-360, 360],
                clampRectangle: farClamp(),
                scales: [0, 180],
            },
        }));
        assert.equal(tight.plan.scale.value, 0);
        assert.equal(tight.plan.done.length, 1);
        assert.equal(tight.plan.remaining.length, 0);
        assert.equal(tight.plan.scaleComparisons[1].completed, 0);
        const tightScale180 = planEccentricScale(tight.spec, tight.cross, tight.spec.machine.scales[1]);
        assert.equal(tightScale180.done.length, 0);
        assert.equal(tightScale180.remaining.length, 1);
        assert.ok(Math.abs(tightScale180.remaining[0].earliestEnd - 3) < 1e-9);
    });

    check('角限跨度超过两圈或初始读数越限时拒绝输入', () => {
        assert.throws(() => product.load(simpleJob({
            machine: {
                eccentricity: 5, initialAxis: [15, 10], encoderInitial: 0, angleUnit: 'deg',
                rotationSpeed: 90, angleLimit: [-400, 400], clampRectangle: farClamp(), scales: [0],
            },
        })), /至多两圈/);
        assert.throws(() => product.load(simpleJob({
            machine: {
                eccentricity: 5, initialAxis: [15, 10], encoderInitial: 500, angleUnit: 'deg',
                rotationSpeed: 90, angleLimit: [-360, 360], clampRectangle: farClamp(), scales: [0],
            },
        })), /角限|角限/);
    });

    check('同墨组湿交叉仍阻挡，机台移轴和预转时间进入 ready 并等待到干刻', () => {
        const raw = job({
            budget: 100,
            pens: [{ id: 'P', color: '#111111', speed: 10, dry: 10, group: 'G' }],
            strokes: [
                { id: '横', pen: 'P', points: [[0, 50], [100, 50]], reversible: false },
                { id: '竖', pen: 'P', points: [[50, 0], [50, 100]], reversible: false },
            ],
            machine: {
                eccentricity: 1,
                initialAxis: [1, 50],
                encoderInitial: 0,
                angleUnit: 'deg',
                rotationSpeed: 90,
                angleLimit: [-360, 360],
                clampRectangle: farClamp(),
                scales: [0],
            },
        });
        const result = product.load(raw);
        assert.deepEqual(result.plan.done.map(event => event.id), ['横', '竖']);
        const horizontal = result.plan.done[0];
        const vertical = result.plan.done[1];
        assert.ok(Math.abs(horizontal.end - 10) < 1e-9);
        assert.ok(Math.abs(vertical.start - 20) < 1e-9, `vertical.start=${vertical.start}`);
        assert.ok(vertical.blocking.includes('横'));
        assert.ok(vertical.wait > 8 && vertical.wait < 9, `wait=${vertical.wait}`);
        for (const event of result.plan.done)
            for (const other of result.cross.get(event.id)) {
                const prior = result.plan.done.find(item => item.id === other);
                if (prior && result.plan.done.indexOf(prior) < result.plan.done.indexOf(event))
                    assert.ok(event.start >= prior.dryAt - 1e-9);
            }
        verifyMachinePlan(result.spec, result.plan);
    });

    check('设备稿导出包含所选刻度、完整相位 JSON 和设备 SVG；超预算为部分完成', () => {
        const raw = simpleJob({
            strokes: [{ id: 'F', pen: 'P', points: [[40, 50], [50, 50], [50, 60]], reversible: false }],
            machine: {
                eccentricity: 10, initialAxis: [50, 50], encoderInitial: 0, angleUnit: 'deg',
                rotationSpeed: 90, angleLimit: [-360, 360],
                clampRectangle: { minX: 54.15, minY: 54.15, maxX: 57.16, maxY: 57.16 }, scales: [0],
            },
        });
        const result = product.load(raw);
        const machineView = product.views.find(view => view.id === 'machine');
        const viewReport = machineView.read(result, {});
        assert.match(viewReport.art.svg, /所选安装刻度/);
        assert.match(viewReport.art.svg, /压夹矩形/);
        const exportReport = product.views.find(view => view.id === 'export').read(result, {});
        assert.equal(exportReport.files.length, 3);
        const packet = JSON.parse(exportReport.files[1].body);
        assert.equal(packet.status, 'complete');
        assert.equal(packet.machine.selectedScale.value, 0);
        assert.equal(packet.events[0].machine.phases.length > 4, true);
        const replayedFold = machineStateAtDevicePacket(packet, 2.5);
        assert.equal(replayedFold.phaseKind, 'fold');
        assert.equal(replayedFold.penDown, true);
        assert.deepEqual(replayedFold.tip.map(value => Number(value.toFixed(8))), [50, 50]);
        assert.match(exportReport.files[0].body, /<metadata/);
        assert.match(exportReport.files[2].body, /偏心笔座设备校样/);

        const partial = product.load({ ...raw, budget: 1 });
        assert.equal(partial.plan.done.length, 0);
        assert.equal(partial.plan.remaining[0].id, 'F');
        assert.ok(Math.abs(partial.plan.remaining[0].earliestEnd - 5) < 1e-9);
        const partialExport = product.views.find(view => view.id === 'export').read(partial, {});
        assert.equal(JSON.parse(partialExport.files[1].body).status, 'partial');
    });

    check('中文工单字段别名可解析，且无 park 时不影响偏心计划', () => {
        const chineseJob = {
            version: 1,
            sheet: [220, 220],
            liftSpeed: 100,
            swap: 0,
            budget: 100,
            pens: [{ id: 'P', color: '#111111', speed: 10, dry: 0, group: 'G' }],
            strokes: [{ id: 'A', pen: 'P', points: [[10, 10], [20, 10]], reversible: false }],
            偏心距: 5,
            首笔前的轴心: [15, 10],
            编码器初始角: 0,
            转速: 90,
            机械角限: [-360, 360],
            压夹矩形: farClamp(),
            安装刻度: [0],
        };
        const result = product.load(chineseJob);
        assert.equal(result.spec.machine.enabled, true);
        assert.equal(result.spec.machine.angleUnit, 'deg');
        assert.equal(result.plan.done.length, 1);
        assert.ok(Math.abs(result.plan.time - 1) < 1e-9);
        verifyMachinePlan(result.spec, result.plan);
    });

    check('直接用 input+crossings+planEccentricScale 的 API 与 product 结果一致', () => {
        const raw = simpleJob();
        const spec = input(raw);
        const cross = crossings(spec.strokes);
        const plan = planEccentricScale(spec, cross, spec.machine.scales[0]);
        assert.equal(plan.done.length, 1);
        assert.ok(Math.abs(plan.time - 1) < 1e-9);
    });

    console.log(`\n全部 ${passed} 组偏心机台断言通过。`);
}

const isDirectRun = Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isDirectRun)
    acceptanceChecks();
