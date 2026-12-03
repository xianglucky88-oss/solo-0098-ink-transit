import { readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
export async function walkModules(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const paths = await Promise.all(entries.map(entry => {
        const path = join(directory, entry.name);
        return entry.isDirectory() ? walkModules(path) : path.endsWith('.js') ? [path] : [];
    }));
    return paths.flat().sort();
}
export function syntax(path) {
    execFileSync(process.execPath, ['--check', path], { stdio: 'inherit' });
}
