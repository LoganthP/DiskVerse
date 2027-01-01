// The section of CHANGELOG.md for the current version, with what everyone downloading should know.
import { readFileSync } from 'node:fs';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const part = readFileSync('CHANGELOG.md', 'utf8').split(/^## /m).find((p) => p.startsWith(`${version}\n`));
if (!part) throw new Error(`CHANGELOG.md has no section for ${version}`);
console.log(`${part.slice(version.length).trim()}

## Install

Download \`DiskVerse_${version}_x64-setup.exe\` for Windows 10 or 11, 64-bit. It installs for your account only and needs no administrator rights.

The installer is not code-signed, so Windows SmartScreen may warn about an unknown publisher. Compare its SHA-256 with \`SHA256SUMS.txt\` before you continue:

\`\`\`powershell
Get-FileHash .\\DiskVerse_${version}_x64-setup.exe -Algorithm SHA256
\`\`\``);
