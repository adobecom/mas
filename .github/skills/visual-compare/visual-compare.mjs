#!/usr/bin/env node
// Before/after full-page screenshots (lossless PNG) of pages loading M@S, pixel-compared,
// with a Markdown report. See SKILL.md next to this file.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, devices } from 'playwright';

const { values: args, positionals: urls } = parseArgs({
    allowPositionals: true,
    options: {
        out: { type: 'string', default: join(tmpdir(), `visual-compare-${Date.now()}`) },
        base: { type: 'string' },
        viewports: { type: 'string', default: 'desktop,mobile' },
        attempts: { type: 'string', default: '3' },
    },
});

// Desktop Chrome / Pixel 7 user agents rather than headless Chrome's own.
// Scale 1 keeps the PNGs at CSS-pixel size, so both sides compare pixel for pixel.
const VIEWPORTS = {
    desktop: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    mobile: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 },
};
const MAS_BUNDLE = /\/(?:web-components\/dist|mas\/libs)\/[\w.-]+\.js$/;
// Fragment and price data; a failed request means cards are missing.
const MAS_IO = /\/mas\/io\//;
// Page widgets that show up on some loads only (geo-routing and locale dialogs, chat button): hidden.
const OVERLAYS = '.dialog-modal, .modal-curtain, #locale-modal-v2, #adbMsgClientWrapper, #adbmsgCta, #adbMsgClientModal';
// Channel differences up to this are invisible rasterisation noise (scaled images, gradients).
const FAINT = 2;

if (!urls.length) {
    console.error('Usage: visual-compare.mjs [--out dir] [--base maslibs] [--viewports desktop,mobile] <after-url>...');
    process.exit(1);
}

const beforeUrl = (after) => {
    const url = new URL(after);
    if (args.base) url.searchParams.set('maslibs', args.base);
    else url.searchParams.delete('maslibs');
    return url.href;
};

// Readable site and path, plus a hash of the full URL so the same page with other query
// parameters (maslibs, filters) or on another branch gets its own files.
const slug = (url) => {
    const { hostname, pathname } = new URL(url);
    const site = hostname.split('--')[1] ?? hostname;
    const readable = `${site}${pathname}`
        .replace(/\.html$/, '')
        .replace(/[^\w]+/g, '-')
        .replace(/-+$/, '');
    return `${readable}-${createHash('sha256').update(url).digest('hex').slice(0, 8)}`;
};

async function capture(browser, url, viewport) {
    const context = await browser.newContext({ ...VIEWPORTS[viewport], reducedMotion: 'reduce' });
    const page = await context.newPage();
    const bundles = new Set();
    const failures = [];
    page.on('response', (response) => {
        const { host, pathname } = new URL(response.url());
        if (MAS_BUNDLE.test(pathname)) bundles.add(`${host}${pathname}`);
        if (MAS_IO.test(pathname) && response.status() >= 400) failures.push(`${response.status()} ${pathname}`);
    });
    page.on('requestfailed', (request) => {
        const { pathname } = new URL(request.url());
        if (MAS_IO.test(pathname)) failures.push(`${request.failure().errorText} ${pathname}`);
    });
    await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
    await page.addStyleTag({ content: `${OVERLAYS} { display: none !important; }` });
    await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
    const cards = await page.evaluate(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const settle = (promise, ms) => Promise.race([promise, sleep(ms)]);
        const loaded = (img) =>
            img.complete ||
            new Promise((r) => {
                img.addEventListener('load', r, { once: true });
                img.addEventListener('error', r, { once: true });
            });
        // Load every lazy section and image, then wait for the card count to settle.
        for (const img of document.images) img.loading = 'eager';
        for (let y = 0; y < document.documentElement.scrollHeight; y += window.innerHeight / 2) {
            window.scrollTo(0, y);
            await sleep(150);
        }
        let count = -1;
        for (let i = 0, stable = 0; i < 120 && stable < 6; i++) {
            await sleep(500);
            const next = document.querySelectorAll('merch-card').length;
            stable = next === count && (next > 0 || i >= 40) ? stable + 1 : 0;
            count = next;
        }
        const ready = [...document.querySelectorAll('merch-card')].map((card) => card.checkReady?.().catch(() => {}));
        await settle(Promise.all(ready), 20_000);
        for (const img of document.images) img.loading = 'eager';
        await settle(Promise.all([...[...document.images].map(loaded), document.fonts.ready]), 20_000);
        window.scrollTo(0, 0);
        return count;
    });
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    await page.evaluate(() => document.body.classList.remove('disable-scroll'));
    const png = await page.screenshot({ fullPage: true, type: 'png', animations: 'disabled', caret: 'hide' });
    await context.close();
    return { url, cards, png, failures, bundles: [...bundles].sort() };
}

// Per-pixel comparison in the browser's canvas: changed pixels red, faint ones yellow, over a faded copy.
function compare(page, before, after) {
    return page.evaluate(
        async ([a, b, faintLimit]) => {
            const load = async (base64) => {
                const img = new Image();
                img.src = `data:image/png;base64,${base64}`;
                await img.decode();
                return img;
            };
            const [imgA, imgB] = await Promise.all([load(a), load(b)]);
            const width = Math.max(imgA.width, imgB.width);
            const height = Math.max(imgA.height, imgB.height);
            const pixels = (img) => {
                const ctx = new OffscreenCanvas(width, height).getContext('2d');
                ctx.drawImage(img, 0, 0);
                return ctx.getImageData(0, 0, width, height).data;
            };
            const [pa, pb] = [pixels(imgA), pixels(imgB)];
            const canvas = new OffscreenCanvas(width, height);
            const ctx = canvas.getContext('2d');
            const diff = ctx.createImageData(width, height);
            let changed = 0;
            let faint = 0;
            let top = -1;
            let bottom = -1;
            for (let i = 0; i < pa.length; i += 4) {
                const delta = Math.max(
                    Math.abs(pa[i] - pb[i]),
                    Math.abs(pa[i + 1] - pb[i + 1]),
                    Math.abs(pa[i + 2] - pb[i + 2]),
                    Math.abs(pa[i + 3] - pb[i + 3]),
                );
                if (!delta) {
                    const gray = 230 + (0.299 * pa[i] + 0.587 * pa[i + 1] + 0.114 * pa[i + 2]) / 10;
                    diff.data.set([gray, gray, gray, 255], i);
                    continue;
                }
                const y = Math.floor(i / 4 / width);
                if (top < 0) top = y;
                bottom = y;
                if (delta > faintLimit) {
                    changed++;
                    diff.data.set([255, 0, 0, 255], i);
                } else {
                    faint++;
                    diff.data.set([255, 200, 0, 255], i);
                }
            }
            const result = { width, height, changed, faint, top, bottom };
            if (!changed && !faint) return result;
            ctx.putImageData(diff, 0, 0);
            const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
            let binary = '';
            for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            return { ...result, png: btoa(binary) };
        },
        [before.png.toString('base64'), after.png.toString('base64'), FAINT],
    );
}

const size = (png) => `${png.readUInt32BE(16)}×${png.readUInt32BE(20)}`;
const out = resolve(args.out);
mkdirSync(out, { recursive: true });
// New headless mode: the default headless shell is refused by www.adobe.com, so cards never load.
const browser = await chromium.launch({ channel: 'chromium' });
const diffPage = await browser.newPage();
const rows = [];

for (const after of urls) {
    for (const viewport of args.viewports.split(',')) {
        const name = `${slug(after)}-${viewport}`;
        let before;
        let current;
        for (let attempt = 1; attempt <= Number(args.attempts); attempt++) {
            before = await capture(browser, beforeUrl(after), viewport);
            current = await capture(browser, after, viewport);
            const failures = [...before.failures, ...current.failures];
            if (before.cards === current.cards && before.cards > 0 && !failures.length) break;
            console.warn(
                `${name}: ${before.cards} vs ${current.cards} cards, ${failures.length} failed mas/io requests (${attempt})`,
            );
        }
        const result = await compare(diffPage, before, current);
        writeFileSync(join(out, `${name}-before.png`), before.png);
        writeFileSync(join(out, `${name}-after.png`), current.png);
        if (result.png) writeFileSync(join(out, `${name}-diff.png`), Buffer.from(result.png, 'base64'));
        const row = {
            name,
            viewport,
            before: {
                url: before.url,
                cards: before.cards,
                size: size(before.png),
                failures: before.failures,
                bundles: before.bundles,
            },
            after: {
                url: current.url,
                cards: current.cards,
                size: size(current.png),
                failures: current.failures,
                bundles: current.bundles,
            },
            changed: result.changed,
            faint: result.faint,
            ratio: result.changed / (result.width * result.height),
            rows: result.top < 0 ? null : [result.top, result.bottom],
        };
        rows.push(row);
        console.log(`${name}: ${row.before.cards}/${row.after.cards} cards, ${row.changed} changed, ${row.faint} faint pixels`);
    }
}
await browser.close();

const percent = (ratio) => `${(ratio * 100).toFixed(ratio && ratio < 0.0001 ? 4 : 2)}%`;
const bundles = (side) =>
    [...new Set(rows.flatMap((row) => row[side].bundles))].map((bundle) => `\`${bundle}\``).join(', ') || 'none';
const changedRows = rows.filter((row) => row.rows);
const unsettled = rows.filter(
    (row) =>
        !row.before.cards || row.before.cards !== row.after.cards || row.before.failures.length || row.after.failures.length,
);
const report = [
    '## Visual comparison',
    '',
    `- Before: ${args.base ? `\`maslibs=${args.base}\`` : 'production M@S (no `maslibs`)'}, bundles ${bundles('before')}`,
    `- After: the URLs below, bundles ${bundles('after')}`,
    '- Full-page lossless PNG at CSS-pixel size; desktop 1440 px wide, mobile 390 px (Pixel 7 user agent)',
    `- Per-pixel compare: changed = a channel differs by more than ${FAINT}/255; faint = by ${FAINT}/255 or less (not visible, usually rasterisation noise)`,
    '',
    '| Page | Viewport | Cards before / after | Size before → after | Changed pixels | Faint pixels | Rows with differences |',
    '| --- | --- | ---: | --- | ---: | ---: | --- |',
    ...rows.map((row) => {
        const changed = row.changed ? `${row.changed.toLocaleString('en-US')} (${percent(row.ratio)})` : '0';
        const page = `[${new URL(row.after.url).pathname}](${row.after.url})`;
        const sizes = `${row.before.size} → ${row.after.size}`;
        const faint = row.faint.toLocaleString('en-US');
        return `| ${page} | ${row.viewport} | ${row.before.cards} / ${row.after.cards} | ${sizes} | ${changed} | ${faint} | ${row.rows?.join('–') ?? '–'} |`;
    }),
    ...(unsettled.length
        ? ['', `**Not a clean load, re-run before reading the diff:** ${unsettled.map((row) => row.name).join(', ')}`]
        : []),
    '',
    changedRows.length ? '### Differences' : '**No pixel differences.**',
    ...changedRows.flatMap((row) => [
        '',
        `#### ${row.name}`,
        '',
        `Red: changed pixels, yellow: faint pixels (rows ${row.rows.join('–')}).`,
        '',
        `![${row.name} diff](./${row.name}-diff.png)`,
    ]),
    '',
    '### Screenshots',
    ...rows.flatMap((row) => [
        '',
        `<details><summary>${row.name}</summary>`,
        '',
        '| Before | After |',
        '| --- | --- |',
        `| ![${row.name} before](./${row.name}-before.png) | ![${row.name} after](./${row.name}-after.png) |`,
        '',
        '</details>',
    ]),
    '',
].join('\n');
writeFileSync(join(out, 'report.md'), report);
writeFileSync(join(out, 'report.json'), JSON.stringify(rows, null, 2));
console.log(`Report: ${join(out, 'report.md')}`);
