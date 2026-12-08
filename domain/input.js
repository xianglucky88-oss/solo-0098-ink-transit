import { revision, finite, requireThat, sequence } from './guard.js';
import { length } from './distance.js';

function gearValues(p) {
    const candidates = [
        p.speeds,
        p.gears,
        p.speedGears,
        p.speedLevels,
        p.speedOptions,
        p.speedPair,
        p.twoSpeeds,
        Array.isArray(p.speed) ? p.speed : undefined,
        p.speed && typeof p.speed === 'object' ? p.speed : undefined,
    ].filter(value => value !== undefined && value !== null);

    for (const value of candidates) {
        if (Array.isArray(value))
            return value.slice(0, 2);
        if (typeof value === 'object')
            return [
                value.low ?? value.slow ?? value.min ?? value[0],
                value.high ?? value.fast ?? value.max ?? value[1],
            ];
    }

    if (p.speedLow !== undefined || p.speedHigh !== undefined
        || p.slowSpeed !== undefined || p.fastSpeed !== undefined
        || p.speed2 !== undefined || p.speedA !== undefined || p.speedB !== undefined
        || p.gear1 !== undefined || p.gear2 !== undefined) {
        return [
            p.speedLow ?? p.slowSpeed ?? p.speedA ?? p.gear1 ?? p.speed ?? p.speed2,
            p.speedHigh ?? p.fastSpeed ?? p.speedB ?? p.gear2 ?? p.speed2 ?? p.speed,
        ];
    }

    if (typeof p.speed === 'number')
        return [p.speed];

    throw new Error('笔具速度须为 1–3000 的数值，或提供两档速度数组。');
}

function normalizePen(p) {
    const rawGears = gearValues(p);
    requireThat(Array.isArray(rawGears) && rawGears.length >= 1 && rawGears.length <= 2,
        '笔具两档速度须为 1–2 项。');
    const gears = rawGears.map((value, index) => finite(value, 1, 3000, `走笔速度第 ${index + 1} 档`));
    const orderedGears = [...gears].sort((a, b) => a - b);
    return {
        id: p?.id,
        color: p.color,
        group: p.group,
        dry: p.dry,
        // `speed` remains the legacy single-speed field. For two gears it is the
        // fastest gear, so older consumers still see a valid drawing speed.
        speed: orderedGears.at(-1),
        gears: orderedGears,
        gearCount: orderedGears.length === 2 && orderedGears[0] !== orderedGears[1] ? 2 : 1,
    };
}

export function input(raw) {
    revision(raw);
    const sheet = sequence(raw.sheet, 2, 2, '纸幅').map(v => finite(v, 50, 4000, '纸幅'));
    const point = p => sequence(p, 2, 2, '坐标').map((v, i) => finite(v, 0, sheet[i], '纸内坐标'));
    const labels = new Set();
    function id(value) { requireThat(typeof value === 'string' && value.trim() && value.length <= 40 && !labels.has(value), '笔具和笔划各自须使用唯一名称（1–40 字）。'); labels.add(value); return value; }
    const pens = new Map(sequence(raw.pens, 1, 12, '笔具').map(p => {
        const name = id(p?.id);
        requireThat(/^#[0-9a-f]{6}$/i.test(p.color), '笔具颜色须为 #RRGGBB。');
        requireThat(typeof p.group === 'string' && p.group.trim() && p.group.length <= 40, '墨组须为 1–40 字。');
        const pen = normalizePen({ ...p, id: name });
        requireThat(Number.isFinite(p.dry) && p.dry >= 0 && p.dry <= 1000, '干燥时长须在 0–1000 范围内。');
        pen.dry = finite(p.dry, 0, 1000, '干燥时长');
        return [name, pen];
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
    return { sheet, park: point(raw.park), pens, strokes, liftSpeed: finite(raw.liftSpeed, 1, 3000, '抬笔速度'), swap: finite(raw.swap, 0, 1000, '换笔时长'), budget: finite(raw.budget, 0, 100000, '耗时上限') };
}
