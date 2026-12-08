import { jsonFile, svgFile } from './format.js';
import { drawing } from './drawing.js';
import { machineDrawing } from './machine-drawing.js';

function machinePacket(r) {
    if (!r.spec.machine)
        return undefined;
    const plan = r.plan;
    return {
        selectedScale: plan.scale ? {
            id: plan.scale.id,
            label: plan.scale.label,
            value: plan.scale.value,
            unit: r.spec.machine.angleUnit,
            index: plan.scaleIndex,
        } : null,
        selection: plan.selection ?? null,
        scaleComparisons: plan.scaleComparisons ?? [],
        workOrder: {
            eccentricity: r.spec.machine.eccentricity,
            initialAxis: r.spec.machine.initialAxis,
            encoderInitial: r.spec.machine.encoderInitial,
            angleUnit: r.spec.machine.angleUnit,
            rotationSpeed: r.spec.machine.rotationSpeed,
            axisSpeed: r.spec.machine.axisSpeed,
            angleLimit: r.spec.machine.angleLimit,
            clampRectangle: r.spec.machine.clamp,
            scales: r.spec.machine.scales.map(scale => ({ id: scale.id, label: scale.label, value: scale.value })),
        },
        replay: 'events[].machine.phases 为按时刻连续的 swap/axis-move/pre-turn/wait/draw/fold 片段；machineStateAt(plan,time,spec) 可重建笔尖、轴心、未卷绕编码器角和落笔状态。',
    };
}

export function files(r) {
    const status = r.plan.remaining.length ? 'partial' : 'complete';
    const packet = {
        version: 1,
        unit: 's',
        status,
        sheet: r.spec.sheet,
        budget: r.spec.budget,
        elapsed: r.plan.time,
        ...(r.spec.machine ? { machine: machinePacket(r) } : {}),
        events: r.plan.done,
        unscheduled: r.plan.remaining,
    };
    const cleanSvg = drawing(r, r.plan.done.length, { final: true }).svg;
    const files = [svgFile(`ink-transit-${status}`, cleanSvg, '下载清稿 SVG（实际笔尖线）'), jsonFile(`ink-transit-${status}`, packet, '下载走笔/设备序列 JSON')];
    if (r.spec.machine) {
        const scale = r.plan.scale?.value ?? 'scale';
        files.push(svgFile(`eccentric-device-${status}-scale-${scale}`, machineDrawing(r).svg, '下载偏心设备校样 SVG'));
    }
    return files;
}
