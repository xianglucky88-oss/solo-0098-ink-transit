# 墨囊排程子系统（domain/ink）

为至多 12 笔的走笔工单编排有限墨囊与补墨座，产出可回看的**合格机时单**。
实现为零依赖 ES Modules，入口：

- 领域 API：`domain/ink/index.js` → `solveInkOrder(raw)`
- 命令行：`node tools/ink.js [工单.json] [--budget N] [--json] [--out record.json] [--svg draft.svg] [--check]`
- 验收预言：`node tools/check.js ink`（或 `npm run ink:check`）
- 测试：`npm test`（`test/ink.test.js`，15 组）
- 浏览器回看：`npm run build && npm start` 后打开 `http://127.0.0.1:4173/ink.html`

## 输入契约（version: 1）

```jsonc
{
  "version": 1,
  "origin": [0, 0],            // 验收起点 / 开机位置，默认 [0,0]
  "budget": 8.5,                // 时间预算（秒），必填，0–1e9
  "travelSpeed": 1,            // 空走速度，默认 1
  "swapTime": 0,               // 换笔耗时（秒），默认 0；相同笔具不重复计
  "pens": [{
    "id": "P",                 // 唯一笔具名
    "capacity": 4,             // 笔容量（补囊后上限）
    "initial": 2,             // 初余墨，0 ≤ initial ≤ capacity
    "rate": 1,                 // 单位长度耗墨
    "speed": 1,                // 落笔速度，默认 1
    "dry": 0,                  // 等干时长，默认 0
    "group": "同墨",           // 湿碰墨组，默认用笔具 id
    "color": "#45556e"         // 成稿配色（可选）
  }],
  "stations": [{
    "id": "补墨座",
    "at": [0, 0],
    "replaceTime": 1,          // 换囊动作耗时（秒）
    "stock": { "P": 1 }        // 分笔具库存（囊），未知笔具/负整数/非整数均拒绝
  }],
  "strokes": [{
    "id": "A",
    "pen": "P",
    "points": [[1, 0], [2, 0]],
    "required": true,          // 默认 true（必画）；false 为选画
    "reversible": false        // 默认 false（单向）；true 时两向均为候选
  }]
}
```

约束：笔划 1–12 笔；坐标有限；折线长度为正；笔具/补墨座/笔划标识各自唯一。

## 执行规则（与题面逐条对应）

1. 每笔耗墨 = 折线长度 × 笔具 `rate`；落笔前该笔余墨必须 ≥ 整笔耗墨，否则该候选不成立（不允许中途补囊）。
2. 余墨按笔具身份随笔留存；空走、换笔、等干不耗墨。
3. 下一笔前，可选择在**一座**为**即将使用的笔具**换一次囊：
   - 从该座该笔库存扣 1 囊；换囊动作耗时 `station.replaceTime`；
   - 笔具余墨补到 `capacity`；换前余墨记为**废墨**，不回流库存；
   - 允许提前换（即使余墨尚够画下一笔），这正是验收正解的选择。
4. 空程按当前末点 →（可选：补墨座）→ 下一笔选定方向起点的折线距离 / `travelSpeed` 计；
   换笔在前后笔具不同时计 `swapTime`；湿碰沿用 `domain/intersection.js` 与同墨组交叉规则，
   交叉且前笔 `完成时刻 + dry > 到达落笔时刻` 时等待到释放刻。
5. 方向：单向笔只取素材顺序；可逆笔取正向（dirRank 0）与反向（dirRank 1）。

## 优化目标（字典序）

在预算内先画齐全部必画笔；随后：

1. 选中的选画笔数量最多；
2. 完工时刻（最后一笔收笔）最早；
3. 确定性次序在先：逐执行步比较 `[工单笔划序号, 笔向(正向先于反向), 补墨座序号(不补=-1 最先，座按数组序)]`。

算法：对每个候选笔划集合用记忆化分支定界 DFS（Held-Karp 路由下界 + 换囊数/绕行强化下界 +
同 `(mask,末笔,方向)` 格的帕累托支配剪枝），两阶段先求最短完工 T*（键无关支配），
再在 `T*+ε` 带宽内做带字典序的精搜；选画数量按 q 从多到少枚举子集，
并用按笔具的最少换囊帕累托 DP 做库存预检、根下界做跨子集剪枝。n ≤ 12 可在数秒内精确求解。

## 不能交时的诊断（严格优先级）

返回 `status:"rejected"`，`actions:[]`、`refills:[]`、`draft:null`、
各座 `remaining` 等于 `initial`（**不扣库存、不下发动作、无部分清稿**）：

1. `stroke_over_capacity`：存在必画笔单笔耗墨 > 笔容量（补到上限也画不完）。
2. `inventory_shortage`：放开工时后，按各笔具最少换囊需求（子集帕累托 DP）核算，
   各座该笔库存合计仍不足。
3. `insufficient_time`：库存足够但最快必画方案完工 > 预算；记录 `fastestCompletion` 与差额。

## 机时单记录（status:"accepted"）

- `actions`：按时间排序的全部片段（`travel` / `swap` / `refill` / `wait` / `draw`），各带 `start/end/duration` 与几何/资源明细。
- `refills`：每次换囊的 `stationId/at/start/end/duration/waste/inkBefore/inkAfter/stockBefore/stockAfter`。
- `strokeResults`：每笔的方向、实际坐标、起止时刻、耗墨、`inkBefore/endInk`（收笔余墨）、收笔点。
- `stationInventories`：各座 `initial/remaining/used`（可回看库存）。
- `draft`：实际成稿笔划坐标与座/起点；`inkDraftSvg(record)` 生成成稿 SVG。
- `totals`：空走/换笔/换囊/等干/落笔分项耗时与里程、`completion`、`completionText`（如 `6+√5`）。

## 验收预言（题面实例，已固化为断言）

素材即 `acceptanceOrder(8.5)`：起点与唯一补墨座均 `(0,0)`，库存 1 囊、换囊 1s；
笔容量 4、初余 2、耗墨率 1；各速度 1、无换笔耗时；
必画单向 A `(1,0)→(2,0)`、B `(0,1)→(0,4)`。

- 预算 **8.5s**：正解为 t=0–1 在 `(0,0)` 换囊（废墨 2，库存 1→0，余墨 2→4），
  空走 1s 到 A，A 于 2–3 落笔、**A 收笔余墨 3**；空程 `(2,0)→(0,1)` 为 √5；
  B 于 `3+√5` 落笔、`6+√5 ≈ 8.2361s` 完工、B 收笔余墨 0。
- 先画 A 再回座补 B 的决策序列完工 **9s**、换囊废墨 1、B 收笔余墨 1（`executeDecisions` 可复核）。
- 预算 **8s**：最快必画仍需 `6+√5 > 8` → 退单 `insufficient_time`；
  不扣库存（仍 1 囊）、`actions=[]`、无清稿。

`node tools/ink.js --check` 与 `node tools/check.js ink` 运行同一组验收断言及诊断/选画/湿碰/换笔/
换向/多座次序/校验/12 笔规模等共 15 组测试。
