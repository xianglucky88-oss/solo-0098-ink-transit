import assert from 'node:assert/strict';
import { product } from '../domain/product.js';
import { verify } from './usage-check.js';
const id = process.argv[2];
if (id === 'eccentric') {
    const { acceptanceChecks } = await import('./eccentric-check.js');
    acceptanceChecks();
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
