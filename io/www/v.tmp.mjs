import fs from 'node:fs';
import * as stateLib from '@adobe/aio-lib-state';
const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const state = await stateLib.init({ ow: { namespace: env.AIO_runtime_namespace, auth: env.AIO_runtime_auth } });
let n = 0;
for await (const { keys } of state.list({ match: 'req-*' })) for (const k of keys) { await state.delete(k); n++; }
console.log('cleared', n);
const base = 'https://14257-merchatscale-aupmock.adobeioruntime.net/api/v1/web/MerchAtScale/fragment?locale=en_US&api_key=unified_checkout_server_v3&template=headless&offer=';
const plans = { ABM: '632B3ADD940A7FBB7864AA5AD19B8D28&mask=best-value', PUF: '9E618D5A589EF8D6364DFBE02FC2C264', M2M: '257E1D82082387D152029F93C1030624' };
for (const [plan, offer] of Object.entries(plans)) {
    const res = await fetch(base + offer);
    const b = await res.json();
    const isJson = (v) => v && typeof v === 'object' && Array.isArray(v.json);
    console.log(plan, res.status, b.analyticsId, b.offerId, 'title', isJson(b.title), 'desc', isJson(b.description), 'promo', isJson(b.promoText), 'price', JSON.stringify(b.price)?.slice(0, 80));
    console.log('   keys', Object.keys(b).join(','));
}
