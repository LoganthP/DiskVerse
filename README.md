# DiskVerse

**Understand every gigabyte.** DiskVerse is a native desktop app that maps where your storage goes, shows how it changes
between scans, finds byte-verified duplicates and helps you clean up without surprises. Everything stays on your computer.

**[Website](https://loganthp.github.io/DiskVerse/)** and **[download for Windows](https://github.com/LoganthP/DiskVerse/releases/latest)**

![3D Galaxy](docs/images/galaxy.png)

| | |
|---|---|
| **Understand** | Treemap, 3D sunburst and 3D galaxy views of one real scan, with a folder list and inspector that follow along |
| **Discover** | Storage Time Machine compares any two scans: added, removed, modified, moved, and honestly "not comparable" |
| **Optimize** | Duplicate Finder and Smart Cleanup Planner explain every candidate; files and folders go to the Recycle Bin, never straight to deletion |

![Storage Time Machine](docs/images/timemachine.png)

## Install

Windows 10 or 11, x64: download the installer from the [latest release](https://github.com/LoganthP/DiskVerse/releases/latest). It installs for your account only and needs no administrator
rights. The installer is **not code-signed**, so Windows SmartScreen may warn about an unknown publisher; compare its
SHA-256 with `SHA256SUMS.txt` before you continue. If the WebView2 runtime is missing (it ships with Windows 11), the
installer downloads it from Microsoft.

There are no macOS or Linux downloads yet. On Linux the app runs from source; macOS has not been tried. How a release is made:
[RELEASE.md](RELEASE.md).

## What it does

- **Scans** drives and folders with a Rust engine. Afterwards the largest of 2.27 million files are listed in about 17 ms
  ([benchmark](TESTING.md#performance)).
- **Accounts honestly.** Space on disk and file size are separate numbers. Folders that cannot be read are listed as
  unreadable, never shown as empty. Progress shows a percentage only when there is a real basis for one.
- **Remembers.** Each scan is an immutable snapshot. Unchanged folders are stored once, so history stays small.
- **Verifies.** Duplicates are matched by size, then content hash, then byte by byte.
- **Protects.** System and program folders cannot be selected. Every file is checked again right before it moves, and one
  copy of each duplicate always stays.
- **Moves whole folders safely.** A folder is read again right before it moves. If anything in it changed, it stays.
- **Keeps quiet.** No account, no telemetry, no uploads.

## Build from source

```
npm ci
npm run tauri dev      # run
npm run tauri build    # installer for this system
```

Prerequisites are in [DEVELOPMENT.md](DEVELOPMENT.md).

## Documentation

[Architecture](ARCHITECTURE.md) | [Development](DEVELOPMENT.md) | [Security](SECURITY.md) | [Testing](TESTING.md) |
[Release](RELEASE.md) | [Feature verification](docs/FEATURE_MATRIX.md) | [Issue register](docs/ISSUES.md) | [Controls](docs/CONTROLS.md) | [File categories](docs/CLASSIFICATION.md) |
[Storage accounting](docs/STORAGE_ACCOUNTING.md) | [Changelog](CHANGELOG.md)

MIT License
