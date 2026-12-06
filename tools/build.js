import { cp, mkdir } from 'node:fs/promises';
import { walkModules, syntax } from './modules.js';
import { product } from '../domain/product.js';
const sources = (await Promise.all(['domain', 'ui', 'tools'].map(walkModules))).flat();
for (const path of sources)
    syntax(path);
product.load(product.sample());
await mkdir('dist', { recursive: true });
for (const path of ['index.html', 'ink.html', 'screen.css', 'domain', 'ui'])
    await cp(path, `dist/${path}`, { recursive: true });
console.log(`Built ${sources.length} JavaScript modules and the browser assets.`);
