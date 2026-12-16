// Uploads new and changed card pictures to private Cloudflare R2 storage. Runs after update.mjs and compress.py.
// Run: node storage.mjs      Add --max 10000 to allow a large first upload.
// Needs R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY. It never deletes anything.
import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = import.meta.dirname;
const BUCKET = 'digimon-cards';
// Safety limits, so a bug cannot run up a bill. R2 is free up to 10 GB and 1 million uploads a month.
const MAX_TOTAL_BYTES = 2e9;
const MAX_UPLOADS = 600;
const TYPES = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg' };

const { R2_ACCOUNT_ID: ACCOUNT, R2_ACCESS_KEY_ID: KEY_ID, R2_SECRET_ACCESS_KEY: SECRET } = process.env;
const ENDPOINT = process.env.R2_ENDPOINT || `https://${ACCOUNT}.r2.cloudflarestorage.com`; // R2_ENDPOINT is only for tests
export const hasStorage = Boolean(ACCOUNT && KEY_ID && SECRET);

const hash = (data, kind = 'sha256') => createHash(kind).update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const encode = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** Signs a request the way S3-compatible storage expects (AWS Signature Version 4). */
export function sign({ method, host, pathname, query = '', headers = {}, body = '', region = 'auto', keyId = KEY_ID, secret = SECRET, now = new Date() }) {
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = time.slice(0, 8);
  const all = { ...headers, host, 'x-amz-content-sha256': hash(body), 'x-amz-date': time };
  const names = Object.keys(all).sort();
  const signed = names.join(';');
  const canonical = [method, pathname, query, ...names.map((n) => `${n}:${all[n]}`), '', signed, all['x-amz-content-sha256']].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const key = [day, region, 's3', 'aws4_request'].reduce(hmac, `AWS4${secret}`);
  const signature = hmac(key, ['AWS4-HMAC-SHA256', time, scope, hash(canonical)].join('\n')).toString('hex');
  delete all.host; // fetch sets it
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${keyId}/${scope},SignedHeaders=${signed},Signature=${signature}` };
}

async function request(method, key, { params = {}, headers = {}, body } = {}) {
  const url = new URL(ENDPOINT);
  const pathname = '/' + [BUCKET, ...key.split('/')].filter(Boolean).map(encode).join('/');
  const query = Object.keys(params).sort().map((k) => `${encode(k)}=${encode(params[k])}`).join('&');
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
    try {
      const signed = sign({ method, host: url.host, pathname, query, headers, body });
      const res = await fetch(`${url.origin}${pathname}${query && '?' + query}`, { method, headers: signed, body, signal: AbortSignal.timeout(60000) });
      const text = await res.text();
      if (res.ok) return text;
      lastError = new Error(`storage answered HTTP ${res.status} ${/<Code>(\w+)<\/Code>/.exec(text)?.[1] ?? ''}`.trim());
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) { lastError = e; }
  }
  throw lastError;
}

/** Map of every stored picture: file name -> { md5, size }. */
export async function storedPictures() {
  const out = new Map();
  let last; // up to 1,000 come back at a time, so each request continues after the last name
  do {
    const xml = await request('GET', '', { params: { 'list-type': '2', prefix: 'images/', ...(last && { 'start-after': last }) } });
    if (!xml.includes('<ListBucketResult')) throw new Error('storage sent an unexpected answer');
    for (const [, item] of xml.matchAll(/<Contents>(.*?)<\/Contents>/gs)) {
      const field = (name) => new RegExp(`<${name}>(.*?)</${name}>`, 's').exec(item)?.[1] ?? '';
      out.set(field('Key'), { md5: field('ETag').replace(/&quot;|&#34;|"/g, ''), size: Number(field('Size')) });
    }
    const next = /<IsTruncated>true</.test(xml) ? [...out.keys()].pop() : null;
    if (next && next === last) throw new Error('storage repeated the same page');
    last = next;
  } while (last);
  return out;
}

/** Every picture the card list uses, without the hand-added ones, which stay with the site. */
async function listedPictures() {
  const { sets } = JSON.parse((await readFile(path.join(ROOT, 'data', 'cards.js'), 'utf8')).replace(/^[^{]*/, '').replace(/;\s*$/, ''));
  const files = sets.flatMap((s) => [s.pack, ...s.cards.flatMap((c) => c.art ?? [])]).filter(Boolean).map((a) => a.file);
  return [...new Set(files)].filter((f) => f.startsWith('images/'));
}

async function upload(maxUploads) {
  const stored = await storedPictures();
  const waiting = [];
  const missing = [];
  let total = [...stored.values()].reduce((sum, p) => sum + p.size, 0);
  for (const file of await listedPictures()) {
    const there = stored.get(file);
    const local = path.join(ROOT, file);
    if (!existsSync(local)) { if (!there) missing.push(file); continue; }
    const body = await readFile(local);
    if (there?.md5 === hash(body, 'md5')) continue;
    waiting.push(file);
    total += body.length - (there?.size ?? 0);
  }
  if (missing.length) throw new Error(`${missing.length} picture(s) are neither here nor in storage, such as ${missing[0]}`);
  if (total > MAX_TOTAL_BYTES) throw new Error(`storage would grow to ${(total / 1e9).toFixed(2)} GB, over the ${MAX_TOTAL_BYTES / 1e9} GB safety limit`);
  if (waiting.length > maxUploads) throw new Error(`${waiting.length} pictures are waiting, over the safety limit of ${maxUploads} per run`);

  let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < waiting.length) {
      const file = waiting[next++];
      const body = await readFile(path.join(ROOT, file));
      const headers = { 'content-type': TYPES[file.split('.').pop()], 'content-md5': createHash('md5').update(body).digest('base64') };
      try { await request('PUT', file, { body, headers }); } catch (e) { next = waiting.length; throw e; } // one failure stops the rest
    }
  }));
  console.log(`${waiting.length} picture(s) uploaded. Storage holds ${(total / 1e6).toFixed(1)} MB.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const at = process.argv.indexOf('--max');
  const max = at > 0 ? Number(process.argv[at + 1]) : MAX_UPLOADS;
  try {
    if (!hasStorage) throw new Error('the storage keys are not set');
    if (!Number.isInteger(max) || max < 0) throw new Error('--max needs a whole number');
    await upload(max);
  } catch (e) {
    console.error(`Pictures were not uploaded: ${e.message}`);
    process.exitCode = 1;
  }
}
