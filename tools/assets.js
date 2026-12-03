import { readFile, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
export async function assetResponse(root, request, response) {
    if (!['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
    }
    try {
        const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
        const path = await realpath(resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`));
        const type = types[extname(path)];
        if (!path.startsWith(`${root}${sep}`) || !type)
            throw new Error('Unavailable');
        const data = await readFile(path);
        response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'X-Content-Type-Options': 'nosniff' });
        response.end(request.method === 'HEAD' ? undefined : data);
    }
    catch {
        response.writeHead(404).end('Not found');
    }
}
