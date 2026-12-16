const { setTimeout: delay } = require('node:timers/promises');
const Files = require('@adobe/aio-lib-files');

function storageError(message) {
    return Object.assign(new Error(message), { statusCode: 503 });
}

function createPrivateJsonStore(root) {
    const urls = new Map();
    let files;

    async function request(name, options = {}) {
        if (!urls.has(name)) {
            files ??= await Files.init();
            const url = await files.generatePresignURL(`private/${root}/${name}`, {
                permissions: 'rwd',
                expiryInSeconds: 300,
                urlType: 'internal',
            });
            if (new URL(url).protocol !== 'https:') throw storageError('Invalid operation storage endpoint');
            urls.set(name, { url, expires: Date.now() + 240000 });
        }
        const signed = urls.get(name);
        if (signed.expires <= Date.now()) {
            urls.delete(name);
            return request(name, options);
        }
        return fetch(signed.url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
    }

    async function read(name) {
        const response = await request(name);
        if (response.status === 404) return null;
        if (!response.ok) throw storageError('Operation storage could not be read');
        const etag = response.headers.get('etag');
        if (!etag) throw storageError('Operation storage did not confirm its revision');
        return { value: await response.json(), etag };
    }

    async function write(name, value, etag) {
        return request(name, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'x-ms-blob-type': 'BlockBlob',
                'x-ms-version': '2021-12-02',
                ...(etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }),
            },
            body: JSON.stringify(value),
        });
    }

    async function create(name, value) {
        const response = await write(name, value);
        if (response.ok) return true;
        if ([409, 412].includes(response.status)) return false;
        throw storageError('Operation storage could not be saved');
    }

    async function update(name, initial, change) {
        for (let attempt = 0; attempt < 12; attempt++) {
            const stored = await read(name);
            const value = stored ? stored.value : structuredClone(initial);
            if (!(await change(value, !!stored))) return value;
            const response = await write(name, value, stored?.etag);
            if (response.ok) return value;
            if (![409, 412].includes(response.status)) throw storageError('Operation storage could not be saved');
            await delay(10 * (attempt + 1));
        }
        throw storageError('Operation storage is busy; retry the request');
    }

    async function remove(name) {
        const response = await request(name, { method: 'DELETE', headers: { 'x-ms-version': '2021-12-02' } });
        if (!response.ok && response.status !== 404) throw storageError('Expired snapshot could not be deleted');
    }

    return { read, create, update, remove };
}

module.exports = { createPrivateJsonStore };
