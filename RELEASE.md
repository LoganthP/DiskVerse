# Releasing

1. Update the version in `Cargo.toml`, `package.json` and `src-tauri/tauri.conf.json`, and add notes to `CHANGELOG.md`.
2. Make sure CI is green, then push a tag: `git tag v1.0.0 && git push origin v1.0.0`.
3. `.github/workflows/release.yml` builds Windows, macOS and Linux packages into a **draft** release with `SHA256SUMS.txt`.
4. Install each package on a clean machine, check the signature status, then publish.

## Signing status

Installers are unsigned until certificates are added. Do not describe a package as signed or notarized unless
`Get-AuthenticodeSignature` (Windows) or `spctl -a -vv` (macOS) confirms it.

- **macOS**: add the `APPLE_*` secrets named in the workflow.
- **Windows**: add a certificate and a `bundle.windows.signCommand` in `tauri.conf.json`.

## Verified updates

Off by default. To enable them:

1. `npm run tauri signer generate -- -w diskverse.key` and keep the private key out of the repository.
2. Add the public key as repository variable `UPDATE_PUBKEY`, and the private key and password as secrets
   `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

The workflow then signs update packages and compiles the address and key into the app. Losing the private key means existing
installations can no longer update.
