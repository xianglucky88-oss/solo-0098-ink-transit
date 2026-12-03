import { createServer } from 'node:http';
import { realpath } from 'node:fs/promises';
import { assetResponse } from './assets.js';
const root = await realpath('dist');
const port = Number(process.env.PORT || 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('PORT 必须是 1 到 65535 的整数。');
createServer((request, response) => assetResponse(root, request, response)).listen(port, '127.0.0.1', () => {
    console.log(`http://127.0.0.1:${port}`);
});
