import { product } from '../domain/product.js';
import { createSession, replaceSource } from './session.js';
import { draw } from './screen.js';
import { bind } from './inputs.js';
import { commands } from './commands.js';
const state = createSession(product);
const selectView = value => { state.view = value; render(); };
const refreshView = () => draw(product, state, selectView);
const render = () => {
    draw(product, state, selectView);
    commands(product, state, render, refreshView);
};
bind(source => {
    replaceSource(product, state, source);
    document.querySelector('#source-text').value = JSON.stringify(state.source, null, 2);
    render();
}, () => product.sample(), message => { document.querySelector('#notice').textContent = message; });
replaceSource(product, state, product.sample());
document.querySelector('#source-text').value = JSON.stringify(state.source, null, 2);
render();
