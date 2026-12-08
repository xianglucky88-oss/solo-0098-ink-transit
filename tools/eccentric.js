#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { product } from '../domain/product.js';
import { formatMachineComparison, machineStateAt, verifyMachinePlan } from '../domain/eccentric.js';
import { files } from '../domain/artifact.js';

const args = process.argv.slice(2);
if (args.includes('--check')) {
    const { acceptanceChecks } = await import('./eccentric-check.js');
    acceptanceChecks();
    process.exit(0);
}

const inputPath = args.find(arg => !arg.startsWith('--'));
if (!inputPath) {
    console.error('用法：node tools/eccentric.js <偏心工单.json> [--at=时刻] [--json=设备序列.json] [--svg=设备校样.svg] [--check]');
    process.exit(1);
}

const raw = JSON.parse(await readFile(inputPath, 'utf8'));
const result = product.load(raw);
if (!result.spec.machine)
    throw new Error('该素材没有 machine/偏心机台工单字段；原走笔机请使用 npm run check。');

verifyMachinePlan(result.spec, result.plan);
console.log(formatMachineComparison(result.plan));
console.log(`交付状态：${result.plan.remaining.length ? '部分完成' : '完整'}；总机时 ${result.plan.time.toFixed(6)}s`);
for (const event of result.plan.done) {
    console.log(`  ${event.order + 1}. ${event.id} ${event.reversed ? '反向' : '正向'} | 落笔 ${event.start.toFixed(3)} → 收笔 ${event.end.toFixed(3)} | 折转 ${event.machine.foldTime.toFixed(3)}s | 末编码器读数 ${event.machine.endEncoderReading.toFixed(3)}${result.spec.machine.angleUnit}`);
}
for (const remaining of result.plan.remaining)
    console.log(`  余项 ${remaining.id}：最早完成 ${remaining.earliestEnd === null ? '无合规方法' : remaining.earliestEnd.toFixed(3)}s（${remaining.reason}）`);

const atArgument = args.find(arg => arg.startsWith('--at='));
if (atArgument) {
    const time = Number(atArgument.slice('--at='.length));
    const state = machineStateAt(result.plan, time, result.spec);
    console.log('时刻核对：', JSON.stringify(state, null, 2));
}

const jsonOutput = args.find(arg => arg.startsWith('--json='))?.slice('--json='.length);
if (jsonOutput) {
    const jsonFile = files(result).find(file => file.name.endsWith('.json'));
    await writeFile(jsonOutput, jsonFile.body, 'utf8');
    console.log(`已写出设备序列：${jsonOutput}`);
}
const svgOutput = args.find(arg => arg.startsWith('--svg='))?.slice('--svg='.length);
if (svgOutput) {
    const svgFile = files(result).find(file => file.name.startsWith('eccentric-device'));
    if (!svgFile)
        throw new Error('未生成偏心设备 SVG。');
    await writeFile(svgOutput, svgFile.body, 'utf8');
    console.log(`已写出偏心设备校样：${svgOutput}`);
}
