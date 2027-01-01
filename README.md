<div align="center">

<a href="https://loganthp.github.io/DiskVerse/"><img src="assets/banner.svg" alt="DiskVerse. Understand every gigabyte. The same files move between a galaxy of folders and a treemap." width="100%"/></a>

<br/>

<img src="assets/tagline.svg" alt="See where every gigabyte went. Treemap, sunburst and galaxy of one real scan. Duplicates compared byte by byte. Recycle Bin first. No account, no telemetry, no uploads." width="760"/>

<br/>

<img src="https://img.shields.io/badge/Tauri-2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white" alt="Tauri 2"/>
<img src="https://img.shields.io/badge/Rust-stable-000000?style=for-the-badge&logo=rust&logoColor=white" alt="Rust stable"/>
<img src="https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React 19"/>
<img src="https://img.shields.io/badge/TypeScript-7-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript 7"/>
<img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite 8"/>
<img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4"/>
<br/>
<img src="https://img.shields.io/badge/three.js-3D_maps-0D1634?style=for-the-badge&logo=threedotjs&logoColor=white" alt="three.js 3D maps"/>
<img src="https://img.shields.io/badge/SQLite-history-003B57?style=for-the-badge&logo=sqlite&logoColor=white" alt="SQLite history"/>
<img src="https://img.shields.io/badge/BLAKE3-hashing-5F7DFF?style=for-the-badge" alt="BLAKE3 hashing"/>
<img src="https://img.shields.io/badge/Zustand-state-8F7BFF?style=for-the-badge" alt="Zustand state"/>
<img src="https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white" alt="Vitest"/>
<img src="https://img.shields.io/badge/Playwright-2EAD33?style=for-the-badge" alt="Playwright"/>
<br/>
<img src="https://img.shields.io/badge/Windows-10_%2F_11_x64-0078D4?style=for-the-badge" alt="Windows 10 / 11, x64"/>
<img src="https://img.shields.io/badge/Linux-from_source-FCC624?style=for-the-badge&logo=linux&logoColor=black" alt="Linux from source"/>
<img src="https://img.shields.io/badge/macOS-untested-555555?style=for-the-badge&logo=apple&logoColor=white" alt="macOS untested"/>

[![CI](https://github.com/LoganthP/DiskVerse/actions/workflows/ci.yml/badge.svg)](https://github.com/LoganthP/DiskVerse/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/LoganthP/DiskVerse?color=ff9f55&label=release)](https://github.com/LoganthP/DiskVerse/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c3a6)](LICENSE)

[**🌐 Website**](https://loganthp.github.io/DiskVerse/) &nbsp;·&nbsp;
[**📦 Install**](#-install) &nbsp;·&nbsp;
[**✨ Features**](#-features) &nbsp;·&nbsp;
[**🏗️ Architecture**](#️-architecture) &nbsp;·&nbsp;
[**🧰 Tech stack**](#-tech-stack) &nbsp;·&nbsp;
[**⚡ Setup**](#-project-setup) &nbsp;·&nbsp;
[**🛠️ Troubleshooting**](#️-troubleshooting) &nbsp;·&nbsp;
[**📚 Docs**](#-documentation)

<br/>

<a href="https://github.com/LoganthP/DiskVerse/releases/latest"><img src="https://img.shields.io/badge/Download_for_Windows-FF9F55?style=for-the-badge" alt="Download for Windows"/></a>
<a href="https://loganthp.github.io/DiskVerse/"><img src="https://img.shields.io/badge/Visit_the_website-5F7DFF?style=for-the-badge" alt="Visit the website"/></a>

</div>

<img src="assets/divider.svg" width="100%" alt=""/>

## 📋 About

<img src="assets/mark.svg" align="right" width="128" alt="DiskVerse icon"/>

A drive fills up quietly. **DiskVerse** is a desktop app that scans it, draws it as a map you can walk through, and remembers every scan so you can see **what changed**.

When you want space back, it finds duplicates that are identical **byte for byte**, explains why each file is suggested, and moves only what you choose to the **Recycle Bin**.

> [!NOTE]
> **Everything stays on your computer.** There is no account, no telemetry and no upload. DiskVerse never asks for administrator rights, and it has no code that deletes files permanently.

<br clear="right"/>

<div align="center">
  <img src="assets/screenshots/universe.webp" alt="Storage Universe with the folder list, treemap and inspector" width="92%"/>
  <br/><sub>Storage Universe, showing a sample folder</sub>
</div>

<br/>

<div align="center">
  <img src="assets/journey.svg" alt="From scan to clean: Scan, Snapshot, Explore, Compare, Review, Recycle Bin" width="100%"/>
</div>

<img src="assets/divider.svg" width="100%" alt=""/>

## ✨ Features

<div align="center">
  <img src="assets/maps.svg" alt="Three maps of one scan: treemap, sunburst and galaxy" width="100%"/>
</div>

<table>
<tr>
<td width="33%" valign="top">

### 🗺️ Storage Universe
Treemap, 3D Sunburst and 3D Galaxy of the same scan. The folder list and inspector follow along, and the camera returns to where it was.

</td>
<td width="33%" valign="top">

### 🕰️ Storage Time Machine
Compare any two scans: added, removed, modified, moved. A folder that couldn't be read is called "not comparable", never "deleted".

</td>
<td width="33%" valign="top">

### 👯 Duplicate Finder
Matches by size, then content hash, then byte by byte. One copy always stays.

</td>
</tr>
<tr>
<td valign="top">

### 🧹 Smart Cleanup Planner
Every suggestion has a score and a reason. You review the list, and each item is checked again right before it moves.

</td>
<td valign="top">

### 📦 Large Files
The biggest files of a drive, with filters for kind, folder and extension. Select several and act on them together.

</td>
<td valign="top">

### 💡 Intelligence
What holds the most space, what grows fastest, and how old your files are. Export a PDF or CSV report.

</td>
</tr>
<tr>
<td valign="top">

### ↔️ Compare folders
Put any two folders or drives side by side and see what is missing or different.

</td>
<td valign="top">

### 👁️ Local previews
Look at pictures, text, sound and film before you decide. Files are read only when you ask.

</td>
<td valign="top">

### ♿ Keyboard and themes
Work without a mouse, in light or dark. Lists are usable with a screen reader.

</td>
</tr>
</table>

### 🕰️ See what changed

<div align="center">
  <img src="assets/time-machine.svg" alt="Folders growing over six sample scans, with the five kinds of change: added, removed, modified, moved or renamed, not comparable" width="100%"/>
</div>

### 🖼️ Gallery

<table>
<tr>
<td align="center"><img src="assets/screenshots/center.webp" alt="Command Center"/><br/><sub><b>Command Center</b></sub></td>
<td align="center"><img src="assets/screenshots/galaxy.webp" alt="3D Galaxy"/><br/><sub><b>3D Galaxy</b></sub></td>
</tr>
<tr>
<td align="center"><img src="assets/screenshots/sunburst.webp" alt="3D Sunburst"/><br/><sub><b>3D Sunburst</b></sub></td>
<td align="center"><img src="assets/screenshots/time-machine.webp" alt="Storage Time Machine"/><br/><sub><b>Storage Time Machine</b></sub></td>
</tr>
<tr>
<td align="center"><img src="assets/screenshots/duplicates.webp" alt="Duplicate Finder"/><br/><sub><b>Duplicate Finder</b></sub></td>
<td align="center"><img src="assets/screenshots/planner.webp" alt="Smart Cleanup Planner"/><br/><sub><b>Smart Cleanup Planner</b></sub></td>
</tr>
</table>

<details>
<summary><b>More screenshots</b></summary>
<br/>
<table>
<tr>
<td align="center"><img src="assets/screenshots/large.webp" alt="Large Files with two files selected"/><br/><sub><b>Large Files</b></sub></td>
<td align="center"><img src="assets/screenshots/intelligence.webp" alt="Intelligence"/><br/><sub><b>Intelligence</b></sub></td>
</tr>
<tr>
<td align="center"><img src="assets/screenshots/compare.webp" alt="Compare folders"/><br/><sub><b>Compare folders</b></sub></td>
<td></td>
</tr>
</table>
</details>

<sub>The pictures show a sample folder in the Linux build, which says "Trash". On Windows the same buttons say "Recycle Bin".</sub>

<img src="assets/divider.svg" width="100%" alt=""/>

## 📦 Install

| System | How | What has been tested |
| :--- | :--- | :--- |
| **Windows 10 / 11**, x64 | [Installer from the latest release](https://github.com/LoganthP/DiskVerse/releases/latest) | Engine tests under Wine. See [TESTING.md](TESTING.md) for what is still open on real Windows |
| **Linux** | [Build from source](#-project-setup) | The engine, the interface and the running app |
| **macOS** | [Build from source](#-project-setup) | Not tried yet |

**Windows**

1. Download `DiskVerse_<version>_x64-setup.exe` and run it. It installs for your account only, without administrator rights.
2. The installer isn't code-signed yet, so SmartScreen may warn you. Compare the checksum first, then choose **More info** and **Run anyway**.
3. Open DiskVerse, choose a drive or folder and press **Start scan**.

Check the download in PowerShell against `SHA256SUMS.txt` from the same release:

```powershell
Get-FileHash .\DiskVerse_*_x64-setup.exe -Algorithm SHA256
```

### ⌨️ Shortcuts

<table>
<tr>
<td valign="top">

| Keys | Action |
| :--- | :--- |
| `Ctrl K` | Search, or go to a pasted path |
| `Ctrl N` | Scan storage |
| `F5` | Scan the current location again |
| `Ctrl 1` to `0` | Switch section |
| `Alt ←` · `Alt →` | Back and forward |
| `Alt ↑` | Parent folder |
| `?` | Show every shortcut |

</td>
<td valign="top">

| Keys | Action |
| :--- | :--- |
| `Enter` · `Space` | Open a folder · preview a file |
| `Ctrl` + click | Select several items |
| `Delete` | Add the selection to the review |
| `+` · `−` · `0` | Zoom the map · reset |
| `O` · `P` · `T` | Turn · move · view from above in 3D |
| `F` · `F11` | Focus mode · full screen |
| `Esc` | Let go of the selection |

</td>
</tr>
</table>

<img src="assets/divider.svg" width="100%" alt=""/>

## 🏗️ Architecture

A small **Tauri 2** shell holds the window. All real work happens in a **Rust engine**, and the React interface reaches it through one typed command. The interface has no file, shell or HTTP access of its own.

```mermaid
flowchart TB
    subgraph UI["React interface · src/"]
        V["Views"]
        M["Treemap and 3D maps"]
    end

    IPC["Tauri shell · src-tauri/<br/>one typed command, one event stream"]

    subgraph CORE["Rust engine · crates/core/"]
        SC["Scanner"]
        QU["Insights<br/>and search"]
        TM["Time<br/>Machine"]
        DU["Duplicates"]
        CL["Cleanup"]
    end

    OS["File system<br/>crates/platform/"]
    DB[("SQLite<br/>snapshots, index")]
    BIN["Recycle Bin"]

    V & M <--> IPC
    IPC --> SC & QU & TM & DU & CL
    SC --> OS
    SC & QU & TM & DU --> DB
    CL -->|"after your review"| BIN

    classDef ui fill:#DDE6FF,stroke:#5F7DFF,color:#0D1634
    classDef shell fill:#FFE6D1,stroke:#FF9F55,color:#0D1634
    classDef core fill:#D3F5EE,stroke:#22C3A6,color:#0D1634
    classDef os fill:#E8E2FF,stroke:#8F7BFF,color:#0D1634
    class V,M ui
    class IPC shell
    class SC,QU,DU,TM,CL core
    class OS,BIN,DB os
    style UI fill:transparent,stroke:#5F7DFF
    style CORE fill:transparent,stroke:#22C3A6
```

### 🔍 What happens during a scan

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant A as Interface
    participant E as Engine
    participant F as File system
    participant D as SQLite

    U->>A: Choose a drive and start
    A->>E: Scan
    par Several workers at once
        E->>F: List a folder (names, sizes, dates)
        F-->>E: Entries, or "access denied"
        E->>D: Store the finished folder block
    end
    E-->>A: Live progress
    Note over E,F: Files are not opened
    E->>D: Write the root in one transaction
    E-->>A: Snapshot is ready
    A-->>U: Map, lists and insights
```

### 🧬 Why many scans stay small

A snapshot is a **Merkle tree**: every folder is a block named by its own BLAKE3 hash. An unchanged folder has the same hash, so the next scan points to the block that is already there. Comparing two scans skips everything they share.

```mermaid
flowchart TB
    R1(["Monday's scan"]) --> A1["Videos · a41f"]
    R1 --> B["Pictures · 7c02"]
    R1 --> C["Projects · e93d"]
    R2(["Friday's scan"]) --> A2["Videos · 58be"]
    R2 --> B
    R2 --> C
    A2 --> N["New film"]
    A1 --> K["2025 · 1d77"]
    A2 --> K

    classDef root fill:#DDE6FF,stroke:#5F7DFF,color:#0D1634
    classDef same fill:#D3F5EE,stroke:#22C3A6,color:#0D1634
    classDef diff fill:#FFE6D1,stroke:#FF9F55,color:#0D1634
    class R1,R2 root
    class B,C,K same
    class A1,A2,N diff
```

<sub>Green blocks are stored once and used by both scans. The hashes are made up for the example.</sub>

### 👯 How a duplicate is proven

```mermaid
flowchart LR
    F(["Files of a scan"]) --> S{"Same size?"}
    S -->|"yes"| H{"Same BLAKE3<br/>content hash?"}
    H -->|"yes"| B{"Identical<br/>byte by byte?"}
    B -->|"yes"| G["Duplicate group<br/>one copy is suggested to keep"]
    S -->|"no"| X["Not a duplicate"]
    H -->|"no"| X
    B -->|"no"| X

    classDef ask fill:#DDE6FF,stroke:#5F7DFF,color:#0D1634
    classDef ok fill:#D3F5EE,stroke:#22C3A6,color:#0D1634
    classDef no fill:#E8E2FF,stroke:#8F7BFF,color:#0D1634
    class F,S,H,B ask
    class G ok
    class X no
```

More detail is in [ARCHITECTURE.md](ARCHITECTURE.md).

<img src="assets/divider.svg" width="100%" alt=""/>

## 🛡️ Safe cleanup

<div align="center">
  <img src="assets/safety.svg" alt="Five checks before anything moves: protected places are refused, still inside the scanned folder, nothing changed since you looked, of duplicates one copy stays, the drive has a Recycle Bin. If one fails, it stays." width="100%"/>
</div>

```mermaid
flowchart TD
    A(["You select files or folders"]) --> B["Added to the review<br/>nothing has moved yet"]
    B --> C["DiskVerse checks each one on disk"]
    C --> D{"You confirm?"}
    D -->|"no"| K["Everything stays"]
    D -->|"yes"| E{"Checked again:<br/>unchanged and allowed?"}
    E -->|"no"| S["This item stays<br/>and you see why"]
    E -->|"yes"| F{"Recycle Bin<br/>accepts it?"}
    F -->|"no"| S
    F -->|"yes"| G["Moved, and the result is recorded"]
    G --> R(["You can restore it until<br/>you empty the bin"])

    classDef step fill:#DDE6FF,stroke:#5F7DFF,color:#0D1634
    classDef ok fill:#D3F5EE,stroke:#22C3A6,color:#0D1634
    classDef stop fill:#FFE6D1,stroke:#FF9F55,color:#0D1634
    class A,B,C,D,E,F step
    class G,R ok
    class K,S stop
```

| What | How |
| :--- | :--- |
| **Permanent deletion** | Not in the code. If the Recycle Bin can't take an item, the item stays |
| **System and program folders** | Refused by the engine, not just hidden in the interface |
| **Whole folders** | Every path, size and date inside is compared before the move. If anything changed, the folder stays |
| **Links and junctions** | Listed, never followed |
| **Administrator rights** | Never requested. Folders you can't open are listed as unreadable |
| **Network** | Not used. An update check exists only in builds that set an update address, and you start it yourself |
| **Your scan history** | Stored in a folder of your account. It is not encrypted |

> [!IMPORTANT]
> A suggestion is not a verdict. A large or old file can still matter, so look at each item before you confirm. Most USB sticks have no Recycle Bin, and DiskVerse leaves their files alone.

The full list of risks and measures is in [SECURITY.md](SECURITY.md).

<img src="assets/divider.svg" width="100%" alt=""/>

## 🧰 Tech stack

| Layer | Technology | Why it is here |
| :--- | :--- | :--- |
| **Desktop shell** | ![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white) | Native window with a small, fixed set of permissions |
| **Engine** | ![Rust](https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white) `crossbeam-channel` · `parking_lot` | Parallel scanning, analysis and cleanup |
| **Windows access** | `windows-sys` | One call per folder returns names, sizes and dates |
| **Storage** | ![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white) `rusqlite` · `postcard` · `lz4_flex` | Compressed snapshots and the file index |
| **Hashing** | `blake3` | Snapshot blocks and duplicate detection |
| **Recycle Bin and watching** | `trash` · `notify` | Moves files to the system's bin and notices changes |
| **Reports** | `pdf-writer` · `subsetter` | PDF reports with embedded fonts |
| **Interface** | ![React 19](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB) ![TypeScript 7](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white) | Typed front end |
| **Maps** | ![three.js](https://img.shields.io/badge/three.js-000000?logo=threedotjs&logoColor=white) `d3-hierarchy` · Canvas | 3D Galaxy and Sunburst, flat treemap |
| **Styling and motion** | ![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white) `motion` · `lucide-react` · Geist | Design tokens, transitions, icons and type |
| **State and long lists** | `zustand` · `@tanstack/react-virtual` | One shared state, lists with thousands of rows |
| **Build** | ![Vite 8](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white) NSIS | Interface bundle and Windows installer |
| **Testing** | ![Vitest](https://img.shields.io/badge/Vitest-6E9F18?logo=vitest&logoColor=white) Playwright · axe · Rust tests | Interface, accessibility and engine on real files |
| **CI/CD** | ![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-2088FF?logo=githubactions&logoColor=white) | Checks, tested installer, release and website |
| **Website** | TypeScript · three.js · Vite | Static page in `website/` |

### ⚡ Measured speed

Version 1.3.0 with **2.27 million files in 795,000 folders**. Release build on Linux, 2 virtual CPUs, warm disk cache.

| Task | Time |
| :--- | :--- |
| First scan | 49.6 s |
| Inspector for the whole drive | 17 ms |
| Large Files, top 100 | 17 ms |
| Name search, first results | 18 ms |
| Name search, every file | 2.5 s |
| Peak memory of the engine | 71 MB |

Your times depend on the drive. There are no Windows figures yet. The method is in [TESTING.md](TESTING.md#performance).

<img src="assets/divider.svg" width="100%" alt=""/>

## ⚡ Project setup

### 1. Install the prerequisites

| Tool | Version | Needed for |
| :--- | :--- | :--- |
| [Git](https://git-scm.com) | any recent | Getting the code |
| [Node.js](https://nodejs.org) | 22 | The interface |
| [Rust](https://rustup.rs) | stable | The engine and desktop shell |
| C++ Build Tools (Windows) | Visual Studio 2022 | Microsoft's linker and the bundled SQLite |
| WebView2 (Windows) | any | Shows the interface. Included in Windows 11 |

<details open>
<summary><b>🪟 Windows (PowerShell)</b></summary>

```powershell
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install Rustlang.Rustup
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

The build tools take several GB. **Open a new terminal afterwards** so the new programs are found.
</details>

<details>
<summary><b>🐧 Debian and Ubuntu</b></summary>

```bash
sudo apt update
sudo apt install git curl build-essential pkg-config libwebkit2gtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev patchelf
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Install Node.js 22 from [nodejs.org](https://nodejs.org) or your version manager.
</details>

<details>
<summary><b>🍎 macOS (untested)</b></summary>

```bash
xcode-select --install
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Install Node.js 22 from [nodejs.org](https://nodejs.org). Reports are welcome.
</details>

### 2. Get the code and run it

```bash
git clone https://github.com/LoganthP/DiskVerse.git
cd DiskVerse
npm ci
npm run tauri dev
```

The first start compiles every Rust dependency and takes several minutes. Later starts are much faster.

### 3. Make an installer

```bash
npm run tauri build
```

On Windows, the installer appears in `target/release/bundle/nsis/`.

### 📜 Everyday commands

| Command | What it does |
| :--- | :--- |
| `npm run tauri dev` | Run the app with live reload |
| `npm run tauri build` | Build the app and its installer |
| `npm run typecheck` | Check the types |
| `npm test` | Interface tests |
| `cargo test -p diskverse-core -p diskverse-platform` | Engine tests on real files |
| `cargo clippy --all-targets -- -D warnings` | Rust lints |
| `cargo run --release -p diskverse-core --example bench -- --files 1000000` | Benchmark |
| `node scripts/check-version.mjs` | Check that all files name the same version |

**End-to-end tests** drive the interface with the real engine in a browser:

```bash
npx playwright install chromium
npm run build
cargo build --release -p diskverse-bridge
npm run e2e
```

### 🌐 The website

```bash
cd website
npm ci
npm run dev
```

`npm run build` writes the finished page to `website/dist`. The version, size and checksum on the page come from the latest GitHub release.

### 🚀 Making a release

```mermaid
flowchart LR
    T(["Push a tag"]) --> C["Test on<br/>Windows"] --> I["Build and try<br/>the installer"] --> D["Compare<br/>checksums"] --> P["Publish"] --> W(["Update the<br/>website"])

    classDef step fill:#DDE6FF,stroke:#5F7DFF,color:#0D1634
    classDef ok fill:#D3F5EE,stroke:#22C3A6,color:#0D1634
    class T,C,I,D step
    class P,W ok
```

If a step fails, nothing is published.

The steps and the one-time Pages setting are in [RELEASE.md](RELEASE.md).

<img src="assets/divider.svg" width="100%" alt=""/>

## 🧪 Testing

| Check | Result for 1.3.0 |
| :--- | :--- |
| Engine tests on Linux | 124 of 124 |
| The same engine as Windows binaries under Wine | 113 of 113 (the others are for Unix) |
| Interface tests | 47 of 47 |
| App end to end, including axe accessibility checks | 51 of 52 in the full run. The last test had a timing fault, was corrected and then passed 8 of 8 repeats |
| Website | 24 of 24 |

The installer and the Recycle Bin on a real Windows PC are still to be confirmed. [TESTING.md](TESTING.md) lists everything that is covered and everything that isn't.

<img src="assets/divider.svg" width="100%" alt=""/>

## 📁 Project structure

```text
DiskVerse/
├── src/                     React interface
│   ├── views/               One file per section
│   ├── components/          Lists, inspector, dialogs, shell
│   ├── viz/                 Treemap, timeline and 3D maps
│   └── lib/                 Store, types, formatting
├── src-tauri/               Desktop shell, permissions, installer artwork
├── crates/
│   ├── core/                Engine: scanner, snapshots, duplicates, cleanup
│   ├── platform/            Native file system access
│   └── bridge/              Connects the engine to browser tests, never shipped
├── website/                 The landing page and its tests
├── e2e/ · tests/            End-to-end and interface tests
├── scripts/                 Icons, version check, release files, installer check
├── assets/                  Images for this page
├── docs/                    Controls, categories, storage accounting, issues
└── .github/workflows/       CI, release, website, pictures
```

<img src="assets/divider.svg" width="100%" alt=""/>

## 🛠️ Troubleshooting

<details>
<summary><b>❌ <code>linker `link.exe` not found</code></b></summary>

The C++ Build Tools are missing or didn't finish installing. Run the first `winget` command [above](#1-install-the-prerequisites), then open a new terminal. VS Code doesn't include the linker.
</details>

<details>
<summary><b>❌ <code>Failed to resolve import</code> or another missing package</b></summary>

Your `node_modules` is older than the code. Stop the app, run `npm ci`, then start it again.
</details>

<details>
<summary><b>❌ <code>webkit2gtk-4.1</code> not found on Linux</b></summary>

Install the packages from the [Debian and Ubuntu step](#1-install-the-prerequisites). Older distributions only have version 4.0, which Tauri 2 can't use.
</details>

<details>
<summary><b>🔒 Some folders are marked unreadable</b></summary>

Your account has no access to them. DiskVerse doesn't ask for administrator rights. It lists them, so the total stays honest.
</details>

<details>
<summary><b>📏 The total differs from what Windows shows for the drive</b></summary>

Unreadable folders, system data and hard links account for most of the difference. [Storage accounting](docs/STORAGE_ACCOUNTING.md) explains how each size is counted.
</details>

<details>
<summary><b>🗑️ A file can't be moved to the Recycle Bin</b></summary>

The drive may have no Recycle Bin, as with most USB sticks, or the item changed after you reviewed it. DiskVerse says which one it is and leaves the item in place.
</details>

<details>
<summary><b>🐢 3D is slow</b></summary>

DiskVerse lowers the 3D resolution and then switches to the flat maps by itself. You can also stay with the treemap or turn off 3D in the toolbar.
</details>

### ⚠️ Known limitations

- The installer isn't code-signed, so Windows may show a warning.
- Most testing was on Linux. The manual Windows checks are listed in [TESTING.md](TESTING.md#before-announcing-a-windows-release), and macOS hasn't been tried.
- The file index covers files of 1 MB or more. Smaller files need a full search.
- There is no preview for PDF and Office files.

<img src="assets/divider.svg" width="100%" alt=""/>

## 📚 Documentation

| Topic | Where |
| :--- | :--- |
| How it is built | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Working on the code | [DEVELOPMENT.md](DEVELOPMENT.md) |
| Security and privacy | [SECURITY.md](SECURITY.md) |
| Tests and measurements | [TESTING.md](TESTING.md) |
| Making a release | [RELEASE.md](RELEASE.md) |
| Every control | [docs/CONTROLS.md](docs/CONTROLS.md) |
| File categories | [docs/CLASSIFICATION.md](docs/CLASSIFICATION.md) |
| How sizes are counted | [docs/STORAGE_ACCOUNTING.md](docs/STORAGE_ACCOUNTING.md) |
| What is verified where | [docs/FEATURE_MATRIX.md](docs/FEATURE_MATRIX.md) |
| Known issues | [docs/ISSUES.md](docs/ISSUES.md) |
| Release notes | [CHANGELOG.md](CHANGELOG.md) |

## 🤝 Contributing

Issues and pull requests are welcome.

1. Fork the repo and create a branch.
2. Run the [everyday checks](#-everyday-commands) before opening a pull request.
3. For a bug, include your system, the DiskVerse version and the steps. Leave out private file names and paths.

Please report security problems privately, as described in [SECURITY.md](SECURITY.md#reporting).

## 📄 License

[MIT](LICENSE) © Loganth P

<div align="center">

<img src="assets/divider.svg" width="100%" alt=""/>

<br/>

<img src="assets/mark.svg" width="60" alt="DiskVerse icon"/>

**DiskVerse** · Understand every gigabyte.

Made by [Loganth P](https://github.com/LoganthP)

<sub>If DiskVerse helped you find a lost gigabyte, a ⭐ on the repo is much appreciated.</sub>

</div>
