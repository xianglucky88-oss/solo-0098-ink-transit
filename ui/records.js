function renderTable({ columns = [], rows = [], caption } = {}) {
    const host = document.createElement('div');
    host.className = 'record-table';
    if (caption) {
        const title = document.createElement('h3');
        title.textContent = caption;
        host.append(title);
    }
    const table = document.createElement('table');
    const header = table.createTHead().insertRow();
    for (const label of columns) {
        const heading = document.createElement('th');
        heading.scope = 'col';
        heading.textContent = label;
        header.append(heading);
    }
    const body = table.createTBody();
    for (const row of rows) {
        const entry = body.insertRow();
        for (const cell of row) {
            const td = document.createElement('td');
            td.textContent = cell ?? '—';
            entry.append(td);
        }
    }
    host.append(table);
    return host;
}

export function records(tables) {
    const host = document.querySelector('#records');
    const normalized = Array.isArray(tables)
        && tables.length > 0
        && (Array.isArray(tables[0]) || (tables[0] && Array.isArray(tables[0].columns)))
        ? tables.map(table => Array.isArray(table) ? { columns: table[0], rows: table[1] } : table)
        : [{ columns: [], rows: [] }];
    const hasRows = normalized.some(table => (table.rows ?? []).length > 0 || (table.columns ?? []).length > 0);
    host.hidden = !hasRows;
    host.replaceChildren(...normalized.map(renderTable));
}
