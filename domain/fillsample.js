// 验收素材：边长 4，L 形 (0,0)(1,0)(0,1) 与独格 (3,0)，起点 (0,0) 格心，
// 走速与空行均 4，固定落笔 2 秒，换笔零，预算 6.5 秒，回看 2.5 秒。
export const fillSample = () => ({ version: 1, mode: 'fill', cellSide: 4, marks: [[0, 0], [1, 0], [0, 1], [3, 0]], start: [0, 0], paintSpeed: 4, liftSpeed: 4, penDown: 2, swap: 0, budget: 6.5, reviewAt: 2.5 });
