# 走笔校样台

把多支笔的开放或闭合矢量笔画连贯排入真实绘图顺序。湿墨只能约束符合笔组规则的沿途交叉。展示落笔、抬笔、换笔、等待、湿痕和执行刻度，并导出调度校样 SVG 及执行序列。

## 运行

使用 Node.js 20 或以上版本及现代浏览器。项目使用原生 JavaScript ES Modules，构建和静态服务只调用 Node.js 自带模块。可在 Linux 上离线运行。

```sh
npm run build
npm run check
npm start
```

打开 `http://127.0.0.1:4173`。端口可用 `PORT=4180 npm start` 调整。首页会自动载入完整示例，素材 JSON 可直接编辑，或者从本地导入。

载入笔划和笔具，浏览抬笔、换笔、湿墨等待与耗时预算。通过逐步校样选定某一步，查看该时刻已执行和仍湿的笔划。交付执行稿可同时下载 SVG 和 JSON。

- 输入为 `version: 1` 的 JSON，包含折线笔划坐标、笔具速度、墨组和等干时间、起点、抬笔速度、换笔耗时和总预算。
- 输出包括逐步校样 SVG、未完成笔划及交付执行 JSON。
- `domain/` 负责领域运算和领域结果，`ui/` 负责页面交互及展示，`tools/` 用于构建、本地静态服务和生产工作流检查。

`npm run check` 使用仓库自带素材运行全部工作流。独立测试套件留待后续维护。单项检查命令和输入边界见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。

## 偏心笔座工单（task3 机台扩展）

当素材包含 `machine`（或中文 `偏心笔座/机台` 与 `偏心距`、`编码器初始角`、`机械角限`、`压夹矩形`、`安装刻度` 等字段）时，`product.load` 会切换到偏心走笔机计划：

- 原稿 `strokes[].points` 始终是实际笔尖线；直段按“轴心 = 笔尖 + 偏心距 × 行笔方向”展开。
- `encoderReading - scale` 得到未取模的笔座朝向；编码器卷绕读数按未取模状态和至多两圈的角限约束，相差一圈不会合并。
- 折点笔尖不动，枚举顺转/逆转（含不同卷绕表示），逐段做笔尖—轴心整段与闭压夹矩形的连续碰撞检查；直段检查连接器平移扫掠，折点检查径向段扫过的圆弧。擦边按碰撞处理。
- 抬笔移轴、落笔前预转、换笔、湿墨等待和落笔/折转均计入机时；仍沿用原逐笔最早完工选择、工单笔号和正/反向同分顺序。
- 对每个安装刻度独立执行原贪心规则，再按“预算内完成笔数最多；同数总机时最少；仍同取工单靠前刻度”选择全局刻度。

验收断言：

```sh
npm test
npm run check:eccentric
# 或
node tools/eccentric-check.js
node tools/eccentric.js examples/eccentric-work-order.json --at=2.5 --json=device.json --svg=device.svg
```

导出的 JSON 中 `machine.selectedScale` 写明所选刻度，`events[].machine.phases` 含连续的换笔、移轴、预转、等待、直段和折点相位；可用 `machineStateAt(plan, time, spec)` 或 `machineStateAtDevicePacket(packet, time)` 按时刻回放笔尖、轴心、实际编码器角和落笔状态。普通无 `machine` 素材仍走原有调度，行为和 `npm run check` 输出保持兼容。

