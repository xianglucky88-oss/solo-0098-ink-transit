// 窄幅走笔机：跨安全幅面的原笔交接调度。
//
// 坐标约定：
// - 工单中的 x 是拼稿/纸幅坐标；
// - 设备坐标 = 纸幅坐标 + sheet.offset；
// - 换入某幅后，机头先位于该幅 dock（纸幅坐标），再以抬笔空走到接画点；
// - 原笔方向以 strokes[].x / points 的列出顺序为准，reverse 仅用于可逆笔。

const EPS = 1e-9;
const TIME_EPS = 1e-7;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const sameTime = (a, b) => Math.abs(a - b) <= TIME_EPS;
const round6 = value => Number(value.toFixed(6));

function xOf(point) {
    return typeof point === 'number' ? point : point?.[0];
}

function yOf(point) {
    return typeof point === 'number' ? 0 : point?.[1] ?? 0;
}

function requireFinite(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`${label} 必须是有限数值`);
    }
    return value;
}

export function createAcceptanceJob(paperChangeSeconds = 2, budget = Number.POSITIVE_INFINITY) {
    return {
        version: 1,
        machine: {
            initialSheetId: 'A',
            initialX: 6,
            drawSpeed: 1,
            travelSpeed: 1,
            paperChangeSeconds,
        },
        sheets: [
            { id: 'A', name: '甲', safeMin: 0, safeMax: 6, offset: 100, dock: 0, handoffPoints: [4, 6] },
            { id: 'B', name: '乙', safeMin: 4, safeMax: 10, offset: -4, dock: 10, handoffPoints: [4, 6] },
        ],
        strokes: [
            { id: '验收水平笔', x: [0, 8, 5, 10], reversible: true, penId: '同一原笔' },
        ],
        budget,
    };
}

export function normalizeJob(raw) {
    if (!raw || raw.version !== 1) {
        throw new Error('窄幅走笔工单的 version 必须为 1');
    }
    const machine = raw.machine ?? {};
    const paperChangeSeconds = requireFinite(
        machine.paperChangeSeconds ?? raw.paperChangeSeconds ?? 0,
        '换纸耗时',
    );
    const drawSpeed = requireFinite(machine.drawSpeed ?? raw.drawSpeed ?? 1, '行笔速度');
    const travelSpeed = requireFinite(machine.travelSpeed ?? raw.travelSpeed ?? drawSpeed, '空走速度');
    if (paperChangeSeconds < 0 || drawSpeed <= 0 || travelSpeed <= 0) {
        throw new Error('换纸耗时不得为负，行笔/空走速度必须为正');
    }

    const sheets = (raw.sheets ?? []).map((sheet, index) => {
        if (!sheet?.id || typeof sheet.id !== 'string') throw new Error(`第 ${index + 1} 幅缺少 id`);
        const safeMin = requireFinite(sheet.safeMin, `${sheet.id} 安全区下界`);
        const safeMax = requireFinite(sheet.safeMax, `${sheet.id} 安全区上界`);
        if (safeMax < safeMin) throw new Error(`幅 ${sheet.id} 安全区为空`);
        return {
            id: sheet.id,
            name: sheet.name ?? sheet.id,
            safeMin,
            safeMax,
            offset: requireFinite(sheet.offset ?? 0, `${sheet.id} 设备坐标偏移`),
            dock: requireFinite(sheet.dock, `${sheet.id} 换入停靠点`),
            handoffPoints: (sheet.handoffPoints ?? []).map(value => requireFinite(value, `${sheet.id} 交接点`)),
            order: index,
        };
    });
    if (sheets.length === 0) throw new Error('工单至少需要一幅纸');
    const sheetById = new Map(sheets.map(sheet => [sheet.id, sheet]));
    if (!sheetById.has(machine.initialSheetId ?? raw.initialSheetId)) {
        throw new Error('初始机位所在纸幅不存在');
    }
    const initialX = requireFinite(machine.initialX ?? raw.initialX ?? sheets[0].dock, '初始机头坐标');
    const budget = raw.budget === undefined ? Number.POSITIVE_INFINITY : raw.budget;
    if (typeof budget !== 'number' || Number.isNaN(budget) || budget < 0) {
        throw new Error('预算必须是非负数值（无限预算可用 Infinity）');
    }

    const strokes = (raw.strokes ?? []).map((stroke, index) => {
        const coordinates = stroke.x ?? stroke.points;
        if (!Array.isArray(coordinates) || coordinates.length < 2) {
            throw new Error(`笔划 ${stroke?.id ?? index} 至少需要两个坐标点`);
        }
        const points = coordinates.map((point, pointIndex) => {
            const x = requireFinite(xOf(point), `笔划 ${stroke?.id ?? index} 第 ${pointIndex + 1} 个 x`);
            const y = yOf(point);
            return typeof point === 'number' ? x : [x, y];
        });
        return {
            id: String(stroke.id ?? `stroke-${index + 1}`),
            order: index,
            points,
            reversible: stroke.reversible === true,
            penId: stroke.penId ?? stroke.pen ?? null,
        };
    });
    if (strokes.length === 0) throw new Error('工单至少需要一支原笔');

    const allowedHandoffs = [...new Set(sheets.flatMap(sheet => sheet.handoffPoints))]
        .sort((a, b) => a - b);
    return {
        raw,
        machine: {
            initialSheetId: machine.initialSheetId ?? raw.initialSheetId,
            initialX,
            drawSpeed,
            travelSpeed,
            paperChangeSeconds,
        },
        sheets,
        sheetById,
        allowedHandoffs,
        strokes,
        budget,
    };
}

export function deviceX(sheet, paperX) {
    return round6(paperX + sheet.offset);
}

// 把一支原笔按选定笔向展开为执行段；sourceIndex 始终指回工单原段次。
export function buildOrientedStroke(stroke, orientation, allowedHandoffs) {
    if (orientation === 'reverse' && !stroke.reversible) {
        throw new Error(`笔划 ${stroke.id} 不可反走`);
    }
    const sourceCount = stroke.points.length - 1;
    const sourceOrder = orientation === 'reverse'
        ? Array.from({ length: sourceCount }, (_, i) => sourceCount - 1 - i)
        : Array.from({ length: sourceCount }, (_, i) => i);

    const pieces = [];
    let cursor = 0;
    for (const sourceIndex of sourceOrder) {
        const originalFrom = stroke.points[sourceIndex];
        const originalTo = stroke.points[sourceIndex + 1];
        const fromPoint = orientation === 'reverse' ? originalTo : originalFrom;
        const toPoint = orientation === 'reverse' ? originalFrom : originalTo;
        const fromX = xOf(fromPoint);
        const toX = xOf(toPoint);
        const fromY = yOf(fromPoint);
        const toY = yOf(toPoint);
        const length = Math.hypot(toX - fromX, toY - fromY);
        if (length <= EPS) throw new Error(`笔划 ${stroke.id} 第 ${sourceIndex + 1} 段长度为零`);
        pieces.push({
            sourceIndex,
            sourceOrdinal: sourceIndex + 1,
            direction: orientation,
            fromPoint: [fromX, fromY],
            toPoint: [toX, toY],
            fromX,
            toX,
            fromY,
            toY,
            length,
            startAt: cursor,
            endAt: cursor + length,
        });
        cursor += length;
    }

    const events = [];
    for (const piece of pieces) {
        for (const h of allowedHandoffs) {
            let fraction = null;
            if (Math.abs(piece.toX - piece.fromX) > EPS) {
                fraction = (h - piece.fromX) / (piece.toX - piece.fromX);
            } else if (Math.abs(piece.fromX - h) <= EPS) {
                fraction = 0;
            }
            if (fraction === null || fraction < -EPS || fraction > 1 + EPS) continue;
            fraction = clamp(fraction, 0, 1);
            events.push({
                at: round6(piece.startAt + fraction * piece.length),
                x: h,
                sourceIndex: piece.sourceIndex,
                sourceOrdinal: piece.sourceOrdinal,
                direction: piece.direction,
            });
        }
    }
    events.sort((a, b) => a.at - b.at || a.x - b.x || a.sourceIndex - b.sourceIndex);

    // 同一实际笔程位置可能由相邻段端点重复产生，合并为一个交接 occurrence。
    const deduped = [];
    for (const event of events) {
        const previous = deduped.at(-1);
        if (previous && sameTime(previous.at, event.at) && Math.abs(previous.x - event.x) <= EPS) {
            previous.sourceIndices ??= [previous.sourceIndex];
            if (!previous.sourceIndices.includes(event.sourceIndex)) previous.sourceIndices.push(event.sourceIndex);
            continue;
        }
        deduped.push({ ...event, sourceIndices: [event.sourceIndex] });
    }

    const sameXCounts = new Map();
    for (const event of deduped) {
        const passage = (sameXCounts.get(event.x) ?? 0) + 1;
        sameXCounts.set(event.x, passage);
        event.passageAtX = passage;
        event.occurrenceId = `${stroke.id}:${orientation}:x${event.x}:pass${passage}:at${event.at}`;
    }

    return { stroke, orientation, pieces, events: deduped, totalLength: cursor };
}

export function pointAtPath(oriented, at) {
    const piece = oriented.pieces.find(piece => at <= piece.endAt + EPS) ?? oriented.pieces.at(-1);
    const fraction = clamp((at - piece.startAt) / piece.length, 0, 1);
    return {
        x: piece.fromX + (piece.toX - piece.fromX) * fraction,
        y: piece.fromY + (piece.toY - piece.fromY) * fraction,
    };
}

export function xAtPath(oriented, at) {
    return pointAtPath(oriented, at).x;
}

function intervalFitsSheet(sheet, oriented, startAt, endAt) {
    let minX = Infinity;
    let maxX = -Infinity;
    for (const piece of oriented.pieces) {
        const overlapStart = Math.max(startAt, piece.startAt);
        const overlapEnd = Math.min(endAt, piece.endAt);
        if (overlapEnd < overlapStart - EPS) continue;
        minX = Math.min(minX, xAtPath(oriented, overlapStart), xAtPath(oriented, overlapEnd));
        maxX = Math.max(maxX, xAtPath(oriented, overlapStart), xAtPath(oriented, overlapEnd));
    }
    return minX >= sheet.safeMin - EPS && maxX <= sheet.safeMax + EPS;
}

// 枚举所有“连续原笔子程 → 当前安全幅”的合法切分。
// 切分点必须是工单准许交接点；相邻片段必须换幅。
export function enumeratePlanShapes(model, stroke) {
    const orientations = ['forward'];
    if (stroke.reversible) orientations.push('reverse');
    const shapes = [];

    for (const orientation of orientations) {
        const oriented = buildOrientedStroke(stroke, orientation, model.allowedHandoffs);

        const dfs = (startAt, sheetId, fragments, boundaries) => {
            const sheet = model.sheetById.get(sheetId);
            const endpoints = [
                { at: oriented.totalLength, event: null },
                ...oriented.events
                    .filter(event => event.at > startAt + EPS && event.at < oriented.totalLength - EPS)
                    .map(event => ({ at: event.at, event })),
            ].sort((a, b) => a.at - b.at);

            for (const endpoint of endpoints) {
                if (!intervalFitsSheet(sheet, oriented, startAt, endpoint.at)) continue;
                const fragment = {
                    sheetId,
                    startAt: round6(startAt),
                    endAt: round6(endpoint.at),
                    startX: round6(xAtPath(oriented, startAt)),
                    endX: round6(xAtPath(oriented, endpoint.at)),
                };
                const nextFragments = [...fragments, fragment];

                if (!endpoint.event) {
                    shapes.push({
                        strokeId: stroke.id,
                        orientation,
                        oriented,
                        fragments: nextFragments,
                        boundaries: [...boundaries],
                    });
                    continue;
                }

                const event = endpoint.event;
                for (const nextSheet of model.sheets) {
                    if (nextSheet.id === sheetId) continue;
                    dfs(endpoint.at, nextSheet.id, nextFragments, [...boundaries, event]);
                }
            }
        };

        for (const firstSheet of model.sheets) {
            dfs(0, firstSheet.id, [], []);
        }
    }

    // 确定性去重（理论上不同首幅/切分不会产生同一形状，这里防止数值重复）。
    const seen = new Set();
    return shapes.filter(shape => {
        const key = [
            shape.orientation,
            ...shape.fragments.map(f => `${f.sheetId}@${f.startAt}..${f.endAt}`),
        ].join('|');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

export function materializePlan(model, shape, state = { time: 0, sheetId: model.machine.initialSheetId, x: model.machine.initialX }) {
    const config = model.machine;
    const actions = [];
    const transitions = [];
    let time = state.time ?? 0;
    let changeCount = 0;
    let paperChangeTime = 0;
    let emptyDistance = 0;
    let emptyTime = 0;
    let drawTime = 0;

    function pushAction(action) {
        const start = time;
        const duration = action.duration ?? 0;
        const timed = { ...action, start: round6(start), end: round6(start + duration) };
        actions.push(timed);
        time += duration;
        return timed;
    }

    function addTravel({ sheetId, fromPaperX, toPaperX, phase, reference }) {
        const sheet = model.sheetById.get(sheetId);
        const distance = Math.abs(toPaperX - fromPaperX);
        if (distance <= EPS) return null;
        const duration = distance / config.travelSpeed;
        emptyDistance += distance;
        emptyTime += duration;
        return pushAction({
            type: 'lift-travel',
            phase,
            sheetId,
            strokeId: shape.strokeId,
            reference,
            fromPaperX: round6(fromPaperX),
            toPaperX: round6(toPaperX),
            fromDeviceX: deviceX(sheet, fromPaperX),
            toDeviceX: deviceX(sheet, toPaperX),
            distance: round6(distance),
            speed: config.travelSpeed,
            duration: round6(duration),
        });
    }

    const first = shape.fragments[0];
    const firstSheet = model.sheetById.get(first.sheetId);

    if (first.sheetId === state.sheetId) {
        addTravel({
            sheetId: first.sheetId,
            fromPaperX: state.x,
            toPaperX: first.startX,
            phase: 'before-stroke',
            reference: 'initial-position',
        });
    } else {
        const change = pushAction({
            type: 'paper-change',
            phase: 'before-stroke',
            strokeId: shape.strokeId,
            fromSheetId: state.sheetId,
            toSheetId: first.sheetId,
            duration: config.paperChangeSeconds,
        });
        changeCount += 1;
        paperChangeTime += config.paperChangeSeconds;
        transitions.push({
            kind: 'setup',
            start: change.start,
            end: change.end,
            fromSheetId: state.sheetId,
            toSheetId: first.sheetId,
            paperChangeActionId: actions.length - 1,
        });
        addTravel({
            sheetId: first.sheetId,
            fromPaperX: firstSheet.dock,
            toPaperX: first.startX,
            phase: 'dock-to-start',
            reference: 'swap-in-dock',
        });
    }

    for (let fragmentIndex = 0; fragmentIndex < shape.fragments.length; fragmentIndex += 1) {
        const fragment = shape.fragments[fragmentIndex];
        const sheet = model.sheetById.get(fragment.sheetId);

        for (const piece of shape.oriented.pieces) {
            const overlapStart = Math.max(fragment.startAt, piece.startAt);
            const overlapEnd = Math.min(fragment.endAt, piece.endAt);
            if (overlapEnd < overlapStart - EPS) continue;
            const from = pointAtPath(shape.oriented, overlapStart);
            const to = pointAtPath(shape.oriented, overlapEnd);
            const distance = overlapEnd - overlapStart;
            const duration = distance / config.drawSpeed;
            drawTime += duration;
            pushAction({
                type: 'draw',
                phase: 'pen-down',
                sheetId: sheet.id,
                strokeId: shape.strokeId,
                orientation: shape.orientation,
                sourceIndex: piece.sourceIndex,
                sourceOrdinal: piece.sourceOrdinal,
                sourceDirection: piece.direction,
                segmentOrder: piece.sourceIndex,
                partStartAt: round6(overlapStart),
                partEndAt: round6(overlapEnd),
                fromPaperX: round6(from.x),
                toPaperX: round6(to.x),
                fromPaperY: round6(from.y),
                toPaperY: round6(to.y),
                fromDeviceX: deviceX(sheet, from.x),
                toDeviceX: deviceX(sheet, to.x),
                distance: round6(distance),
                speed: config.drawSpeed,
                duration: round6(duration),
                passageAtX: shape.oriented.events
                    .filter(event => event.sourceIndices.includes(piece.sourceIndex)
                        && event.at >= overlapStart - EPS && event.at <= overlapEnd + EPS)
                    .map(event => event.passageAtX),
            });
        }

        if (fragmentIndex < shape.fragments.length - 1) {
            const event = shape.boundaries[fragmentIndex];
            const nextFragment = shape.fragments[fragmentIndex + 1];
            const nextSheet = model.sheetById.get(nextFragment.sheetId);
            const handoffX = fragment.endX;

            const change = pushAction({
                type: 'paper-change',
                phase: 'mid-stroke-handoff',
                strokeId: shape.strokeId,
                atPath: event.at,
                x: handoffX,
                passageAtX: event.passageAtX,
                occurrenceId: event.occurrenceId,
                fromSheetId: sheet.id,
                toSheetId: nextSheet.id,
                duration: config.paperChangeSeconds,
                oldHandoffDeviceX: deviceX(sheet, handoffX),
                newHandoffDeviceX: deviceX(nextSheet, handoffX),
            });
            changeCount += 1;
            paperChangeTime += config.paperChangeSeconds;
            const dockTravel = addTravel({
                sheetId: nextSheet.id,
                fromPaperX: nextSheet.dock,
                toPaperX: handoffX,
                phase: 'dock-to-handoff',
                reference: event.occurrenceId,
            });
            transitions.push({
                kind: 'handoff',
                atPath: event.at,
                x: handoffX,
                passageAtX: event.passageAtX,
                occurrenceId: event.occurrenceId,
                fromSheetId: sheet.id,
                toSheetId: nextSheet.id,
                changeStart: change.start,
                changeEnd: change.end,
                changeActionIndex: actions.length - (dockTravel ? 2 : 1),
                dockTravelActionIndex: dockTravel ? actions.length - 1 : null,
            });
        }
    }

    const lastFragment = shape.fragments.at(-1);
    const result = {
        ...shape,
        oriented: null, // 不可序列化的大对象不进入结果；动作中保留段次追溯。
        end: round6(time),
        duration: round6(time - (state.time ?? 0)),
        startState: { time: state.time ?? 0, sheetId: state.sheetId, x: state.x },
        endState: { time: round6(time), sheetId: lastFragment.sheetId, x: lastFragment.endX },
        changeCount,
        paperChangeTime: round6(paperChangeTime),
        emptyDistance: round6(emptyDistance),
        emptyTime: round6(emptyTime),
        drawTime: round6(drawTime),
        actions,
        transitions,
        handoffs: transitions.filter(item => item.kind === 'handoff').map(item => ({
            at: item.atPath,
            x: item.x,
            passageAtX: item.passageAtX,
            occurrenceId: item.occurrenceId,
            fromSheetId: item.fromSheetId,
            toSheetId: item.toSheetId,
        })),
    };
    result.planKey = buildPlanKey(result);
    return result;
}

export function buildPlanKey(plan) {
    return [
        plan.strokeId,
        plan.orientation,
        plan.changeCount,
        plan.end,
        ...plan.handoffs.map(h => `${h.at}@${h.x}/${h.fromSheetId}>${h.toSheetId}`),
        plan.fragments.map(f => `${f.sheetId}:${f.startAt}-${f.endAt}`).join(','),
    ].join('::');
}

function compareHandoffPath(a, b) {
    const length = Math.min(a.handoffs.length, b.handoffs.length);
    for (let i = 0; i < length; i += 1) {
        const delta = a.handoffs[i].at - b.handoffs[i].at;
        if (Math.abs(delta) > TIME_EPS) return delta;
    }
    if (a.handoffs.length !== b.handoffs.length) return a.handoffs.length - b.handoffs.length;
    return 0;
}

// 工单规定的破同分顺序：最早完工 -> 少换纸 -> 原笔向 -> 首个不同交接的较早笔程 -> 先列起幅。
export function comparePlans(a, b, model) {
    const endDelta = a.end - b.end;
    if (Math.abs(endDelta) > TIME_EPS) return endDelta;
    if (a.changeCount !== b.changeCount) return a.changeCount - b.changeCount;

    const orientationRank = plan => plan.orientation === 'forward' ? 0 : 1;
    const orientationDelta = orientationRank(a) - orientationRank(b);
    if (orientationDelta !== 0) return orientationDelta;

    const handoffDelta = compareHandoffPath(a, b);
    if (Math.abs(handoffDelta) > TIME_EPS) return handoffDelta;

    const startIndexA = model.sheetById.get(a.fragments[0].sheetId).order;
    const startIndexB = model.sheetById.get(b.fragments[0].sheetId).order;
    if (startIndexA !== startIndexB) return startIndexA - startIndexB;

    return a.planKey < b.planKey ? -1 : a.planKey > b.planKey ? 1 : 0;
}

export function planStroke(model, stroke, state) {
    const shapes = enumeratePlanShapes(model, stroke);
    const plans = shapes.map(shape => materializePlan(model, shape, state))
        .sort((a, b) => comparePlans(a, b, model) || a.planKey.localeCompare(b.planKey));
    return { stroke, plans, best: plans[0] ?? null };
}

function buildDeviceDrafts(model, scheduled) {
    const drafts = {};
    for (const sheet of model.sheets) {
        const actions = scheduled.flatMap(entry => entry.plan.actions.filter(action => action.sheetId === sheet.id));
        const drawActions = actions.filter(action => action.type === 'draw');
        drafts[sheet.id] = {
            sheetId: sheet.id,
            sheetName: sheet.name,
            coordinateSystem: { deviceX: `paperX + ${sheet.offset}`, offset: sheet.offset },
            safeRange: [sheet.safeMin, sheet.safeMax],
            dock: sheet.dock,
            actions,
            devicePath: [
                ...(drawActions[0] ? [drawActions[0].fromDeviceX] : []),
                ...drawActions.map(action => action.toDeviceX),
            ],
        };
    }
    return drafts;
}

function buildCollage(scheduled) {
    return scheduled.map(entry => {
        const { stroke, plan } = entry;
        const drawActions = plan.actions.filter(action => action.type === 'draw');
        return {
            strokeId: stroke.id,
            originalPoints: stroke.points.map(point => xOf(point)),
            selectedOrientation: plan.orientation,
            directionPreserved: plan.orientation === 'forward' ? '原笔向' : '原笔反向',
            segments: drawActions.map(action => ({
                sourceSegment: action.sourceOrdinal,
                sourceIndex: action.sourceIndex,
                sourceDirection: action.sourceDirection,
                orientation: action.orientation,
                sheetId: action.sheetId,
                paperFromX: action.fromPaperX,
                paperToX: action.toPaperX,
                deviceFromX: action.fromDeviceX,
                deviceToX: action.toDeviceX,
                timeStart: action.start,
                timeEnd: action.end,
                passageAtX: action.passageAtX,
            })),
            collagePath: [
                ...(drawActions[0] ? [drawActions[0].fromPaperX] : []),
                ...drawActions.map(action => action.toPaperX),
            ],
            handoffs: plan.handoffs,
        };
    });
}

export function scheduleNarrowJob(rawJob) {
    const model = normalizeJob(rawJob);
    let state = {
        time: 0,
        sheetId: model.machine.initialSheetId,
        x: model.machine.initialX,
    };
    const pending = model.strokes.map(stroke => ({ ...stroke }));
    const scheduled = [];
    const excluded = [];

    while (pending.length > 0) {
        const evaluated = pending.map(stroke => ({
            stroke,
            evaluation: planStroke(model, stroke, state),
        }));
        evaluated.sort((a, b) => {
            const compare = comparePlans(a.evaluation.best, b.evaluation.best, model);
            return compare !== 0 ? compare : a.stroke.order - b.stroke.order;
        });

        const choice = evaluated[0];
        const best = choice.evaluation.best;
        if (!best || best.end > model.budget + TIME_EPS) {
            for (const item of evaluated) {
                excluded.push({
                    strokeId: item.stroke.id,
                    order: item.stroke.order,
                    reason: 'budget',
                    earliestEnd: item.evaluation.best?.end ?? null,
                    selectedOrientation: item.evaluation.best?.orientation ?? null,
                    selectedChangeCount: item.evaluation.best?.changeCount ?? null,
                });
            }
            break;
        }

        scheduled.push({ stroke: choice.stroke, plan: best });
        state = {
            time: best.endState.time,
            sheetId: best.endState.sheetId,
            x: best.endState.x,
        };
        const index = pending.findIndex(stroke => stroke.id === choice.stroke.id);
        pending.splice(index, 1);
    }

    const completed = excluded.length === 0 && scheduled.length === model.strokes.length;
    return {
        version: 1,
        status: completed ? 'complete' : scheduled.length > 0 ? 'partial' : 'budget-exceeded',
        budget: model.budget,
        state,
        scheduled,
        excluded,
        timeSheet: scheduled.flatMap(entry => entry.plan.actions),
        deviceDrafts: buildDeviceDrafts(model, scheduled),
        collage: buildCollage(scheduled),
        totals: {
            elapsed: state.time,
            drawingTime: round6(scheduled.reduce((sum, entry) => sum + entry.plan.drawTime, 0)),
            emptyTime: round6(scheduled.reduce((sum, entry) => sum + entry.plan.emptyTime, 0)),
            paperChangeTime: round6(scheduled.reduce((sum, entry) => sum + entry.plan.paperChangeTime, 0)),
            paperChanges: scheduled.reduce((sum, entry) => sum + entry.plan.changeCount, 0),
            actions: scheduled.reduce((sum, entry) => sum + entry.plan.actions.length, 0),
        },
        model: {
            sheets: model.sheets.map(({ handoffPoints, ...sheet }) => ({ ...sheet, handoffPoints })),
            allowedHandoffs: model.allowedHandoffs,
            machine: model.machine,
        },
    };
}

export function formatTimeline(result) {
    const lines = [];
    for (const action of result.timeSheet) {
        const coords = action.type === 'draw'
            ? `${action.sheetId} 设备x ${action.fromDeviceX}→${action.toDeviceX}（纸x ${action.fromPaperX}→${action.toPaperX}，原段${action.sourceOrdinal} ${action.sourceDirection === 'forward' ? '顺' : '逆'}）`
            : action.type === 'lift-travel'
                ? `${action.sheetId} 空走设备x ${action.fromDeviceX}→${action.toDeviceX}（${action.distance}）`
                : `换纸 ${action.fromSheetId}→${action.toSheetId}（${action.duration}s${action.phase === 'mid-stroke-handoff' ? `，交接纸x=${action.x}，旧设备=${action.oldHandoffDeviceX}，新设备=${action.newHandoffDeviceX}` : ''}）`;
        lines.push(`[${action.start}–${action.end}] ${action.type} ${coords}`);
    }
    return lines.join('\n');
}
