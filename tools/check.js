import assert from 'node:assert/strict';
import { product } from '../domain/product.js';
import { verify } from './usage-check.js';
const id = process.argv[2];
if (id === 'ink') {
    const { acceptanceChecks } = await import('./ink.js');
    acceptanceChecks();
    console.log('ink | 墨囊工单：8.5s 正解 6+√5、A 收笔余墨 3、库存 0；先 A 再补 9s；8s 退单且不扣库存/不下发动作；诊断与选画断言通过');
    process.exit(0);
}
const views = id ? product.views.filter(view => view.id === id) : product.views;
assert.ok(views.length, `Unknown workflow: ${id}`);
for (const view of views) {
    const report = verify(product, view);
    assert.ok(report.art?.svg || report.art?.rgba?.length, `${view.id} has no output`);
    console.log(`${view.id} | ${report.metrics.map(([label, value]) => `${label}=${value}`).join(' | ')}`);
}
assert.throws(() => product.load({ version: -1 }));
