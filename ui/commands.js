import { element } from './dom.js';
export function commands(product, state, render) {
    const commands = (product.controls?.(state) || []).map(control => {
        const run = value => {
            try {
                state.message = control.run(value) || '';
            }
            catch (error) {
                state.message = error.message;
            }
            render();
        };
        if (control.options) {
            const select = element('select');
            for (const [value, label] of control.options) {
                const option = element('option', label);
                option.value = value;
                select.append(option);
            }
            select.value = control.value;
            select.onchange = () => run(select.value);
            const label = element('label', control.label);
            label.append(select);
            return label;
        }
        const button = element('button', control.label);
        button.type = 'button';
        button.disabled = !!control.disabled;
        button.onclick = () => run();
        return button;
    });
    document.querySelector('#work-actions').replaceChildren(...commands);
}
