import { navigation } from './navigation.js';
import { metrics } from './metrics.js';
import { records } from './records.js';
import { proof } from './proof.js';
import { exportsPanel } from './exports.js';
import { viewList } from './session.js';
export function draw(product, state, select) {
    const views = viewList(product, state.result);
    const view = views.find(item => item.id === state.view) ?? views[0];
    const result = view.read(state.result, state.options);
    navigation(views, view.id, select);
    document.querySelector('#view-title').textContent = view.label;
    document.querySelector('#notice').textContent = state.message;
    document.querySelector('#description').textContent = result.description ?? '';
    metrics(result.metrics ?? []);
    records(result.columns ?? [], result.rows ?? []);
    proof(result.art);
    exportsPanel(result.files ?? []);
}
