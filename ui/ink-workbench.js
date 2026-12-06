import { solveInkOrder, acceptanceOrder, renderMachineSheet, inkDraftSvg } from '../domain/ink/index.js';

const source = document.querySelector('#source');
const notice = document.querySelector('#notice');
const summary = document.querySelector('#summary');
const draftCard = document.querySelector('#draft-card');
const draftHost = document.querySelector('#draft');
const sheet = document.querySelector('#sheet');
const tables = document.querySelector('#tables');
const dlJson = document.querySelector('#dl-json');
const dlSvg = document.querySelector('#dl-svg');
let currentRecord = null;

function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
        if (key === 'class')
            node.className = value;
        else if (key === 'text')
            node.textContent = value;
        else
            node.setAttribute(key, value);
    }
    for (const child of [].concat(children)) {
        if (child == null)
            continue;
        node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
}

function table(columns, rows) {
    const t = el('table');
    const thead = t.createTHead().insertRow();
    for (const c of columns)
        thead.append(el('th', { scope: 'col', text: c }));
    const tbody = t.createTBody();
    for (const row of rows) {
        const tr = tbody.insertRow();
        for (const cell of row)
            tr.append(el('td', { text: cell ?? '—' }));
    }
    return t;
}

const f = (v, n = 3) => (Number.isFinite(v) ? Number(v.toFixed(n)).toString() : '—');

function render(record) {
    currentRecord = record;
    dlJson.disabled = false;
    dlSvg.disabled = record.status !== 'accepted';
    notice.textContent = '';
    summary.replaceChildren();
    tables.replaceChildren();

    const banner = el('div', {
        class: `banner ${record.status === 'accepted' ? 'ok' : 'no'}`,
        text: record.status === 'accepted'
            ? `交付合格机时单：完工 ${record.completionText ?? f(record.completion, 6)}s（预算 ${f(record.budget, 2)}s）｜必画 ${record.mandatorySelected}/${record.mandatoryCount}，选画 ${record.optionalSelected}/${record.optionalCount}`
            : `退单：${record.reasonLabel}（${record.reason}）——${record.message}`,
    });
    summary.append(banner);

    const metrics = el('div', { class: 'metrics' });
    const metric = (value, label) => metrics.append(el('div', { class: 'metric' }, [el('b', { text: value }), el('span', { text: label })]));
    if (record.status === 'accepted') {
        metric(record.completionText ?? f(record.completion, 4), '完工秒');
        metric(`${record.optionalSelected}/${record.optionalCount}`, '选画笔');
        metric(String(record.refills.length), '换囊次数');
        metric(f(record.totals.travelDistance, 2), '空走里程');
        metric(f(record.totals.paint, 2), '落笔秒');
    } else {
        const d = record.diagnosis ?? {};
        metric(record.reasonLabel, '诊断');
        metric(d.fastestCompletionText ?? (d.fastestCompletion != null ? f(d.fastestCompletion, 4) : '—'), '最快完工');
        metric(String(record.stationInventories.length), '补墨座');
        metric('0', '下发动作');
    }
    summary.append(metrics);

    sheet.textContent = renderMachineSheet(record);

    if (record.status === 'accepted') {
        draftCard.hidden = false;
        draftHost.replaceChildren();
        draftHost.innerHTML = inkDraftSvg(record);
        tables.append(el('h2', { text: '换囊记录' }));
        tables.append(table(
            ['补墨座', '位置', '笔具', '动作起止(s)', '用时', '废墨', '换前余墨→补满', '库存变化'],
            record.refills.map(r => [
                r.stationId, `(${r.at.map(v => f(v, 2)).join(',')})`, r.pen,
                `${f(r.start)}–${f(r.end)}`, f(r.duration), f(r.waste),
                `${f(r.inkBefore)}→${f(r.inkAfter)}`, `${r.stockBefore}→${r.stockAfter}`,
            ]),
        ));
        tables.append(el('h2', { text: '每笔收笔余墨' }));
        tables.append(table(
            ['笔划', '笔具', '方向', '起止(s)', '长度', '耗墨', '收笔余墨', '收笔点'],
            record.strokeResults.map(s => [
                s.id, s.pen, s.direction === 'reverse' ? '反向' : '正向',
                `${f(s.start)}–${f(s.end, 2)}`, f(s.length), f(s.inkUsed), f(s.endInk),
                `(${s.endPoint.map(v => f(v, 2)).join(',')})`,
            ]),
        ));
        tables.append(el('h2', { text: '各座库存回看' }));
        tables.append(table(
            ['补墨座', '位置', '换囊时间', '初始库存', '剩余库存', '耗用'],
            record.stationInventories.map(st => [
                st.id, `(${st.at.map(v => f(v, 2)).join(',')})`, f(st.replaceTime),
                Object.entries(st.initial).map(([p, n]) => `${p}:${n}`).join('，') || '—',
                Object.entries(st.remaining).map(([p, n]) => `${p}:${n}`).join('，') || '—',
                Object.entries(st.used).map(([p, n]) => `${p}:${n}`).join('，') || '—',
            ]),
        ));
    } else {
        draftCard.hidden = true;
        if (record.diagnosis?.inventory?.perPen) {
            tables.append(el('h2', { text: '库存诊断' }));
            tables.append(table(
                ['笔具', '必画笔', '最少换囊', '库存合计', '各座库存', '是否不足'],
                record.diagnosis.inventory.perPen.map(p => [
                    p.pen, p.requiredStrokes.join('、'), String(p.minimumRefills), String(p.availableCartridges),
                    p.byStation.map(s => `${s.station}=${s.cartridges}`).join('，'), p.shortage ? '不足' : '够',
                ]),
            ));
        }
        tables.append(el('h2', { text: '各座库存（退单原样保留）' }));
        tables.append(table(
            ['补墨座', '位置', '初始库存', '剩余库存'],
            record.stationInventories.map(st => [
                st.id, `(${st.at.map(v => f(v, 2)).join(',')})`,
                Object.entries(st.initial).map(([p, n]) => `${p}:${n}`).join('，') || '—',
                Object.entries(st.remaining).map(([p, n]) => `${p}:${n}`).join('，') || '—',
            ]),
        ));
    }
}

function run(raw) {
    try {
        render(solveInkOrder(raw));
    } catch (error) {
        notice.textContent = `素材无效：${error.message}`;
        summary.replaceChildren(el('div', { class: 'banner no', text: `输入校验失败：${error.message}` }));
    }
}

function loadSample(budget) {
    const raw = acceptanceOrder(budget);
    source.value = JSON.stringify(raw, null, 2);
    run(raw);
}

document.querySelector('#apply').onclick = () => {
    try {
        run(JSON.parse(source.value));
    } catch (error) {
        notice.textContent = `JSON 解析失败：${error.message}`;
    }
};
document.querySelector('#demo85').onclick = () => loadSample(8.5);
document.querySelector('#demo8').onclick = () => loadSample(8);

function download(name, mime, content) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}
dlJson.onclick = () => currentRecord && download(
    `ink-machine-record-${currentRecord.status}.json`, 'application/json', JSON.stringify(currentRecord, null, 2),
);
dlSvg.onclick = () => currentRecord && currentRecord.status === 'accepted' && download(
    'ink-draft.svg', 'image/svg+xml', inkDraftSvg(currentRecord),
);

loadSample(8.5);
