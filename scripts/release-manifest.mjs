// Writes what the website says about the latest release, from the release itself.
//   GITHUB_REPOSITORY=owner/name node scripts/release-manifest.mjs website/public/release.json
// The installer is downloaded and its checksum calculated, then compared with the published
// SHA256SUMS.txt. Without a published release nothing is written, and the page links to the list.
import { createHash } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
const repo = process.env.GITHUB_REPOSITORY;
const target = process.argv[2];
if (!repo || !target) throw new Error('GITHUB_REPOSITORY and a target file are needed');
const headers = { 'user-agent': 'diskverse-website', accept: 'application/vnd.github+json', ...(process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {}) };
rmSync(target, { force: true });
const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers });
if (r.status === 404) { console.log('No published release yet.'); process.exit(0); }
if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
const release = await r.json();
const version = release.tag_name.replace(/^v/, '');
const file = `DiskVerse_${version}_x64-setup.exe`;
const asset = (name) => release.assets.find((a) => a.name === name) ?? (() => { throw new Error(`${release.tag_name} has no ${name}`); })();
const get = async (a) => { const x = await fetch(a.browser_download_url, { headers: { 'user-agent': 'diskverse-website' } }); if (!x.ok) throw new Error(`${a.name}: ${x.status}`); return Buffer.from(await x.arrayBuffer()); };
const exe = asset(file);
const bytes = await get(exe);
const sha256 = createHash('sha256').update(bytes).digest('hex');
if (bytes.length !== exe.size || bytes.subarray(0, 2).toString() !== 'MZ') throw new Error(`${file} is not a complete Windows program`);
if (!(await get(asset('SHA256SUMS.txt'))).toString().split('\n').some((l) => l.trim() === `${sha256}  ${file}`)) throw new Error(`The checksum of ${file} is not the published one`);
writeFileSync(target, `${JSON.stringify({ version, tag: release.tag_name, published: release.published_at, file, url: exe.browser_download_url, bytes: bytes.length, sha256, notes: release.html_url }, null, 2)}\n`);
console.log(`${file}, ${bytes.length} bytes, ${sha256}`);
