import { element } from './dom.js';
export function navigation(views, active, select) {
    document.querySelector('#workflows').replaceChildren(...views.map(view => {
        const button = element('button', view.label);
        button.type = 'button';
        button.setAttribute('aria-pressed', String(view.id === active));
        button.onclick = () => select(view.id);
        return button;
    }));
}
