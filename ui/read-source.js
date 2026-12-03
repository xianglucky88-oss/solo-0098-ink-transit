export async function readSource(file) {
    if (file.size > 16 * 1024 * 1024)
        throw new Error('素材超过 16 MiB。');
    return JSON.parse(await file.text());
}
