export function createSession(product) {
    return { source: null, result: null, view: product.views[0].id, options: {}, message: '' };
}
export function viewList(product, result) {
    return result?.kind === 'fill' ? product.fillViews : product.views;
}
export function replaceSource(product, state, source) {
    const result = product.load(source);
    const views = viewList(product, result);
    const view = views.some(item => item.id === state.view) ? state.view : views[0].id;
    Object.assign(state, { source, result, view, options: {}, message: '素材已载入。' });
}
