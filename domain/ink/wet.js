import { segments, distance } from '../distance.js';
import { intersects } from '../intersection.js';

// 沿用既有湿碰规则：同一墨组（默认同笔具同组）的两条笔划几何相交时，
// 后画的一笔在交叉点处须等前一笔干到释放刻。方向反转不改变折线段集合。
export function inkCrossings(strokes) {
    const pins = strokes.map(s => segments(s.points).filter(([a, b]) => distance(a, b) > 1e-9));
    const cross = strokes.map(() => new Set());
    for (let i = 0; i < strokes.length; i++) {
        for (let j = 0; j < i; j++) {
            if (strokes[i].pen.group !== strokes[j].pen.group)
                continue;
            const hit = pins[i].some(first => pins[j].some(second => intersects(first, second)));
            if (hit) {
                cross[i].add(j);
                cross[j].add(i);
            }
        }
    }
    return cross;
}

// ready：到达落笔起点、完成空走/换笔/换囊后的时刻；
// dryAt：已执行笔划按其完成时刻 + 干燥时长记录。
export function wetRelease(cross, strokeIndex, dryAtByIndex, ready) {
    let releaseAt = ready;
    const blockers = [];
    for (const prior of cross[strokeIndex]) {
        const dryAt = dryAtByIndex[prior];
        if (dryAt != null && dryAt > ready + 1e-9) {
            blockers.push(prior);
            if (dryAt > releaseAt)
                releaseAt = dryAt;
        }
    }
    return { releaseAt, wait: Math.max(0, releaseAt - ready), blockers };
}
