// 偏心笔座走笔机：把“原稿笔尖线”转换为带轴心、编码器卷绕角和压夹约束的机台计划。
//
// 坐标/角度约定：
// - 所有纸面坐标仍以工单 strokes[].points 的笔尖坐标为准。
// - holderAngle 表示“笔尖 -> 轴心”的偏心向量角，因此直段上轴心沿行笔方向领先 e。
// - 编码器实际读数 E（未取模、可卷绕）与安装刻度 S 的关系为 holderAngle = E - S。
// - 机械角限约束 E（默认）或 holderAngle（angleLimitDomain: "orientation"）。
// - 压夹矩形按闭区域处理；线段/扫掠弧擦边即碰撞。
import { distance } from './distance.js';
import { release } from './drying.js';
import { intersects } from './intersection.js';
import { orientations } from './orientations.js';
import { finite, requireThat } from './guard.js';
import { totals } from './totals.js';

const TAU = Math.PI * 2;
const EPS = 1e-8;
const ANG_EPS = 1e-10;
const TIME_EPS = 1e-9;

const UNITS = {
    deg: { name: 'deg', full: 360, factor: Math.PI / 180, toRaw: rad => rad * 180 / Math.PI },
    rad: { name: 'rad', full: TAU, factor: 1, toRaw: rad => rad },
};

const clampNumber = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (a, b, t) => a + (b - a) * t;
const modAngle = angle => ((angle % TAU) + TAU) % TAU;
export const wrapSignedAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const unitVector = angle => [Math.cos(angle), Math.sin(angle)];
const sameTime = (a, b) => Math.abs(a - b) <= TIME_EPS;

function point2(value, label) {
    if (Array.isArray(value) && value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1])))
        return [Number(value[0]), Number(value[1])];
    if (value && typeof value === 'object' && Number.isFinite(value.x) && Number.isFinite(value.y))
        return [value.x, value.y];
    throw new Error(`${label}须为 [x, y] 或 { x, y }。`);
}

function numberOr(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function parseScaleList(config) {
    const raw = config.scales ?? config.installationScales ?? config.mountingScales ?? config.scaleList ?? config.ticks
        ?? config['安装刻度'] ?? config['刻度'] ?? config['安装刻度列表'];
    const list = Array.isArray(raw) ? raw : raw?.values ?? raw?.scales ?? raw?.ticks;
    requireThat(Array.isArray(list) && list.length >= 1 && list.length <= 24, '安装刻度须列出 1–24 个。');
    return list.map((item, index) => {
        let value;
        let id;
        let label;
        if (typeof item === 'number') {
            value = item;
            id = `scale-${index + 1}`;
            label = `刻度 ${index + 1}（${value}）`;
        } else if (item && typeof item === 'object') {
            value = item.value ?? item.scale ?? item.angle ?? item.encoder ?? item.encoderOffset ?? item.tick ?? item.reading;
            id = String(item.id ?? item.name ?? `scale-${index + 1}`);
            label = String(item.label ?? item.name ?? item.mark ?? value);
        }
        requireThat(Number.isFinite(value), `第 ${index + 1} 个安装刻度须为有限角值。`);
        return { id, value, label, index };
    });
}

function resolveAngleUnit(config, scales, encoderInitial, limitRaw) {
    const explicit = config.angleUnit ?? config.angleUnits ?? config.angularUnit ?? config['角度单位']
        ?? (config.anglesInDegrees === true ? 'deg' : config.anglesInDegrees === false ? 'rad' : undefined);
    if (explicit === 'deg' || explicit === 'degree' || explicit === 'degrees')
        return UNITS.deg;
    if (explicit === 'rad' || explicit === 'radian' || explicit === 'radians')
        return UNITS.rad;

    const probes = [encoderInitial, ...scales.map(scale => scale.value)];
    if (Array.isArray(limitRaw))
        probes.push(...limitRaw.filter(Number.isFinite));
    else if (limitRaw && typeof limitRaw === 'object')
        probes.push(...Object.values(limitRaw).filter(Number.isFinite));
    // 未显式给单位时，用“是否出现超过两弧度的角值”区分度/弧度工单。
    return probes.some(value => Math.abs(value) > TAU + 1e-6) ? UNITS.deg : UNITS.rad;
}

function parseAngleLimit(config, unit) {
    const raw = config.angleLimit ?? config.mechanicalAngleLimit ?? config.angleRange ?? config.angleLimits ?? config.limit
        ?? config['机械角限'] ?? config['角限'] ?? config['角度限制'];
    let min;
    let max;
    if (Array.isArray(raw)) {
        requireThat(raw.length === 2 && raw.every(Number.isFinite), '机械角限须为 [下限, 上限]。');
        [min, max] = raw;
    } else if (raw && typeof raw === 'object') {
        min = raw.min ?? raw.lower ?? raw.lo ?? raw.minAngle ?? raw.start;
        max = raw.max ?? raw.upper ?? raw.hi ?? raw.maxAngle ?? raw.end;
    }
    requireThat(Number.isFinite(min) && Number.isFinite(max), '工单须给出机械角限。');
    if (min > max) [min, max] = [max, min];
    requireThat(max - min > 0, '机械角限跨度须为正。');
    requireThat(max - min <= 2 * unit.full + 1e-6 * unit.full, '机械角限跨度至多两圈。');
    const domainRaw = config.angleLimitDomain ?? config.limitAppliesTo ?? config.angleLimitTarget ?? 'encoder';
    const domain = ['orientation', 'holder', 'holder-angle', 'direction'].includes(String(domainRaw))
        ? 'orientation' : 'encoder';
    return {
        rawMin: min,
        rawMax: max,
        minRad: min * unit.factor,
        maxRad: max * unit.factor,
        domain,
    };
}

function parseClamp(config) {
    const raw = config.clampRectangle ?? config.clampRect ?? config.pressureClamp ?? config.clampRegion ?? config.clamp
        ?? config['压夹矩形'] ?? config['压夹'] ?? config['夹具矩形'];
    requireThat(raw !== undefined && raw !== null, '工单须给出压夹矩形。');
    let minX;
    let minY;
    let maxX;
    let maxY;
    if (Array.isArray(raw)) {
        if (raw.length === 4 && raw.every(Number.isFinite)) {
            [minX, minY, maxX, maxY] = raw;
        } else if (raw.length === 2 && Array.isArray(raw[0]) && Array.isArray(raw[1])) {
            const [a, b] = [point2(raw[0], '压夹矩形角点'), point2(raw[1], '压夹矩形角点')];
            [minX, minY] = a;
            [maxX, maxY] = b;
        } else if (raw.length === 2 && raw.every(item => Array.isArray(item))) {
            const [a, b] = [point2(raw[0], '压夹矩形角点'), point2(raw[1], '压夹矩形角点')];
            [minX, minY] = a;
            [maxX, maxY] = b;
        }
    } else if (raw && typeof raw === 'object') {
        if (Number.isFinite(raw.minX) && Number.isFinite(raw.maxX)) {
            minX = raw.minX; maxX = raw.maxX; minY = raw.minY ?? raw.y; maxY = raw.maxY ?? raw.y + raw.height;
        } else if (Number.isFinite(raw.left) && Number.isFinite(raw.right)) {
            minX = raw.left; maxX = raw.right; minY = raw.top ?? raw.minY; maxY = raw.bottom ?? raw.maxY;
        } else if (Number.isFinite(raw.x) && Number.isFinite(raw.y) && Number.isFinite(raw.width) && Number.isFinite(raw.height)) {
            minX = raw.x; minY = raw.y; maxX = raw.x + raw.width; maxY = raw.y + raw.height;
        } else if (raw.p1 && raw.p2) {
            const a = point2(raw.p1, '压夹矩形角点');
            const b = point2(raw.p2, '压夹矩形角点');
            [minX, minY] = a;
            [maxX, maxY] = b;
        }
    }
    requireThat([minX, minY, maxX, maxY].every(Number.isFinite), '压夹矩形须可解析为 minX,minY,maxX,maxY。');
    if (minX > maxX) [minX, maxX] = [maxX, minX];
    if (minY > maxY) [minY, maxY] = [maxY, minY];
    requireThat(maxX > minX && maxY > minY, '压夹矩形须有正面积。');
    return { minX, minY, maxX, maxY };
}

const MACHINE_MARKERS = [
    'machine', 'eccentricity', 'eccentricDistance', 'eccentric', 'axisOffset',
    'initialAxis', 'axisInitial', 'encoderInitial', 'initialEncoder', 'encoderReading',
    'angleLimit', 'mechanicalAngleLimit', 'scales', 'installationScales', 'clampRectangle',
    'clampRect', 'pressureClamp',
    '偏心距', '偏心距离', '首笔前的轴心', '首笔前轴心', '初始轴心', '编码器初始角',
    '转速', '机械角限', '安装刻度', '压夹矩形',
];

const pickConfig = (config, keys) => {
    for (const key of keys) {
        const value = config[key];
        if (value !== undefined && value !== null && value !== '')
            return value;
    }
    return undefined;
};

export function parseMachine(raw, fallbackAxisSpeed) {
    if (!raw || typeof raw !== 'object')
        return null;
    const nestedKey = ['machine', '偏心笔座', '走笔机', '机台', '偏心机台'].find(key => raw[key] && typeof raw[key] === 'object');
    const hasNested = Boolean(nestedKey);
    const hasMarker = MACHINE_MARKERS.some(key => key in raw && key !== 'machine');
    if (!hasNested && !hasMarker)
        return null;
    const config = hasNested ? raw[nestedKey] : raw;

    const eccentricity = finite(
        pickConfig(config, ['eccentricity', 'eccentricDistance', 'eccentric', 'axisOffset', '偏心距', '偏心距离']),
        1e-9, 100000, '偏心距',
    );
    const initialAxis = point2(
        pickConfig(config, ['initialAxis', 'axisInitial', 'startAxis', 'axis', '首笔前的轴心', '首笔前轴心', '初始轴心', '轴心']),
        '首笔前轴心',
    );
    const encoderInitial = finite(
        pickConfig(config, ['encoderInitial', 'initialEncoder', 'encoder', 'encoderReading', '编码器初始角', '初始编码器角', '编码器读数']),
        -1e9, 1e9, '编码器初始角',
    );
    const rotationSpeedRaw = finite(
        pickConfig(config, ['rotationSpeed', 'angularSpeed', 'rotateSpeed', 'turnSpeed', '转速', '转角速度']),
        1e-9, 1e9, '转速',
    );
    const axisSpeedRaw = finite(
        pickConfig(config, ['axisSpeed', 'travelSpeed', 'moveSpeed', 'axisMoveSpeed', '移轴速度', '空走速度', '抬笔速度'])
            ?? fallbackAxisSpeed ?? raw.liftSpeed,
        1e-9, 100000, '移轴速度',
    );

    const scales = parseScaleList(config);
    const limitRaw = config.angleLimit ?? config.mechanicalAngleLimit ?? config.angleRange ?? config.angleLimits ?? config.limit
        ?? config['机械角限'] ?? config['角限'] ?? config['角度限制'];
    const unit = resolveAngleUnit(config, scales, encoderInitial, limitRaw);
    const angleLimit = parseAngleLimit(config, unit);
    const clamp = parseClamp(config);
    if (angleLimit.domain === 'encoder') {
        const angleEps = 1e-7 * Math.max(1, Math.abs(angleLimit.rawMin), Math.abs(angleLimit.rawMax));
        requireThat(
            encoderInitial >= angleLimit.rawMin - angleEps && encoderInitial <= angleLimit.rawMax + angleEps,
            '编码器初始角须在机械角限内。',
        );
    }

    const speedUnitName = config.rotationSpeedUnit ?? config.speedAngleUnit ?? unit.name;
    const speedUnit = speedUnitName === 'rad' || speedUnitName === 'radian' || speedUnitName === 'radians' ? UNITS.rad : UNITS.deg;
    const rotationSpeedRad = rotationSpeedRaw * speedUnit.factor;
    for (const scale of scales)
        scale.valueRad = scale.value * unit.factor;

    return {
        enabled: true,
        eccentricity,
        initialAxis,
        encoderInitial,
        encoderInitialRad: encoderInitial * unit.factor,
        angleUnit: unit.name,
        angleFull: unit.full,
        toRad: value => value * unit.factor,
        toRaw: rad => unit.toRaw(rad),
        rotationSpeed: rotationSpeedRaw,
        rotationSpeedRad,
        axisSpeed: axisSpeedRaw,
        angleLimit,
        clamp,
        scales,
        tieDirection: config.tieDirection ?? 'positive-first',
    };
}

// ---------------------------------------------------------------------------
// 几何与连续碰撞
// ---------------------------------------------------------------------------

export function segmentHitsRect(a, b, rect, eps = EPS) {
    const inside = p => p[0] >= rect.minX - eps && p[0] <= rect.maxX + eps
        && p[1] >= rect.minY - eps && p[1] <= rect.maxY + eps;
    if (inside(a) || inside(b))
        return true;
    const edges = [
        [[rect.minX, rect.minY], [rect.maxX, rect.minY]],
        [[rect.maxX, rect.minY], [rect.maxX, rect.maxY]],
        [[rect.maxX, rect.maxY], [rect.minX, rect.maxY]],
        [[rect.minX, rect.maxY], [rect.minX, rect.minY]],
    ];
    return edges.some(([c, d]) => intersects([a, b], [c, d]));
}

// 直段上连接器方向不变且沿行笔方向平移；任意时刻连接器的并集等于从笔尖起点
// 到“本段结束时轴心”的延长线段。检查该扫掠并集即可覆盖整段落笔过程。
export function straightConnectorHitsRect(tipStart, directionAngle, segmentLength, eccentricity, rect) {
    const [dx, dy] = unitVector(directionAngle);
    const sweepEnd = [
        tipStart[0] + (segmentLength + eccentricity) * dx,
        tipStart[1] + (segmentLength + eccentricity) * dy,
    ];
    return segmentHitsRect(tipStart, sweepEnd, rect);
}

function addMappedAngle(list, angle, lo, hi, full = TAU) {
    const base = modAngle(angle) * (full === TAU ? 1 : 1); // modAngle 已按弧度；输入圈长只用于外部单位
    for (let k = -3; k <= 3; k += 1) {
        const candidate = base + k * TAU;
        if (candidate >= lo - EPS && candidate <= hi + EPS)
            list.push(clampNumber(candidate, lo, hi));
    }
}

function addCircleEdgeAngles(list, tip, radius, edge, lo, hi) {
    const [c, d] = edge;
    const fx = c[0] - tip[0];
    const fy = c[1] - tip[1];
    const vx = d[0] - c[0];
    const vy = d[1] - c[1];
    const aa = vx * vx + vy * vy;
    if (aa <= EPS)
        return;
    const bb = 2 * (fx * vx + fy * vy);
    const cc = fx * fx + fy * fy - radius * radius;
    let discriminant = bb * bb - 4 * aa * cc;
    if (discriminant < -1e-7)
        return;
    discriminant = Math.max(0, discriminant);
    const root = Math.sqrt(discriminant);
    for (const t of [(-bb - root) / (2 * aa), (-bb + root) / (2 * aa)]) {
        if (t < -EPS || t > 1 + EPS)
            continue;
        const q = [c[0] + t * vx, c[1] + t * vy];
        addMappedAngle(list, Math.atan2(q[1] - tip[1], q[0] - tip[0]), lo, hi);
    }
}

function distancePointRect(point, rect) {
    const dx = point[0] < rect.minX ? rect.minX - point[0]
        : point[0] > rect.maxX ? point[0] - rect.maxX : 0;
    const dy = point[1] < rect.minY ? rect.minY - point[1]
        : point[1] > rect.maxY ? point[1] - rect.maxY : 0;
    return Math.hypot(dx, dy);
}

// 折点转向：笔尖固定，轴心沿半径 e 的圆弧运动，而碰撞物是 P 到轴心的整条径向段。
// 收集碰撞状态可能变化的临界角（矩形角向、半径圆与夹边交点），再检查临界点和区间中点。
export function arcConnectorHitsRect(tip, eccentricity, fromAngle, delta, rect) {
    // 任意径向连接器都在以 P 为圆心、e 为半径的圆盘内；夹矩形距 P 超过 e 时必不碰撞。
    if (distancePointRect(tip, rect) > eccentricity + EPS)
        return false;
    if (segmentHitsRect(tip, tip, rect))
        return true;
    if (Math.abs(delta) <= ANG_EPS) {
        const axis = [tip[0] + eccentricity * Math.cos(fromAngle), tip[1] + eccentricity * Math.sin(fromAngle)];
        return segmentHitsRect(tip, axis, rect);
    }
    const toAngle = fromAngle + delta;
    const lo = Math.min(fromAngle, toAngle);
    const hi = Math.max(fromAngle, toAngle);
    const critical = [lo, hi];

    const corners = [
        [rect.minX, rect.minY], [rect.maxX, rect.minY],
        [rect.maxX, rect.maxY], [rect.minX, rect.maxY],
    ];
    for (const corner of corners)
        addMappedAngle(critical, Math.atan2(corner[1] - tip[1], corner[0] - tip[0]), lo, hi);

    const edges = [
        [[rect.minX, rect.minY], [rect.maxX, rect.minY]],
        [[rect.maxX, rect.minY], [rect.maxX, rect.maxY]],
        [[rect.maxX, rect.maxY], [rect.minX, rect.maxY]],
        [[rect.minX, rect.maxY], [rect.minX, rect.minY]],
    ];
    for (const edge of edges)
        addCircleEdgeAngles(critical, tip, eccentricity, edge, lo, hi);

    const angles = [...new Set(critical.map(angle => Number(angle.toFixed(12))))]
        .filter(angle => angle >= lo - EPS && angle <= hi + EPS)
        .sort((a, b) => a - b);

    const touchesAt = theta => {
        const axis = [tip[0] + eccentricity * Math.cos(theta), tip[1] + eccentricity * Math.sin(theta)];
        return segmentHitsRect(tip, axis, rect);
    };
    for (const theta of angles)
        if (touchesAt(theta))
            return true;
    for (let i = 0; i < angles.length - 1; i += 1) {
        if (touchesAt((angles[i] + angles[i + 1]) / 2))
            return true;
    }
    // 数值安全网：临界解析已覆盖拓扑变化，均匀采样只用于发现实现遗漏。
    for (let i = 1; i < 32; i += 1) {
        if (touchesAt(lerp(lo, hi, i / 32)))
            return true;
    }
    return false;
}

// 从当前未取模朝向转到目标段方向；返回短弧和顺/逆另一弧。端点保留未卷绕值。
export function rotationOptions(fromAngle, targetAngle) {
    const target = modAngle(targetAngle);
    const current = modAngle(fromAngle);
    const base = wrapSignedAngle(target - current);
    const options = [{ delta: base, rank: 0, direction: Math.sign(base) || 1 }];
    if (Math.abs(base) > ANG_EPS) {
        const other = base - Math.sign(base) * TAU;
        options.push({ delta: other, rank: 1, direction: Math.sign(other) || -1 });
    }
    return options.map(option => ({
        ...option,
        fromAngle,
        toAngle: fromAngle + option.delta,
    }));
}

function anglePathLegal(machine, scale, fromHolderAngle, toHolderAngle) {
    const domain = machine.angleLimit.domain;
    const fromReading = domain === 'orientation' ? fromHolderAngle : fromHolderAngle + scale.valueRad;
    const toReading = domain === 'orientation' ? toHolderAngle : toHolderAngle + scale.valueRad;
    const { minRad, maxRad } = machine.angleLimit;
    return fromReading >= minRad - EPS && fromReading <= maxRad + EPS
        && toReading >= minRad - EPS && toReading <= maxRad + EPS;
}

// ---------------------------------------------------------------------------
// 工单展开与逐笔候选
// ---------------------------------------------------------------------------

function effectiveNodes(points) {
    const nodes = [];
    for (const rawPoint of points) {
        const point = point2(rawPoint, '笔划坐标');
        if (!nodes.length || distance(nodes.at(-1), point) > 1e-10)
            nodes.push(point);
    }
    return nodes;
}

function buildSegments(nodes) {
    const segments = [];
    for (let i = 0; i < nodes.length - 1; i += 1) {
        const from = nodes[i];
        const to = nodes[i + 1];
        const length = distance(from, to);
        if (length <= 1e-10)
            continue;
        const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
        segments.push({ from, to, length, angle, direction: modAngle(angle) });
    }
    return segments;
}

function initialMachineState(spec, scale) {
    const machine = spec.machine;
    const holderAngle = machine.encoderInitialRad - scale.valueRad;
    const initialTip = [
        machine.initialAxis[0] - machine.eccentricity * Math.cos(holderAngle),
        machine.initialAxis[1] - machine.eccentricity * Math.sin(holderAngle),
    ];
    return {
        time: 0,
        pen: null,
        point: initialTip,
        tip: initialTip,
        axis: machine.initialAxis.slice(),
        holderAngle,
        encoderAngle: machine.encoderInitialRad,
        initialTip,
        done: [],
    };
}

function evaluateOrientation(state, spec, cross, stroke, orientation, scale) {
    const machine = spec.machine;
    const e = machine.eccentricity;
    const points = orientation.points;
    const nodes = effectiveNodes(points);
    const segments = buildSegments(nodes);
    if (segments.length === 0)
        return null;

    const first = segments[0];
    // 直段碰撞与卷绕表示无关；任一落笔直段的连接器扫掠碰夹，整个笔向都不合规。
    for (const segment of segments) {
        if (straightConnectorHitsRect(segment.from, segment.angle, segment.length, e, machine.clamp))
            return null;
    }
    const axisStart = [
        first.from[0] + e * Math.cos(first.angle),
        first.from[1] + e * Math.sin(first.angle),
    ];
    const axisDistance = distance(state.axis, axisStart);
    const axisTime = axisDistance / machine.axisSpeed;
    const swap = stroke.pen.id === state.pen ? 0 : spec.swap;
    const drawTime = stroke.distance / stroke.pen.speed;

    const terminalChoices = [];
    const setupOptions = rotationOptions(state.holderAngle, first.angle);

    for (const setup of setupOptions) {
        const firstWinding = Math.round((setup.toAngle - first.direction) / TAU);
        const firstHolder = first.direction + firstWinding * TAU;
        const setupDelta = firstHolder - state.holderAngle;
        if (!anglePathLegal(machine, scale, state.holderAngle, firstHolder))
            continue;

        const setupTurnTime = Math.abs(setupDelta) / machine.rotationSpeedRad;
        const setupRecord = {
            rank: setup.rank,
            fromHolderAngle: state.holderAngle,
            toHolderAngle: firstHolder,
            signedAngleRad: setupDelta,
            direction: Math.sign(setupDelta) || 1,
            duration: setupTurnTime,
        };

        // 同一折点方向在角限跨度 ≤ 两圈时只有有限个卷绕表示；按“当前角键”剪枝，
        // 同角状态只保留累计折转时间最短、次序最靠前的路径。
        let dp = new Map([[firstWinding, {
            holder: firstHolder,
            foldTime: 0,
            folds: [],
            methodKey: `${setup.rank}`,
        }]]);

        for (let segmentIndex = 1; segmentIndex < segments.length; segmentIndex += 1) {
            const previous = segments[segmentIndex - 1];
            const segment = segments[segmentIndex];
            const vertex = segment.from; // 即 nodes[segmentIndex]
            const nextDP = new Map();

            for (const current of dp.values()) {
                for (const turn of rotationOptions(current.holder, segment.angle)) {
                    const winding = Math.round((turn.toAngle - segment.direction) / TAU);
                    const holder = segment.direction + winding * TAU;
                    const delta = holder - current.holder;
                    if (!anglePathLegal(machine, scale, current.holder, holder))
                        continue;
                    if (arcConnectorHitsRect(vertex, e, current.holder, delta, machine.clamp))
                        continue;

                    const duration = Math.abs(delta) / machine.rotationSpeedRad;
                    const fold = {
                        foldIndex: segmentIndex - 1,
                        vertexIndex: segmentIndex,
                        point: vertex.slice(),
                        fromDirection: previous.angle,
                        toDirection: segment.angle,
                        fromHolderAngle: current.holder,
                        toHolderAngle: holder,
                        signedAngleRad: delta,
                        direction: Math.sign(delta) || 1,
                        duration,
                        fromAxis: [
                            vertex[0] + e * Math.cos(current.holder),
                            vertex[1] + e * Math.sin(current.holder),
                        ],
                        toAxis: [
                            vertex[0] + e * Math.cos(holder),
                            vertex[1] + e * Math.sin(holder),
                        ],
                        collision: 'clear',
                    };
                    const candidateState = {
                        holder,
                        foldTime: current.foldTime + duration,
                        folds: [...current.folds, fold],
                        methodKey: `${current.methodKey}/${turn.rank}`,
                    };
                    const existing = nextDP.get(winding);
                    const better = !existing
                        || candidateState.foldTime < existing.foldTime - TIME_EPS
                        || (sameTime(candidateState.foldTime, existing.foldTime)
                            && candidateState.methodKey < existing.methodKey);
                    if (better)
                        nextDP.set(winding, candidateState);
                }
            }
            dp = nextDP;
            if (dp.size === 0)
                break;
        }

        for (const terminal of dp.values()) {
            const ready = state.time + swap + axisTime + setupTurnTime;
            const releaseResult = release(cross, stroke, state.done, ready);
            const start = releaseResult.releaseAt;
            const end = start + drawTime + terminal.foldTime;
            terminalChoices.push({
                end,
                start,
                ready,
                wait: start - ready,
                blocking: releaseResult.blocking,
                swap,
                axisDistance,
                axisTime,
                axisStart,
                drawTime,
                setup: setupRecord,
                terminal,
                methodKey: terminal.methodKey,
            });
        }
    }

    if (terminalChoices.length === 0)
        return null;
    terminalChoices.sort((a, b) => a.end - b.end || a.methodKey.localeCompare(b.methodKey));
    return terminalChoices[0];
}

function radToReading(machine, rad) {
    return machine.toRaw(rad);
}

function annotatePhases(event, context) {
    const { state, stroke, choice, spec, scale, segments } = context;
    const machine = spec.machine;
    const e = machine.eccentricity;
    const phases = [];
    let cursor = state.time;

    if (choice.swap > 0) {
        phases.push({
            kind: 'swap',
            start: cursor,
            end: cursor + choice.swap,
            duration: choice.swap,
            penFrom: state.pen,
            penTo: stroke.pen.id,
            axis: state.axis.slice(),
            holderAngle: state.holderAngle,
            encoderReading: radToReading(machine, state.encoderAngle),
            penDown: false,
        });
        cursor += choice.swap;
    }

    const axisMoveEnd = cursor + choice.axisTime;
    phases.push({
        kind: 'axis-move',
        start: cursor,
        end: axisMoveEnd,
        duration: choice.axisTime,
        fromAxis: state.axis.slice(),
        toAxis: choice.axisStart.slice(),
        holderAngle: state.holderAngle,
        fromEncoderReading: radToReading(machine, state.encoderAngle),
        toEncoderReading: radToReading(machine, state.encoderAngle),
        penDown: false,
    });
    cursor = axisMoveEnd;

    const preTurnEnd = cursor + choice.setup.duration;
    phases.push({
        kind: 'pre-turn',
        start: cursor,
        end: preTurnEnd,
        duration: choice.setup.duration,
        axis: choice.axisStart.slice(),
        fromHolderAngle: choice.setup.fromHolderAngle,
        toHolderAngle: choice.setup.toHolderAngle,
        signedAngleRad: choice.setup.signedAngleRad,
        direction: choice.setup.direction,
        fromEncoderReading: radToReading(machine, choice.setup.fromHolderAngle + scale.valueRad),
        toEncoderReading: radToReading(machine, choice.setup.toHolderAngle + scale.valueRad),
        penDown: false,
    });
    cursor = preTurnEnd;

    if (choice.wait > EPS) {
        phases.push({
            kind: 'wait',
            start: cursor,
            end: choice.start,
            duration: choice.wait,
            blocking: choice.blocking,
            axis: choice.axisStart.slice(),
            holderAngle: choice.setup.toHolderAngle,
            encoderReading: radToReading(machine, choice.setup.toHolderAngle + scale.valueRad),
            penDown: false,
        });
        cursor = choice.start;
    } else {
        cursor = choice.start;
    }

    for (let i = 0; i < segments.length; i += 1) {
        const segment = segments[i];
        const duration = segment.length / stroke.pen.speed;
        const holder = i === 0
            ? choice.setup.toHolderAngle
            : event.machine.folds[i - 1].toHolderAngle;
        const axisFrom = [
            segment.from[0] + e * Math.cos(holder),
            segment.from[1] + e * Math.sin(holder),
        ];
        const axisTo = [
            segment.to[0] + e * Math.cos(holder),
            segment.to[1] + e * Math.sin(holder),
        ];
        phases.push({
            kind: 'draw',
            segmentIndex: i,
            start: cursor,
            end: cursor + duration,
            duration,
            tipFrom: segment.from.slice(),
            tipTo: segment.to.slice(),
            directionAngle: segment.angle,
            holderAngle: holder,
            axisFrom,
            axisTo,
            encoderReading: radToReading(machine, holder + scale.valueRad),
            penDown: true,
        });
        cursor += duration;

        if (i < segments.length - 1) {
            const fold = event.machine.folds[i];
            fold.start = cursor;
            fold.end = cursor + fold.duration;
            phases.push({
                kind: 'fold',
                foldIndex: i,
                vertexIndex: i + 1,
                start: fold.start,
                end: fold.end,
                duration: fold.duration,
                point: fold.point.slice(),
                fromHolderAngle: fold.fromHolderAngle,
                toHolderAngle: fold.toHolderAngle,
                signedAngleRad: fold.signedAngleRad,
                direction: fold.direction,
                fromAxis: fold.fromAxis.slice(),
                toAxis: fold.toAxis.slice(),
                penDown: true,
                nextSegmentIndex: i + 1,
            });
            cursor = fold.end;
        }
    }

    event.machine.phases = phases;
    event.machine.phaseEnd = cursor;
    return phases;
}

function createEvent(state, spec, cross, stroke, orientation, scale, choice) {
    const machine = spec.machine;
    const points = orientation.points;
    const nodes = effectiveNodes(points);
    const segments = buildSegments(nodes);
    const lastSegment = segments.at(-1);
    const finish = points.at(-1);
    const finalAxis = [
        finish[0] + machine.eccentricity * Math.cos(lastSegment.angle),
        finish[1] + machine.eccentricity * Math.sin(lastSegment.angle),
    ];
    const endHolder = choice.terminal.holder;
    const endEncoderAngle = endHolder + scale.valueRad;
    const endWinding = Math.round((endHolder - lastSegment.direction) / TAU);

    const event = {
        id: stroke.id,
        pen: stroke.pen.id,
        color: stroke.pen.color,
        group: stroke.pen.group,
        origin: points[0],
        finish,
        points,
        reversed: orientation.reversed,
        from: state.point ?? state.initialTip ?? spec.park ?? points[0],
        wait: choice.wait,
        travel: choice.axisTime,
        movement: choice.axisDistance,
        swap: choice.swap,
        ready: choice.ready,
        start: choice.start,
        end: choice.end,
        dryAt: choice.end + stroke.pen.dry,
        blocking: choice.blocking,
        order: stroke.order,
        preturn: choice.setup.duration,
        machine: {
            mode: 'eccentric',
            scale: scale.value,
            scaleId: scale.id,
            scaleLabel: scale.label,
            scaleIndex: scale.index,
            angleUnit: machine.angleUnit,
            eccentricity: machine.eccentricity,
            rotationSpeed: machine.rotationSpeed,
            axisSpeed: machine.axisSpeed,
            angleLimit: machine.angleLimit,
            clamp: machine.clamp,
            initialAxis: machine.initialAxis.slice(),
            axisFrom: state.axis.slice(),
            axisToFirst: choice.axisStart.slice(),
            axisToFinal: finalAxis,
            axisDistance: choice.axisDistance,
            axisTime: choice.axisTime,
            setup: choice.setup,
            preturnTime: choice.setup.duration,
            drawTime: choice.drawTime,
            foldTime: choice.terminal.foldTime,
            turnTime: choice.setup.duration + choice.terminal.foldTime,
            endHolderAngle: endHolder,
            endEncoderAngle,
            endEncoderReading: radToReading(machine, endEncoderAngle),
            endWinding,
            folds: choice.terminal.folds,
            collision: { straightSegments: 'clear', foldArcs: 'clear', edgeContact: 'forbidden' },
            phases: [],
        },
    };
    annotatePhases(event, { state, stroke, choice, spec, scale, segments });
    return event;
}

function remainingResult(state, pending, earliestEnd, reason, scale) {
    return {
        time: state.time,
        pen: state.pen,
        point: state.point,
        initialTip: state.initialTip,
        axis: state.axis.slice(),
        holderAngle: state.holderAngle,
        encoderAngle: state.encoderAngle,
        done: state.done,
        scale: scale ? { id: scale.id, label: scale.label, value: scale.value, index: scale.index } : undefined,
        scaleIndex: scale?.index,
        remaining: pending.map(stroke => ({
            id: stroke.id,
            earliestEnd: earliestEnd.has(stroke.id) ? earliestEnd.get(stroke.id) : null,
            reason: reason === 'budget' ? '超预算' : '无合规偏心转向',
        })),
        reason,
    };
}

export function planEccentricScale(spec, cross, scaleInput) {
    const machine = spec.machine;
    const scale = typeof scaleInput === 'object' && scaleInput ? scaleInput
        : machine.scales.find(item => item.value === scaleInput || item.id === scaleInput);
    requireThat(Boolean(scale), '未知安装刻度。');

    let state = initialMachineState(spec, scale);
    const pending = spec.strokes.slice();

    while (pending.length > 0) {
        const choices = [];
        const earliestEnd = new Map();
        for (const stroke of pending) {
            for (const orientation of orientations(stroke)) {
                const choice = evaluateOrientation(state, spec, cross, stroke, orientation, scale);
                if (!choice)
                    continue;
                choices.push({ stroke, orientation, choice });
                const previous = earliestEnd.get(stroke.id);
                if (previous === undefined || choice.end < previous)
                    earliestEnd.set(stroke.id, choice.end);
            }
        }

        if (choices.length === 0)
            return remainingResult(state, pending, earliestEnd, 'no-compliant-method', scale);

        choices.sort((a, b) => a.choice.end - b.choice.end
            || a.stroke.order - b.stroke.order
            || Number(a.orientation.reversed) - Number(b.orientation.reversed)
            || a.choice.methodKey.localeCompare(b.choice.methodKey));
        const selected = choices[0];

        if (selected.choice.end > spec.budget + TIME_EPS * 0) {
            return remainingResult(state, pending, earliestEnd, 'budget', scale);
        }

        const event = createEvent(state, spec, cross, selected.stroke, selected.orientation, scale, selected.choice);
        pending.splice(pending.findIndex(stroke => stroke.id === selected.stroke.id), 1);

        const lastSegment = buildSegments(effectiveNodes(event.points)).at(-1);
        const finalTip = event.finish;
        state = {
            time: event.end,
            pen: event.pen,
            point: event.finish,
            tip: event.finish,
            axis: [
                finalTip[0] + machine.eccentricity * Math.cos(lastSegment.angle),
                finalTip[1] + machine.eccentricity * Math.sin(lastSegment.angle),
            ],
            holderAngle: event.machine.endHolderAngle,
            encoderAngle: event.machine.endEncoderAngle,
            initialTip: state.initialTip,
            done: [...state.done, event],
        };
    }

    return {
        time: state.time,
        pen: state.pen,
        point: state.point,
        initialTip: state.initialTip,
        axis: state.axis.slice(),
        holderAngle: state.holderAngle,
        encoderAngle: state.encoderAngle,
        done: state.done,
        remaining: [],
        scale: { id: scale.id, label: scale.label, value: scale.value, index: scale.index },
        scaleIndex: scale.index,
        status: 'complete',
    };
}

export function planMachine(spec, cross) {
    const results = spec.machine.scales.map(scale => planEccentricScale(spec, cross, scale));
    const comparisons = results.map((result, index) => {
        const scale = spec.machine.scales[index];
        return {
            index,
            id: result.scale?.id ?? scale.id,
            label: result.scale?.label ?? scale.label,
            value: result.scale?.value ?? scale.value,
            unit: spec.machine.angleUnit,
            completed: result.done.length,
            totalTime: result.time,
            remaining: result.remaining.length,
            status: result.remaining.length ? 'partial' : 'complete',
            totals: totals(result),
        };
    });

    let bestIndex = 0;
    for (let i = 1; i < results.length; i += 1) {
        const best = results[bestIndex];
        const candidate = results[i];
        if (candidate.done.length > best.done.length
            || (candidate.done.length === best.done.length && candidate.time < best.time - TIME_EPS)) {
            bestIndex = i;
        }
    }

    const selected = results[bestIndex];
    selected.scaleComparisons = comparisons;
    selected.selection = {
        selectedIndex: bestIndex,
        criterion: '预算内落笔笔数最多；同数取总机时最少；仍同则取工单中靠前刻度。',
    };
    return selected;
}

// ---------------------------------------------------------------------------
// 设备稿时刻回放与复核
// ---------------------------------------------------------------------------

export function machineStateAt(plan, time, spec) {
    const scaleValue = plan.scale?.value ?? plan.done[0]?.machine?.scale;
    const machine = spec?.machine ?? plan.done[0]?.machine;
    const e = machine.eccentricity;
    const unit = spec?.machine?.angleUnit ?? machine.angleUnit ?? 'deg';
    const angleFactor = unit === 'rad' || unit === 'radian' ? 1 : Math.PI / 180;
    const scaleOffsetRad = plan.scale?.valueRad
        ?? spec?.machine?.scales?.find(item => item.value === scaleValue)?.valueRad
        ?? (Number(scaleValue) * angleFactor);
    const toRaw = rad => unit === 'rad' ? rad : rad * 180 / Math.PI;

    const interpolateState = phase => {
        const u = phase.duration > 0 ? clampNumber((time - phase.start) / phase.duration, 0, 1) : 1;
        let tip;
        let axis;
        let holderAngle;
        let penDown = phase.penDown === true;

        if (phase.kind === 'draw') {
            tip = [lerp(phase.tipFrom[0], phase.tipTo[0], u), lerp(phase.tipFrom[1], phase.tipTo[1], u)];
            holderAngle = phase.holderAngle;
            axis = [tip[0] + e * Math.cos(holderAngle), tip[1] + e * Math.sin(holderAngle)];
        } else if (phase.kind === 'fold') {
            tip = phase.point.slice();
            holderAngle = lerp(phase.fromHolderAngle, phase.toHolderAngle, u);
            axis = [tip[0] + e * Math.cos(holderAngle), tip[1] + e * Math.sin(holderAngle)];
        } else if (phase.kind === 'axis-move') {
            axis = [lerp(phase.fromAxis[0], phase.toAxis[0], u), lerp(phase.fromAxis[1], phase.toAxis[1], u)];
            holderAngle = phase.holderAngle;
            tip = [axis[0] - e * Math.cos(holderAngle), axis[1] - e * Math.sin(holderAngle)];
        } else if (phase.kind === 'pre-turn') {
            axis = phase.axis.slice();
            holderAngle = lerp(phase.fromHolderAngle, phase.toHolderAngle, u);
            tip = [axis[0] - e * Math.cos(holderAngle), axis[1] - e * Math.sin(holderAngle)];
        } else {
            axis = (phase.axis ?? phase.fromAxis ?? plan.done[0]?.machine?.axisFrom).slice();
            holderAngle = phase.holderAngle ?? phase.toHolderAngle;
            tip = [axis[0] - e * Math.cos(holderAngle), axis[1] - e * Math.sin(holderAngle)];
        }

        return {
            time,
            phaseKind: phase.kind,
            strokeId: phase.strokeId ?? null,
            penDown,
            tip,
            axis,
            holderAngle,
            encoderReading: toRaw(holderAngle + scaleOffsetRad),
            segmentIndex: phase.segmentIndex ?? null,
            foldIndex: phase.foldIndex ?? null,
            nextSegmentStarted: phase.kind === 'draw' && phase.segmentIndex !== undefined,
            atFold: phase.kind === 'fold',
        };
    };

    let matchedPhase = null;
    for (const event of plan.done) {
        for (const phase of event.machine.phases ?? []) {
            if (time >= phase.start - EPS && time <= phase.end + EPS)
                matchedPhase = { event, phase };
        }
        if (matchedPhase && time <= matchedPhase.phase.end + EPS) {
            const state = interpolateState(matchedPhase.phase);
            state.strokeId = matchedPhase.event.id;
            state.scale = plan.scale?.value ?? matchedPhase.event.machine.scale;
            return state;
        }
    }
    if (matchedPhase) {
        const state = interpolateState(matchedPhase.phase);
        state.strokeId = matchedPhase.event.id;
        state.scale = plan.scale?.value ?? matchedPhase.event.machine.scale;
        return state;
    }

    const last = plan.done.at(-1);
    if (last) {
        const finalPhase = last.machine.phases.at(-1);
        if (time > last.end) {
            return {
                time, phaseKind: 'finished', strokeId: last.id, penDown: false,
                tip: last.finish.slice(), axis: last.machine.axisToFinal.slice(),
                holderAngle: last.machine.endHolderAngle,
                encoderReading: last.machine.endEncoderReading,
                scale: last.machine.scale, segmentIndex: null, foldIndex: null,
                nextSegmentStarted: false, atFold: false,
            };
        }
        return interpolateState(finalPhase);
    }
    return null;
}

// 直接回放导出的设备 JSON（artifact.files[1] 的 body 解析结果），不依赖内存中的领域结果。
export function machineStateAtDevicePacket(packet, time) {
    const workOrder = packet?.machine?.workOrder;
    if (!workOrder)
        return null;
    const factor = workOrder.angleUnit === 'rad' ? 1 : Math.PI / 180;
    const spec = {
        machine: {
            ...workOrder,
            scales: (workOrder.scales ?? []).map(scale => ({ ...scale, valueRad: scale.value * factor })),
        },
    };
    const plan = {
        scale: packet.machine.selectedScale ?? null,
        scaleIndex: packet.machine.selectedScale?.index,
        done: packet.events ?? [],
    };
    return machineStateAt(plan, time, spec);
}

export function verifyMachinePlan(spec, plan) {
    const checks = [];
    const check = (condition, message) => {
        if (!condition)
            throw new Error(`偏心设备稿复核失败：${message}`);
        checks.push(message);
    };

    check(Boolean(spec.machine), '工单包含偏心机台配置');
    check(plan.scale?.value === spec.machine.scales[plan.scaleIndex]?.value, '整张纸使用同一个所选刻度');
    let previousEnd = 0;

    for (const event of plan.done) {
        check(event.machine.scale === plan.scale.value, `${event.id} 未更换刻度`);
        check(Math.abs(event.end - event.machine.phaseEnd) < 1e-6, `${event.id} 相位时间合计等于完工时刻`);
        let phaseCursor = previousEnd;
        for (const phase of event.machine.phases) {
            check(Math.abs(phase.start - phaseCursor) < 1e-6, `${event.id} 相位 ${phase.kind} 连续`);
            check(Math.abs(phase.end - phase.start - phase.duration) < 1e-6, `${event.id} 相位时长一致`);
            phaseCursor = phase.end;
        }
        check(Math.abs(phaseCursor - event.end) < 1e-6, `${event.id} 最后相位收于完工时刻`);

        const nodes = effectiveNodes(event.points);
        const segments = buildSegments(nodes);
        for (const segment of segments) {
            check(
                !straightConnectorHitsRect(segment.from, segment.angle, segment.length, spec.machine.eccentricity, spec.machine.clamp),
                `${event.id} 直段 ${segment.from.join(',')}→${segment.to.join(',')} 连接器扫掠碰压夹`,
            );
        }
        for (const fold of event.machine.folds) {
            check(
                !arcConnectorHitsRect(fold.point, spec.machine.eccentricity, fold.fromHolderAngle, fold.signedAngleRad, spec.machine.clamp),
                `${event.id} 折点 ${fold.point.join(',')} 转向弧扫掠碰压夹`,
            );
            check(anglePathLegal(spec.machine, spec.machine.scales[plan.scaleIndex], fold.fromHolderAngle, fold.toHolderAngle),
                `${event.id} 折点转角越过机械角限`);
        }
        const preTurn = event.machine.setup;
        check(anglePathLegal(spec.machine, spec.machine.scales[plan.scaleIndex], preTurn.fromHolderAngle, preTurn.toHolderAngle),
            `${event.id} 落笔前预转越过机械角限`);
        previousEnd = event.end;
    }

    for (let i = 1; i < plan.done.length; i += 1) {
        const current = plan.done[i];
        const previous = plan.done[i - 1];
        check(current.start >= previous.end - EPS || current.start >= previous.dryAt - EPS,
            `${current.id} 与上一笔时刻衔接异常`);
    }
    return { ok: true, checks };
}

export function formatMachineComparison(plan) {
    const lines = [`所选安装刻度：${plan.scale?.label ?? '—'}（读数偏移 ${plan.scale?.value}）`];
    for (const item of plan.scaleComparisons ?? [])
        lines.push(`${item.label}（偏移 ${item.value}${item.unit}）：落笔 ${item.completed} 笔，总机时 ${item.totalTime.toFixed(6)}s，余项 ${item.remaining}`);
    return lines.join('\n');
}
