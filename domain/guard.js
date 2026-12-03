export function requireThat(condition, message) { if (!condition)
    throw new Error(message); }
export function integer(value, min, max, label) {
    requireThat(Number.isInteger(value) && value >= min && value <= max, `${label}须为 ${min}–${max} 的整数。`);
    return value;
}
export function finite(value, min, max, label) {
    requireThat(Number.isFinite(value) && value >= min && value <= max, `${label}须在 ${min}–${max} 范围内。`);
    return value;
}
export function sequence(value, min, max, label) {
    requireThat(Array.isArray(value) && value.length >= min && value.length <= max, `${label}须有 ${min}–${max} 项。`);
    return value;
}
export function revision(input) { requireThat(input && input.version === 1, '仅接受 version=1 的素材。'); }
