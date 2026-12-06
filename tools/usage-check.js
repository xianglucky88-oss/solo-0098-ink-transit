import assert from 'node:assert/strict';
import { intersects } from '../domain/intersection.js';
import { fillReview } from '../domain/fill.js';
export function verify(product, view) {
    const source = product.sample(), r = product.load(source);
    assert.equal(r.plan.done.length, source.strokes.length);
    assert.ok(r.totals.travel > 0 && r.totals.swap > 0);
    assert.ok(intersects([[0, 0], [3, 3]], [[2, 2], [4, 4]]));
    const index = new Map(r.plan.done.map((event, i) => [event.id, i]));
    for (const event of r.plan.done)
        for (const other of r.cross.get(event.id)) {
            const prior = r.plan.done[index.get(other)];
            if (index.get(other) < index.get(event.id))
                assert.ok(event.start >= prior.dryAt);
        }
    const partial = product.load({ ...source, budget: 1 });
    assert.equal(partial.plan.remaining.length, source.strokes.length);
    const result = view.read(r, { step: 2 });
    if (view.id === 'export')
        assert.equal(JSON.parse(result.files[1].body).status, 'complete');
    return result;
}
export function verifyFill(product, view) {
    const source = product.fillSample(), r = product.load(source);
    assert.equal(r.kind, 'fill');
    // 预算 6.5 秒：只交 L，最早 5+√2 秒
    assert.equal(r.fill.cells, 3);
    assert.ok(Math.abs(r.fill.time - (5 + Math.SQRT2)) < 1e-9, `L 最早工时 ${r.fill.time}`);
    assert.deepEqual(r.fill.painted, [[0, 0], [1, 0], [0, 1]]);
    // 未选整块一格也不画
    assert.deepEqual(r.fill.blocks.filter(b => !b.delivered).map(b => b.cells), [[[3, 0]]]);
    // 2.5 秒仅首格涂好，L 缺角留白
    const review = fillReview(r, 2.5);
    assert.deepEqual(review.painted.map(p => p.cell), [[0, 0]]);
    assert.equal(review.doneBlocks.length, 0);
    // 机时单连贯，可按格心、朝向和时间重放
    let clock = 0;
    for (const e of r.fill.events) {
        assert.ok(Math.abs(e.start - clock) < 1e-9 && e.end >= e.start - 1e-12);
        clock = e.end;
    }
    assert.ok(Math.abs(clock - r.fill.time) < 1e-9);
    // 预算改 6.4 秒：只交独格，用时 5 秒
    const tight = product.load({ ...source, budget: 6.4 });
    assert.deepEqual(tight.fill.painted, [[3, 0]]);
    assert.ok(Math.abs(tight.fill.time - 5) < 1e-9, `独格工时 ${tight.fill.time}`);
    // 走速改 1、预算 8.5 秒、空行照旧：再交 L，最早 7+√2 秒
    const slow = product.load({ ...source, paintSpeed: 1, budget: 8.5 });
    assert.equal(slow.fill.cells, 3);
    assert.ok(Math.abs(slow.fill.time - (7 + Math.SQRT2)) < 1e-9, `慢速 L 工时 ${slow.fill.time}`);
    // 普通折线工单照旧
    assert.equal(product.load(product.sample()).plan.done.length, product.sample().strokes.length);
    const result = view.read(r, { step: 2 });
    if (view.id === 'fill-export')
        assert.equal(JSON.parse(result.files[1].body).status, 'partial');
    return result;
}
