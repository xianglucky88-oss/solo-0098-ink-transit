import { element } from './dom.js';
export function metrics(values) {
    const list = element('dl');
    for (const [label, value] of values)
        list.append(element('dt', label), element('dd', value ?? '—'));
    document.querySelector('#metrics').replaceChildren(list);
}
