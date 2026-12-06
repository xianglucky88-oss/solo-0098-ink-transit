import { requireThat, finite, sequence } from '../guard.js';
import { length } from '../distance.js';

// 墨囊工单输入契约（version: 1）：
// {
//   version: 1,
//   origin: [x, y],              // 验收起点 / 开机位置，默认 [0, 0]
//   budget: number,              // 时间预算（秒）
//   travelSpeed?: number,        // 空走速度，默认 1
//   swapTime?: number,          // 换笔耗时（秒），默认 0
//   pens: [{ id, capacity, initial, rate, speed?, dry?, group?, color? }],
//   stations: [{ id, at: [x,y], replaceTime?, stock: { penId: n } }],
//   strokes: [{ id, pen, points: [[x,y],...], required?, reversible? }]
// }
// 最多 12 笔；缺省 required=true（必画）、reversible=false（单向）。

const EPS = 1e-9;

function coord(value, label) {
    return sequence(value, 2, 2, label).map(v => finite(v, -1e9, 1e9, label));
}

export function parseInkOrder(raw) {
    requireThat(raw && typeof raw === 'object' && !Array.isArray(raw), '墨囊工单须为 JSON 对象。');
    requireThat(raw.version === 1, '墨囊工单仅接受 version=1 的素材。');
    const budget = finite(raw.budget, 0, 1e9, '耗时预算');
    const origin = raw.origin === undefined ? [0, 0] : coord(raw.origin, '验收起点');
    const travelSpeed = raw.travelSpeed === undefined ? 1 : finite(raw.travelSpeed, 1e-6, 1e6, '空走速度');
    const swapTime = raw.swapTime === undefined ? 0 : finite(raw.swapTime, 0, 1e6, '换笔耗时');

    const penIds = new Set();
    const pens = sequence(raw.pens, 1, 12, '笔具').map(p => {
        const id = p?.id;
        requireThat(typeof id === 'string' && id.trim() && id.length <= 40 && !penIds.has(id), '笔具须有唯一名称（1–40 字）。');
        penIds.add(id);
        const capacity = finite(p.capacity, 1e-9, 1e9, '笔容量');
        const initial = finite(p.initial ?? 0, 0, capacity, '笔具初余');
        const rate = finite(p.rate, 0, 1e6, '单位长度耗墨');
        const speed = p.speed === undefined ? 1 : finite(p.speed, 1e-6, 1e6, '走笔速度');
        const dry = p.dry === undefined ? 0 : finite(p.dry, 0, 1e6, '等干时长');
        const group = typeof p.group === 'string' && p.group.trim() ? p.group : id;
        const color = typeof p.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#45556e';
        return { id, capacity, initial, rate, speed, dry, group, color };
    });
    const penMap = new Map(pens.map(p => [p.id, p]));

    const stationIds = new Set();
    const stations = sequence(raw.stations ?? [], 0, 12, '补墨座').map((st, index) => {
        const id = st?.id;
        requireThat(typeof id === 'string' && id.trim() && id.length <= 40 && !stationIds.has(id), '补墨座须有唯一名称（1–40 字）。');
        stationIds.add(id);
        const at = coord(st.at, `补墨座「${id}」位置`);
        const replaceTime = st.replaceTime === undefined ? 1 : finite(st.replaceTime, 0, 1e6, `补墨座「${id}」换囊时间`);
        const stockRaw = st.stock ?? {};
        requireThat(stockRaw && typeof stockRaw === 'object' && !Array.isArray(stockRaw), `补墨座「${id}」库存须为按笔具编号的对象。`);
        const stock = new Map();
        for (const [penId, count] of Object.entries(stockRaw)) {
            requireThat(penMap.has(penId), `补墨座「${id}」库存记录了未知笔具「${penId}」。`);
            requireThat(Number.isInteger(count) && count >= 0 && count <= 100000, `补墨座「${id}」中「${penId}」库存须为 0–100000 的整数囊。`);
            stock.set(penId, count);
        }
        return { id, at, replaceTime, stock, index };
    });

    const strokeIds = new Set();
    const strokes = sequence(raw.strokes, 1, 12, '笔划').map((s, index) => {
        const id = s?.id;
        requireThat(typeof id === 'string' && id.trim() && id.length <= 40 && !strokeIds.has(id), '笔划须有唯一名称（1–40 字）。');
        strokeIds.add(id);
        const pen = penMap.get(s.pen);
        requireThat(pen, `笔划「${id}」须选用已知笔具。`);
        const points = sequence(s.points, 2, 200, `笔划「${id}」控制点`).map(p => coord(p, `笔划「${id}」坐标`));
        const distance = length(points);
        requireThat(distance > EPS, `笔划「${id}」长度须为正。`);
        const required = s.required === undefined ? true : s.required === true;
        requireThat(typeof s.required === 'undefined' || typeof s.required === 'boolean', `笔划「${id}」的必画/选画标记须为布尔值。`);
        const reversible = s.reversible === undefined ? false : s.reversible === true;
        requireThat(typeof s.reversible === 'undefined' || typeof s.reversible === 'boolean', `笔划「${id}」的换向标记须为布尔值。`);
        return { id, index, pen, points, distance, required, reversible, need: distance * pen.rate };
    });

    return { version: 1, origin, budget, travelSpeed, swapTime, pens, penMap, stations, strokeList: strokes };
}

// 诊断用：必画笔单笔耗墨超过笔容量（任何补囊都只能补到上限）。
export function capacityViolations(spec) {
    return spec.strokeList.filter(s => s.required && s.need > s.pen.capacity + EPS);
}

export { EPS };
