import { revision, finite, requireThat, sequence } from './guard.js';
import { length } from './distance.js';
import { parseMachine } from './eccentric.js';
export function input(raw) {
    revision(raw);
    const sheet = sequence(raw.sheet, 2, 2, '纸幅').map(v => finite(v, 50, 4000, '纸幅'));
    const point = p => sequence(p, 2, 2, '坐标').map((v, i) => finite(v, 0, sheet[i], '纸内坐标'));
    const liftSpeed = finite(raw.liftSpeed, 1, 3000, '抬笔速度');
    const machine = parseMachine(raw, liftSpeed);
    const park = raw.park ? point(raw.park) : machine ? null : point(raw.park);
    const labels = new Set();
    function id(value) { requireThat(typeof value === 'string' && value.trim() && value.length <= 40 && !labels.has(value), '笔具和笔划各自须使用唯一名称（1–40 字）。'); labels.add(value); return value; }
    const pens = new Map(sequence(raw.pens, 1, 12, '笔具').map(p => {
        const name = id(p?.id);
        requireThat(/^#[0-9a-f]{6}$/i.test(p.color), '笔具颜色须为 #RRGGBB。');
        requireThat(typeof p.group === 'string' && p.group.trim() && p.group.length <= 40, '墨组须为 1–40 字。');
        return [name, { id: name, speed: finite(p.speed, 1, 3000, '走笔速度'), dry: finite(p.dry, 0, 1000, '干燥时长'), group: p.group, color: p.color }];
    }));
    labels.clear();
    let count = 0;
    const strokes = sequence(raw.strokes, 1, 80, '笔划').map((s, index) => {
        const name = id(s?.id), pen = pens.get(s.pen), points = sequence(s.points, 2, 80, '笔划控制点').map(point), distance = length(points);
        requireThat(pen && distance > 1e-9 && typeof s.reversible === 'boolean', '笔划须选用已知笔具，长度为正且指定能否反向。');
        count += points.length;
        return { id: name, pen, points, order: index, distance, reversible: s.reversible };
    });
    requireThat(count <= 1200, '全稿最多 1200 个笔划控制点。');
    return { sheet, park, machine, pens, strokes, liftSpeed, swap: finite(raw.swap, 0, 1000, '换笔时长'), budget: finite(raw.budget, 0, 100000, '耗时上限') };
}
