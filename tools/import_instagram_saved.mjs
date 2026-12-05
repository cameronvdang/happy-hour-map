#!/usr/bin/env node
// Turns Instagram's own export of your saved posts into a picks file for the map.
//
//   node tools/import_instagram_saved.mjs <saved_posts.json> [--only @name,@other] [--out local/picks-saved.json]
//
// Where the file comes from: in Instagram, Settings > Accounts Center > Your information and permissions >
// Download your information, format JSON. The saved posts are in your_instagram_activity/saved/saved_posts.json.
// It is your own data, handed over by Instagram: nothing here logs in to or reads instagram.com.
//
// The export says who posted each saved post, its link and when you saved it. It does not say what the post is
// about, so every pick starts as "waiting for a place". Load the output under Following > Load a file, then
// place each one. The output goes in local/ (git-ignored): which posts you saved is yours to publish.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pacificParts } from '../app/logic.js';
import { savedPosts, savedToPicks } from './picks_rules.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback = null) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const input = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] || '').startsWith('--'));
if (!input) { console.error('usage: node tools/import_instagram_saved.mjs <saved_posts.json> [--only @a,@b] [--out file]'); process.exit(2); }

const p = pacificParts(Date.now());
const today = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
const posts = savedPosts(JSON.parse(readFileSync(input, 'utf8')));
const only = (option('--only', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const file = savedToPicks(posts, { today, only });
const out = resolve(option('--out', `${root}local/picks-saved.json`));

const perCreator = new Map();
for (const post of posts) perCreator.set(post.handle || '(unknown)', (perCreator.get(post.handle || '(unknown)') || 0) + 1);
console.log(`${posts.length} saved posts by ${perCreator.size} accounts.`);
for (const [handle, n] of [...perCreator].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(`${String(n).padStart(4)}  @${handle}`);
if (!posts.length) { console.error('\nNo saved posts found. Is this saved_posts.json from a JSON export?'); process.exit(1); }

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(file, null, 1)}\n`);
console.log(`\nWrote ${file.picks.length} picks waiting for a place${only.length ? ` (only ${only.join(', ')})` : ''} to ${out}.\nOpen the map, Following, Load a file.`);
