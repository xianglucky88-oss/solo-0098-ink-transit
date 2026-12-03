import { element } from './dom.js';
export function records(columns, rows) {
    const host = document.querySelector('#records');
    host.hidden = columns.length === 0;
    const table = element('table');
    const header = table.createTHead().insertRow();
    for (const label of columns) {
        const heading = element('th', label);
        heading.scope = 'col';
        header.append(heading);
    }
    const body = table.createTBody();
    for (const row of rows) {
        const entry = body.insertRow();
        for (const cell of row)
            entry.append(element('td', cell ?? '—'));
    }
    host.replaceChildren(table);
}
