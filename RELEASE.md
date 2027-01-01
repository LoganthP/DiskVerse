# Releasing

1. Set the version in `package.json`, `package-lock.json` and `Cargo.toml` (`tauri.conf.json` reads `package.json`), and add a
   section to `CHANGELOG.md`. `node scripts/check-version.mjs` tells whether they agree.
2. Push to `main` and wait for CI. Before the very first push, set Settings, Pages, Source to **GitHub Actions**.
3. `git tag v1.3.0 && git push origin v1.3.0`

`.github/workflows/release.yml` does the rest and stops at the first failure, before anything is published:

| Step | What it proves |
|---|---|
| Version check | Tag, app and changelog name the same version |
| Format, Clippy, types, unit tests, `npm audit` | The source is clean |
| Engine tests on Windows | Real files and the real Recycle Bin |
| `tauri build --bundles nsis` | `DiskVerse_<version>_x64-setup.exe` |
| `scripts/verify-windows-installer.ps1` | Installs without administrator rights, starts, upgrades with history kept, and removes cleanly |
| Draft release | The uploaded files are downloaded again and compared with `SHA256SUMS.txt`, then the release is published |
| `pages.yml`, started on `main` | The website is rebuilt with `release.json`, tested, published and tested again |

## Website

`website/` is a separate static page. `scripts/release-manifest.mjs` writes `release.json` from the latest published release: it
downloads the installer, calculates the checksum and compares it with the published one. The page shows version, size, date and
checksum from that file only. Without it, the buttons lead to the list of releases and say so. The file is not in the repository.

After changing or deleting a release by hand, run the workflow "Website" so that the page shows it.

Pictures come from the real app: `node website/scripts/shots.mjs`, or the workflow "Pictures" for Windows.

## Signing status

The installer is unsigned until a certificate is added (`bundle.windows.signCommand` in `tauri.conf.json`). Do not call a package
signed unless `Get-AuthenticodeSignature` confirms it. The release workflow prints the status.

## Installer

NSIS, for the current user, no administrator rights. It offers the folder, a desktop shortcut and starting the app at the end.
The pictures are in `src-tauri/installer`, drawn by `website/scripts/installer-art.mjs`. Removing the app keeps the scan history
unless the box in the uninstaller is ticked.

## Verified updates

Off by default. To enable them:

1. `npm run tauri signer generate -- -w diskverse.key` and keep the private key out of the repository.
2. Add the public key as repository variable `UPDATE_PUBKEY`, and the private key and password as secrets
   `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
3. Add a step that writes `latest.json` to the release. It does not exist yet.

Losing the private key means existing installations can no longer update. If you turn updates on, change "This release has none"
in `website/src/sections/privacy.html`.
