import { xml } from './svg.js';
import { polyline } from './svg.js';

const TAU = Math.PI * 2;

function pointsAttr(points) {
    return points.map(point => `${Number(point[0]).toFixed(3)},${Number(point[1]).toFixed(3)}`).join(' ');
}

function rawLine(a, b, color, width = 1, dash = '') {
    return `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${color}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}

function rawCircle(point, radius, fill, extra = '') {
    return `<circle cx="${point[0]}" cy="${point[1]}" r="${radius}" fill="${fill}" ${extra}/>`;
}

function anglePoint(center, radius, angle) {
    return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
}

export function machineDrawing(r) {
    const { spec, plan } = r;
    const [sheetWidth, sheetHeight] = spec.sheet;
    const machine = spec.machine;
    const e = machine.eccentricity;
    const clamp = machine.clamp;
    const body = [];

    let minX = 0;
    let minY = 0;
    let maxX = sheetWidth;
    let maxY = sheetHeight;
    const expand = point => {
        minX = Math.min(minX, point[0]);
        minY = Math.min(minY, point[1]);
        maxX = Math.max(maxX, point[0]);
        maxY = Math.max(maxY, point[1]);
    };
    const expandRect = rect => {
        expand([rect.minX, rect.minY]);
        expand([rect.maxX, rect.maxY]);
    };
    expandRect(clamp);
    expand(machine.initialAxis);

    body.push(`<rect x="0" y="0" width="${sheetWidth}" height="${sheetHeight}" fill="#fffcf2"/>`);
    body.push(`<rect x="0" y="0" width="${sheetWidth}" height="${sheetHeight}" fill="none" stroke="#d8d1c0" stroke-width="1"/>`);
    body.push(`<rect x="${clamp.minX}" y="${clamp.minY}" width="${clamp.maxX - clamp.minX}" height="${clamp.maxY - clamp.minY}" fill="rgba(180,40,40,0.13)" stroke="#b3352b" stroke-width="1.6"/>`);
    body.push(`<text x="${clamp.minX}" y="${Math.max(clamp.minY - 4, 12)}" fill="#9b2c24" font-size="12">压夹矩形（擦边也算）</text>`);

    for (const stroke of spec.strokes)
        body.push(polyline(stroke.points, '#cbc4b3', 1));

    for (const event of plan.done ?? []) {
        body.push(polyline(event.points, event.color, 2.8));
        const phases = event.machine?.phases ?? [];

        for (const phase of phases) {
            if (phase.kind === 'draw') {
                body.push(rawLine(phase.axisFrom, phase.axisTo, '#7a4db8', 1.1, '5 3'));
                body.push(rawLine(phase.tipFrom, phase.axisFrom, '#7a4db8', 0.7, ''));
                body.push(rawLine(phase.tipTo, phase.axisTo, '#7a4db8', 0.7, ''));
                expand(phase.axisFrom);
                expand(phase.axisTo);
                expand(phase.tipFrom);
                expand(phase.tipTo);
            } else if (phase.kind === 'axis-move') {
                body.push(rawLine(phase.fromAxis, phase.toAxis, '#7a4db8', 1.1, '2 4'));
                expand(phase.fromAxis);
                expand(phase.toAxis);
            } else if (phase.kind === 'fold') {
                const arc = [];
                for (let i = 0; i <= 40; i += 1) {
                    const angle = phase.fromHolderAngle + phase.signedAngleRad * (i / 40);
                    const point = anglePoint(phase.point, e, angle);
                    arc.push(point);
                    expand(point);
                }
                body.push(`<polyline points="${pointsAttr(arc)}" fill="none" stroke="#7a4db8" stroke-width="1.4" stroke-dasharray="5 3" stroke-linecap="round"/>`);
                body.push(rawLine(phase.point, phase.fromAxis, '#7a4db8', 0.8));
                body.push(rawLine(phase.point, phase.toAxis, '#7a4db8', 0.8));
                body.push(rawCircle(phase.toAxis, 2.6, '#7a4db8'));
                expand(phase.point);
            } else if (phase.kind === 'pre-turn') {
                const tipArc = [];
                for (let i = 0; i <= 32; i += 1) {
                    const angle = phase.fromHolderAngle + phase.signedAngleRad * (i / 32);
                    // h 为笔尖→轴心；轴心固定时笔尖 = axis - e*u(h)。
                    tipArc.push([phase.axis[0] - e * Math.cos(angle), phase.axis[1] - e * Math.sin(angle)]);
                    expand(tipArc.at(-1));
                }
                body.push(`<polyline points="${pointsAttr(tipArc)}" fill="none" stroke="#0e7490" stroke-width="1" stroke-dasharray="2 3"/>`);
                expand(phase.axis);
            }
        }

        body.push(rawCircle(event.finish, 3.2, event.color, 'stroke="#fff" stroke-width="1"'));
        body.push(rawCircle(event.machine.axisToFinal, 3.4, '#7a4db8', 'stroke="#fff" stroke-width="1"'));
        expand(event.finish);
        expand(event.machine.axisToFinal);
    }

    body.push(rawCircle(machine.initialAxis, 4, '#7a4db8', 'stroke="#fff" stroke-width="1.2"'));
    const scaleText = plan.scale
        ? `所选安装刻度：${xml(plan.scale.label)}（${plan.scale.value} ${machine.angleUnit}）`
        : '偏心机台计划';
    body.push(`<text x="${minX + 10}" y="${minY + 18}" fill="#3b2a55" font-size="15" font-weight="700">${scaleText}</text>`);
    body.push(`<text x="${minX + 10}" y="${minY + 36}" fill="#5b5268" font-size="12">实线彩色=实际笔尖清稿；紫色虚线=轴心轨迹；紫色弧=折点转向扫掠；青色点弧=抬笔预转笔尖轨迹</text>`);

    const padding = 14;
    minX -= padding;
    minY -= padding;
    maxX += padding;
    maxY += padding;
    const width = maxX - minX;
    const height = maxY - minY;
    const label = `偏心笔座设备校样，所选刻度 ${plan.scale?.label ?? '未选择'}`;
    return {
        svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${width} ${height}" width="${sheetWidth}" height="${sheetHeight}" role="img" aria-label="${xml(label)}">${body.join('')}</svg>`,
    };
}
