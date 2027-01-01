# Feature verification matrix

**Verified** means a test or a run on real files proved it on Linux; the Windows column says what is proven for Windows.
"Wine" means the Windows binary passed the same test under Wine. "Open" means nobody has confirmed it yet.

| Feature | Engine | Interface | Tests | Status | Windows | Known limitations |
|---|---|---|---|---|---|---|
| Drive discovery | `platform` | Command Center | platform unit, e2e | Verified | Wine (basic) | Bus type, labels and network drives open on real hardware |
| Folder and drive scanning | `scanner` | Scan dialog, activity bar | 23 scanning tests | Verified | Wine | |
| External drives | `platform`, `scanner` | same | mount-independent logic only | Partly | Open | Needs a physical drive |
| Pause, resume, cancel | `scanner` | Activity bar | engine, e2e | Verified | Wine | Pauses between folders |
| Permission transparency | `scanner` | Inspector, History | engine | Verified | Open | Wine does not enforce permissions the same way |
| Both size measures | `platform` | everywhere | engine | Verified | Wine; compressed and cloud files open | Estimated on filesystems without a fast query |
| Treemap, sunburst, galaxy | `query::tree` | `src/viz` | layout unit, e2e | Verified | Open in WebView2 | About 2,600 items drawn; the rest is summed |
| 3D Galaxy and Sunburst, camera | `query::tree` | `src/viz/three` | packing, camera and model unit, e2e | Verified with software WebGL | Open in WebView2 | Frame rate on real graphics cards not measured |
| File index | `index` | Large Files, Planner, Intelligence | engine | Verified | Wine | Files of 1 MB or more; smaller ones need a full search |
| Date reliability | `dates` | Inspector, Planner | unit, engine | Verified | Wine | |
| Storage of other programs | `managed` | Planner | unit, engine, e2e | Verified | Wine | Fixed list of known places |
| Distribution charts, trends | `analytics` | Intelligence | engine, e2e | Verified | Wine | |
| Verified shared content | `engine` | Compare page | engine, e2e | Verified | Wine | Content needs a duplicate search |
| PDF and CSV reports | `report` | Report dialog | engine, e2e | Verified | Wine | PDF font covers Latin and Cyrillic; other scripts show "?", the CSV is complete |
| Performance page | `metrics` | Settings | engine, e2e | Verified | Open | Memory excludes the web view |
| Folder Deep Exploration | `query` | Storage Universe | store unit, e2e | Verified | Open in WebView2 | |
| Inspector | `engine::inspect` | `Inspector` | e2e | Verified | Open in WebView2 | |
| Command palette, shortcuts | `query::files` | `Palette` | unit, e2e | Verified | Open in WebView2 | |
| Compare folders and drives | `timemachine::compare` | Compare page | engine, e2e | Verified | Open | Contents are only verified within one scan |
| Recycle Bin check | `platform::recycle` | Review dialog, Planner | unit, engine, e2e, real Linux volume | Verified on Linux | **Open** | Windows rules tested as logic, not on a real stick |
| Drive connected, removed, exchanged | `engine`, `platform` | everywhere | engine, real Linux volume | Verified on Linux | **Open** | |
| File preview | `preview` | Preview dialog | unit, engine, e2e, native Linux | Pictures and text verified; sound and film not played in a test | **Open** | No PDF or Office preview; codecs depend on the system |
| Path finder | `engine::locate` | Search | engine, e2e | Verified | Open | |
| Age of files | `ages` | Intelligence | unit, engine, e2e | Verified | Open | Files of 1 MB or more |
| Full screen, focus mode | | Storage Universe | e2e | Verified in the browser | Open | |
| Large files | `query::files` | Large Files | engine, e2e | Verified | Wine | List shows up to 5,000 |
| Duplicate detection | `duplicates` | Duplicate Finder | engine, e2e | Verified | Wine | Online-only files are skipped |
| Insights | `insights` | Intelligence | engine | Verified | Wine | |
| Snapshots | `db`, `model` | History, Time Machine | engine, e2e | Verified | Wine | |
| Snapshot comparison | `timemachine` | Time Machine | 10 history tests, e2e | Verified | Wine | Lists show the largest 1,000 per kind; totals are exact |
| Incomplete scans are not deletions | `timemachine` | Not comparable | engine | Verified | Wine | |
| Growth timeline, map, ranking, answers | `timemachine` | Time Machine | unit, e2e | Verified | Open in WebView2 | |
| Cleanup planner and scoring | `planner` | Planner | engine, e2e | Verified | Wine | List shows the best 2,000 |
| Protection rules | `safety` | everywhere | engine, e2e | Verified | Wine | |
| Move to trash | `cleanup` | Review dialog | engine, e2e | Verified | **Open**: refusal proven, Recycle Bin itself not | Whole folders cannot be moved |
| Cleanup history and retry | `cleanup` | Planner, History | engine, e2e | Verified | Wine | |
| Folder monitoring | `monitor` | Settings | engine | Verified | Wine | Automatic rescan timing not tested end to end |
| Export | `export` | History | engine, e2e | Verified | Wine | |
| Settings | `settings` | Settings | engine, e2e | Verified | Wine | |
| Notifications | shell | Settings | none | Open | Open | |
| In-app updates | `updates.rs` | Settings | none | Open | Open | Off until a signing key is configured |
| Windows installer | NSIS | | archive test | Built | **Open** | Unsigned |
| macOS package | workflow | | none | Open | n/a | Unsigned |
| Linux package | workflow | | app ran unpackaged | Open | n/a | |

## Acceptance criteria not fully met yet

- **12. External drives can be scanned**: the code path is the same as for other drives, but no physical drive was tested.
- **18 and 19. Windows installation**: the installer is built and intact, but has not been run on Windows.
- **9. Trash on Windows**: needs one confirmation with the real Recycle Bin.

The manual steps are listed in [TESTING.md](../TESTING.md#before-announcing-a-windows-release).
