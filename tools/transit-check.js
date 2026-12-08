import assert from 'node:assert/strict';
import { plan } from '../domain/pipeline.js';
import { verifyPlan } from '../domain/verify.js';
import { snapshotAt } from '../domain/inspect.js';
import { compareCandidate } from '../domain/timing.js';
import { views } from '../domain/views.js';
import { files } from '../domain/artifact.js';
import { sample } from '../domain/sample.js';

const approx = (actual, expected, eps = 1e-7) =>
    assert.ok(Math.abs(actual - expected) <= eps, `期望 ${expected} ± ${eps}，实际 ${actual}`);

function job(overrides = {}) {
    return {
        version: 1,
        sheet: [100, 100],
        park: [0, 0],
        liftSpeed: 100,
        swap: 0,
        budget: 100,
        pens: [
            { id: 'H', color: '#111111', speed: 1, dry: 10, group: 'G' },
            { id: 'V', color: '#222222', speed: 1, dry: 10, group: 'G' },
        ],
        strokes: [
            { id: 'H', pen: 'H', points: [[0, 10], [10, 10]], reversible: false },
            { id: 'V', pen: 'V', points: [[5, 0], [5, 20]], reversible: false },
        ],
        ...overrides,
    };
}

function byId(r, id) {
    const event = r.plan.done.find(item => item.id === id);
    assert.ok(event, `缺少已排笔划 ${id}`);
    return event;
}

export function verifyTransitRules() {
    // 1. 交点按先笔在该点的真实落墨时刻判定；整笔完成后的 dryAt 不能再作为唯一闸门。
    const pointR = plan(job({ park: [0, 10], liftSpeed: 10 }));
    verifyPlan(pointR);
    assert.deepEqual(pointR.plan.done.map(e => e.id), ['H', 'V']);
    const hPoint = byId(pointR, 'H');
    const vPoint = byId(pointR, 'V');
    approx(hPoint.start, 0);
    approx(hPoint.end, 10);
    approx(vPoint.ready, 10 + Math.hypot(5, 10) / 10);
    assert.equal(vPoint.wait, 0);
    assert.ok(vPoint.start < hPoint.dryAt - 1, '点级干时应允许早于整笔 dryAt 落笔');
    approx(vPoint.restrictions[0].priorDepositedAt, 5);
    approx(vPoint.restrictions[0].releaseAt, 15);
    approx(vPoint.restrictions[0].candidateArrivalAt, vPoint.start + 10);
    assert.ok(vPoint.restrictions[0].slack > 5);

    // 2. 未干时把开始时刻推迟到后笔到达交点恰好满足先笔该点干龄。
    const forcedR = plan(job({
        park: [0, 10],
        liftSpeed: 10,
        pens: [
            { id: 'H', color: '#111111', speed: 1, dry: 20, group: 'G' },
            { id: 'V', color: '#222222', speed: 1, dry: 10, group: 'G' },
        ],
    }));
    verifyPlan(forcedR);
    const forcedV = byId(forcedR, 'V');
    approx(forcedV.start, 15, 1e-8);
    approx(forcedV.wait, 3.881966011250105, 1e-8);
    approx(forcedV.restrictions[0].candidateArrivalAt, forcedV.restrictions[0].releaseAt, 1e-8);
    approx(forcedV.restrictions[0].slack, 0, 1e-8);
    assert.deepEqual(forcedV.waitRestrictions[0].position, [5, 10]);

    // 2b. 反向续画按反向路径上的偏心交点参数计时；反向候选因此更早完工并被采用。
    const reverseR = plan(job({
        park: [0, 15],
        liftSpeed: 10,
        pens: [
            { id: 'H', color: '#111111', speed: 1, dry: 20, group: 'G' },
            { id: 'V', color: '#222222', speed: 1, dry: 10, group: 'G' },
        ],
        strokes: [
            { id: 'H', pen: 'H', points: [[0, 15], [10, 15]], reversible: false },
            { id: 'V', pen: 'V', points: [[5, 20], [5, 0]], reversible: true },
        ],
    }));
    verifyPlan(reverseR);
    const reverseV = byId(reverseR, 'V');
    assert.equal(reverseV.reversed, true);
    approx(reverseV.ready, 10 + Math.hypot(5, 15) / 10, 1e-8);
    approx(reverseV.start, reverseV.ready, 1e-8);
    const reverseContact = reverseV.restrictions[0];
    approx(reverseContact.priorDepositedAt, 5, 1e-8);
    approx(reverseContact.releaseAt, 25, 1e-8);
    approx(reverseContact.tau, 15, 1e-8);
    approx(reverseContact.candidateArrivalAt, reverseV.start + 15, 1e-8);
    assert.ok(reverseContact.slack > 1);
    approx(reverseV.end, reverseV.ready + 20, 1e-8);

    // 3. 正长度共线重描：重叠区间两个端点都必须合规，等待标记可定位到端点。
    const overlapR = plan(job({
        park: [0, 5],
        pens: [
            { id: 'H', color: '#111111', speed: 1, dry: 30, group: 'G' },
            { id: 'B', color: '#222222', speed: 1, dry: 10, group: 'G' },
        ],
        strokes: [
            { id: 'H', pen: 'H', points: [[0, 5], [20, 5]], reversible: false },
            { id: 'B', pen: 'B', points: [[0, 5], [10, 5], [10, 15]], reversible: false },
        ],
    }));
    verifyPlan(overlapR);
    const overlapContact = overlapR.contacts.list.find(contact => contact.kind === 'overlap');
    assert.ok(overlapContact, '应检测到正长度重叠');
    assert.equal(overlapContact.checks.length, 2);
    const overlapB = byId(overlapR, 'B');
    const overlapChecks = overlapB.restrictions.filter(item => item.contactId === overlapContact.id);
    assert.equal(overlapChecks.length, 2);
    for (const check of overlapChecks)
        approx(check.slack, 0, 1e-7);
    approx(overlapB.start, 30, 1e-8);
    const markerKeys = new Set(overlapB.waitRestrictions.map(item => item.position.join(',')));
    assert.ok(markerKeys.has('0,5') && markerKeys.has('10,5'));

    // 任意时刻回看：t=35 时 B 只画到第一段 5 单位；t=45 时已进入竖段且湿痕只在新近墨程。
    const at35 = snapshotAt(overlapR, 35);
    const b35 = at35.states.find(state => state.event.id === 'B');
    approx(b35.paintedArc, 5, 1e-8);
    assert.deepEqual(b35.head, [5, 5]);
    assert.equal(b35.wetRanges.length, 1);
    approx(b35.wetLength, 5, 1e-8);
    const at45 = snapshotAt(overlapR, 45);
    const b45 = at45.states.find(state => state.event.id === 'B');
    approx(b45.paintedArc, 15, 1e-8);
    assert.deepEqual(b45.head, [10, 10]);
    approx(b45.wetLength, 10, 1e-7);

    // 3b. 同一对笔划存在四个分离交点时，每个交点都进入合规校样。
    const multiR = plan(job({
        park: [0, 10],
        liftSpeed: 100,
        budget: 1000,
        pens: [
            { id: 'H', color: '#111111', speed: 10, dry: 5, group: 'G' },
            { id: 'M', color: '#222222', speed: 1, dry: 10, group: 'G' },
        ],
        strokes: [
            { id: 'H', pen: 'H', points: [[0, 10], [40, 10]], reversible: false },
            { id: 'M', pen: 'M', points: [[0, 0], [10, 20], [20, 0], [30, 20], [40, 0]], reversible: false },
        ],
    }));
    verifyPlan(multiR);
    const multiM = byId(multiR, 'M');
    assert.equal(multiM.restrictions.length, 4);
    assert.ok(multiM.restrictions.every(item => item.slack >= -1e-7));
    assert.deepEqual(multiM.restrictions.map(item => Math.round(item.position[0])).sort((a, b) => a - b), [5, 15, 25, 35]);

    // 4. 一笔两档速度：交点位于该向收笔端时，快慢可同完工；并列取较早落笔，因此选慢档。
    const gearsR = plan(job({
        budget: 120,
        park: [0, 0],
        pens: [
            { id: 'H', color: '#111111', speed: 10, dry: 100, group: 'G' },
            { id: 'V', color: '#222222', speeds: [1, 10], dry: 0, group: 'G' },
        ],
        strokes: [
            { id: 'H', pen: 'H', points: [[0, 0], [10, 0]], reversible: false },
            { id: 'V', pen: 'V', points: [[10, 10], [10, 0]], reversible: true },
        ],
    }));
    verifyPlan(gearsR);
    assert.deepEqual(gearsR.plan.done.map(e => e.id), ['H', 'V']);
    const gearV = byId(gearsR, 'V');
    assert.equal(gearV.reversed, false);
    approx(gearV.end, 101, 1e-8);
    approx(gearV.start, 91, 1e-8);
    approx(gearV.gearChoices[0].speed, 1, 1e-9);
    assert.equal(gearV.gearChoices[0].duration, 10);

    // 5. 全局候选并列按较早落笔排序。
    const earlierStart = { end: 10, start: 8, order: 2, reversed: false, id: 'B' };
    const laterStart = { end: 10, start: 9, order: 1, reversed: false, id: 'A' };
    assert.ok(compareCandidate(earlierStart, laterStart) < 0);

    // 6. 预算按完工时刻判定：V 虽在预算前落笔，但若完整笔划完工超时仍保留为未排项。
    const tightR = plan(job({
        budget: 34,
        park: [0, 10],
        liftSpeed: 10,
        pens: [
            { id: 'H', color: '#111111', speed: 1, dry: 20, group: 'G' },
            { id: 'V', color: '#222222', speed: 1, dry: 10, group: 'G' },
        ],
    }));
    verifyPlan(tightR);
    assert.deepEqual(tightR.plan.done.map(e => e.id), ['H']);
    assert.equal(tightR.plan.remaining.length, 1);
    assert.equal(tightR.plan.remaining[0].id, 'V');
    approx(tightR.plan.remaining[0].earliestEnd, 35, 1e-8);
    assert.ok(tightR.plan.remaining[0].earliestStart < 34);

    // 6b. 仓库示例同时覆盖反向续画、点级等待定位和多直段混档。
    const sampleR = plan(sample());
    verifyPlan(sampleR);
    const sampleSouth = byId(sampleR, '引道南');
    assert.equal(sampleSouth.reversed, true);
    assert.equal(sampleSouth.gearChoices.length, 4);
    assert.ok(sampleSouth.gearChoices.every(choice => [43, 71].includes(choice.speed)));
    assert.ok(sampleSouth.waitRestrictions.length >= 2);

    // 7. 校样视图与导出 JSON/SVG 都携带定位标记和动作序列。
    const timeline = views.find(view => view.id === 'timeline');
    const proof = timeline.read(forcedR, { time: 25 });
    assert.match(proof.art.svg, /<svg/);
    assert.match(proof.art.svg, /V·H/);
    const exportView = views.find(view => view.id === 'export');
    const packet = JSON.parse(exportView.read(forcedR).files[1].body);
    assert.equal(packet.status, 'complete');
    const waitAction = packet.actions.find(action => action.kind === 'wait');
    assert.ok(waitAction);
    assert.equal(waitAction.restrictions[0].priorId, 'H');
    assert.deepEqual(waitAction.restrictions[0].position, [5, 10]);
    assert.ok(packet.actions.some(action => action.kind === 'draw' && action.gears.length === 1));

    console.log('transit-rules | 点级墨龄、多交点/重叠全程、两档选段、较早落笔、时刻回看、预算完工与导出定位全部通过');
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
    try {
        verifyTransitRules();
    } catch (error) {
        console.error(error);
        process.exit(1);
    }
}
