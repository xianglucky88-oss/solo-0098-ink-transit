// 验收素材：起点与唯一补墨座均在 (0,0)，库存 1 囊、换囊 1 秒；
// 笔容量 4、初余 2、单位长度耗墨 1；各速度 1、无换笔耗时。
// 必画单向 A: (1,0)→(2,0)，B: (0,1)→(0,4)。
export function acceptanceOrder(budget = 8.5) {
    return {
        version: 1,
        origin: [0, 0],
        budget,
        travelSpeed: 1,
        swapTime: 0,
        pens: [
            { id: 'P', color: '#45556e', group: '同墨', capacity: 4, initial: 2, rate: 1, speed: 1, dry: 0 },
        ],
        stations: [
            { id: '补墨座', at: [0, 0], replaceTime: 1, stock: { P: 1 } },
        ],
        strokes: [
            { id: 'A', pen: 'P', points: [[1, 0], [2, 0]], required: true, reversible: false },
            { id: 'B', pen: 'P', points: [[0, 1], [0, 4]], required: true, reversible: false },
        ],
    };
}

// 题面“先画 A 再补”的核对决策（非最优，用于验证 9 秒路线与废墨 1）。
export const drawAThenRefillDecisions = [
    { stroke: 'A', direction: 'forward', refill: null },
    { stroke: 'B', direction: 'forward', refill: '补墨座' },
];
