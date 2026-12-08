import { element } from './dom.js';

export function commands(product, state, render, refreshView) {
    const commandsList = (product.controls?.(state) || []).map(control => {
        const run = value => {
            try {
                state.message = control.run(value) || '';
            } catch (error) {
                state.message = error.message;
            }
            render();
        };

        if (control.type === 'range') {
            const label = element('label', control.label);
            const input = element('input');
            input.type = 'range';
            input.min = String(control.min ?? 0);
            input.max = String(control.max ?? 100);
            input.step = String(control.step ?? 1);
            input.value = String(control.value ?? control.min ?? 0);
            input.setAttribute('aria-label', control.label);
            const output = element('output', Number(input.value).toFixed(2));
            output.className = 'range-value';
            input.addEventListener('input', () => {
                try {
                    control.run(input.value);
                    state.message = '';
                } catch (error) {
                    state.message = error.message;
                }
                output.textContent = Number(input.value).toFixed(2);
                if (refreshView)
                    refreshView();
                else
                    render();
            });
            label.append(input, output);
            return label;
        }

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
    document.querySelector('#work-actions').replaceChildren(...commandsList);
}
