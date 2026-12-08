import assert from 'node:assert/strict';
import { intersects } from '../domain/intersection.js';
import { verifyPlan } from '../domain/verify.js';
export function verify(product, view) {
    const source = product.sample(), r = product.load(source);
    assert.equal(r.plan.done.length, source.strokes.length);
    assert.ok(r.totals.travel > 0 && r.totals.swap > 0);
    assert.ok(intersects([[0, 0], [3, 3]], [[2, 2], [4, 4]]));
    verifyPlan(r);
    const partial = product.load({ ...source, budget: 1 });
    assert.equal(partial.plan.remaining.length, source.strokes.length);
    const result = view.read(r, { step: 2 });
    if (view.id === 'export')
        assert.equal(JSON.parse(result.files[1].body).status, 'complete');
    return result;
}
