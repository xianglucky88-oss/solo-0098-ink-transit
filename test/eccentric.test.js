import test from 'node:test';
import { acceptanceChecks } from '../tools/eccentric-check.js';

test('偏心笔座工单：刻度选择、卷绕角限、压夹碰撞、湿墨与设备回放', () => {
    acceptanceChecks();
});
