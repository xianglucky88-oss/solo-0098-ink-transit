import assert from 'node:assert/strict';
import { product } from '../domain/product.js';
import { verify, verifyFill } from './usage-check.js';
const all = [...product.views, ...product.fillViews];
const id = process.argv[2];
const views = id ? all.filter(view => view.id === id) : all;
assert.ok(views.length, `Unknown workflow: ${id}`);
for (const view of views) {
    const report = (product.fillViews.includes(view) ? verifyFill : verify)(product, view);
    assert.ok(report.art?.svg || report.art?.rgba?.length, `${view.id} has no output`);
    console.log(`${view.id} | ${report.metrics.map(([label, value]) => `${label}=${value}`).join(' | ')}`);
}
assert.throws(() => product.load({ version: -1 }));
