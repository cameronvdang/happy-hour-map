#!/usr/bin/env node
// Builds the static page for a host: checks the data, then copies app/ to dist/happy-hour/.
//   node tools/build.mjs                 -> dist/happy-hour/
//   node tools/build.mjs /path/to/public/happy-hour
// Refuses to build if the validator reports an error, so a broken record cannot be published by accident.
import { cpSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from './validate.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const app = join(root, 'app');
const out = resolve(process.argv[2] || join(root, 'dist', 'happy-hour'));

const data = JSON.parse(readFileSync(join(app, 'data', 'deals.json'), 'utf8'));
const { errors, warnings, summary } = validate(data);
for (const w of warnings) console.log(`warning  ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`ERROR    ${e}`);
  console.error(`\nNot built: ${errors.length} data errors.`);
  process.exit(1);
}

// Uber Eats data is for this computer only (docs/SCHEMA.md): it is never copied into a built site.
// So are picks a tool gathered from Reddit, until their owner decides they can be public.
const LOCAL_ONLY = new Set(['offers-ubereats.json', 'picks-reddit.json']);
mkdirSync(out, { recursive: true });
cpSync(app, out, { recursive: true, filter: (source) => !LOCAL_ONLY.has(basename(source)) });

const size = (dir) => readdirSync(dir).reduce((n, name) => {
  const s = statSync(join(dir, name));
  return n + (s.isDirectory() ? size(join(dir, name)) : s.size);
}, 0);
console.log(`\nBuilt ${out}`);
console.log(`${summary.venues} records, ${summary.deals} deal items, ${(size(out) / 1024).toFixed(0)} KB, ${warnings.length} warnings.`);
