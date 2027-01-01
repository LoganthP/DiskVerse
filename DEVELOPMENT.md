# Development

## Prerequisites

- Rust stable and Node.js 22
- Windows: Microsoft C++ Build Tools and WebView2 (included in Windows 11)
- macOS: Xcode command line tools
- Linux: `libwebkit2gtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev patchelf`

## Commands

| Command | Purpose |
|---|---|
| `npm run tauri dev` | Run the app with live reload |
| `npm run tauri build` | Build the installer for this system |
| `cargo test -p diskverse-core -p diskverse-platform` | Engine tests on real files |
| `npm test` | Interface unit and component tests |
| `npm run build && cargo build --release -p diskverse-bridge && npm run e2e` | End-to-end tests |
| `cargo run --release -p diskverse-core --example bench -- --files 1000000` | Benchmark (`--path DIR` for a real folder) |
| `npm --prefix website ci`, then `npm --prefix website run dev` | The website with live reload |
| `npm --prefix website run build && npm --prefix website test` | Website build and its tests in a browser |
| `node scripts/check-version.mjs` | Check that every file names the same version |
| `npm run icons` | Redraw icons and installer art from `src/lib/brand.js` (needs `rsvg-convert` and ImageMagick) |

### Windows installer from Linux

```
rustup target add x86_64-pc-windows-gnu
sudo apt install g++-mingw-w64-x86-64 nsis
npm run tauri build -- --target x86_64-pc-windows-gnu --bundles nsis
```

## Adding a command

1. Add a variant to `Request` in `crates/core/src/api.rs` and handle it in `engine.rs`.
2. Mirror it in `Commands` in `src/lib/types.ts`.
3. Take a snapshot id and a path inside it, never a raw file path, for anything that touches files.
4. Add an engine test, then the interface, then an end-to-end test.

Snapshot flags in `crates/platform/src/lib.rs` and entries in `MIGRATIONS` are persisted: append, never renumber or edit.
Changing `Entry`, `DirRef` or `DirBlock` changes the stored format and needs a migration.
