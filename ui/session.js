export function createSession(product) {
    return { source: null, result: null, view: product.views[0].id, options: {}, message: '' };
}
export function replaceSource(product, state, source) {
    const result = product.load(source);
    Object.assign(state, { source, result, options: {}, message: '素材已载入。' });
}
