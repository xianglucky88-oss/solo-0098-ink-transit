import test from 'node:test';
import { verifyTransitRules } from '../tools/transit-check.js';

test('走笔校样点级湿墨、双档段速与时刻回看规则', () => {
    verifyTransitRules();
});
