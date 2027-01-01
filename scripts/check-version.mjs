// One version everywhere. package.json is the source; tauri.conf.json reads it from there.
import { readFileSync } from 'node:fs';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const cargo = /\[workspace\.package\][\s\S]*?\nversion = "([^"]+)"/.exec(readFileSync('Cargo.toml', 'utf8'))?.[1];
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).version;
const notes = new RegExp(`^## ${version.replaceAll('.', '\\.')}$`, 'm').test(readFileSync('CHANGELOG.md', 'utf8'));
const wrong = [cargo !== version && `Cargo.toml has ${cargo}`, lock !== version && `package-lock.json has ${lock}`, !notes && 'CHANGELOG.md has no section for it',
  process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== `v${version}` && `the tag is ${process.env.GITHUB_REF_NAME}`].filter(Boolean);
if (wrong.length) { console.error(`package.json has ${version}, but ${wrong.join(', ')}.`); process.exit(1); }
console.log(version);
