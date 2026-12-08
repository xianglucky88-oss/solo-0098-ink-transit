const EPS = 1e-7;

export function verifyPlan(r) {
    const events = r.plan.done;
    const indexById = new Map(events.map((event, index) => [event.id, index]));

    for (const event of events) {
        if (!Number.isFinite(event.start) || !Number.isFinite(event.end) || event.end < event.start - EPS)
            throw new Error(`笔划 ${event.id} 的起止时刻不合法。`);
        if (event.start < event.ready - EPS || event.wait < -EPS)
            throw new Error(`笔划 ${event.id} 的等待时刻不合法。`);
        const pieceTime = event.pieces.reduce((sum, piece) => sum + piece.duration, 0);
        if (Math.abs(pieceTime - event.paintTime) > EPS)
            throw new Error(`笔划 ${event.id} 的分段行笔时间合计不一致。`);
        for (const restriction of event.restrictions ?? []) {
            if (restriction.slack < -EPS)
                throw new Error(`笔划 ${event.id} 在 ${restriction.position.join(',')} 仍蹭到未干墨（余量 ${restriction.slack}）。`);
            if (restriction.candidateArrivalAt < restriction.releaseAt - EPS)
                throw new Error(`笔划 ${event.id} 到达交点 ${restriction.position.join(',')} 时先笔墨龄不足。`);
        }
    }

    for (const contact of r.contacts?.list ?? []) {
        const aIndex = indexById.get(contact.aId);
        const bIndex = indexById.get(contact.bId);
        if (aIndex === undefined || bIndex === undefined)
            continue;
        const laterId = aIndex > bIndex ? contact.aId : contact.bId;
        const later = events[indexById.get(laterId)];
        const checked = (later.restrictions ?? []).filter(item => item.contactId === contact.id);
        if (checked.length !== contact.checks.length)
            throw new Error(`接触 ${contact.id} 的 ${contact.checks.length} 个交点/重叠端点未全部校样。`);
        for (const check of contact.checks) {
            const found = checked.some(item =>
                Math.hypot(item.position[0] - check.point[0], item.position[1] - check.point[1]) <= 1e-6);
            if (!found)
                throw new Error(`接触 ${contact.id} 缺少位置 ${check.point.join(',')} 的合规判定。`);
        }
    }

    if (r.plan.remaining?.length) {
        for (const remaining of r.plan.remaining) {
            if (!Number.isFinite(remaining.earliestEnd))
                throw new Error(`未排笔划 ${remaining.id} 缺少最早完工时刻。`);
        }
    }

    return { ok: true, checkedEvents: events.length, checkedContacts: r.contacts?.list?.length ?? 0 };
}
