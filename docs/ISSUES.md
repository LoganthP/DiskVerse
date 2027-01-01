# Issue register

## 1.3.0

| Found | Corrected |
|---|---|
| Dashboard cards touched the panels below (a negative margin under text columns) | One grid for all cards; a test measures every distance at five window sizes |
| "scan of C::", "1715050 files", "1 files" | One way of writing counts and places |
| "Fastest growing folders" listed a folder and all its parents, adding the same growth up to five times | Each place once; growth inside the Recycle Bin is named as such |
| Folders had no cleanup actions, the inspector had an empty slot | Whole folders with their own checks; fixed order of actions |
| Selecting a parent and its child counted both | Counted and moved once, and said so |
| Totals and map still showed moved files until the next scan | The view, see ARCHITECTURE.md |
| A selection could point at something that had just been moved | Open folder, selection and history of places are checked again after each cleanup |
| The space bar on a list row ticked it and opened a preview | Only ticks |
| Menus near the lower edge were cut off | Placed by their real height; focus returns on Escape |
| Buttons inside list options are not reachable for screen readers; 17 px check boxes; two grey tones below 4.5:1 | Grids with rows, 25 px targets, corrected tones; checked by axe on every page in both themes |
| Removing index rows of a moved folder read the whole scan's index | One equality and one range per table |
| Adding to review threw away finished analyses | Only the planner's answer is renewed |

## 1.2.0

Found in two screen recordings of 1.1.0 on a Windows PC with a system drive and a 14.4 GB exFAT USB stick, and while testing the
corrections. "Reproduced" says how the fault was seen again here before or during the correction.

| # | Severity | Issue and steps | Root cause | Correction (files) | Verified by |
|---|---|---|---|---|---|
| 1 | Critical | Cleanup of four films on the USB stick failed again and again with `0x80004005`. Select files on a USB stick, review, move | Windows keeps no Recycle Bin on removable drives. DiskVerse asks for recycling only, so Windows refused. The review had promised "Restorable" without checking | Drive check before the review: drive type, policies, Recycle Bin settings, size limit (`recycle.rs`, `windows.rs`, `cleanup.rs`). No button to move when it cannot work; reasons, reveal and copy paths instead (`CleanupDialog.tsx`, `Planner.tsx`) | Engine tests, e2e, and a real ext4 volume whose top folder is not writable. The cause on the stick itself is inferred from Windows' rules and the error, not observed on it |
| 2 | Critical | A scan of one stick could be used for files on another stick with the same drive letter | Paths were rebuilt from the letter alone | Volume identity is compared before every file action (`engine.rs`) | `a_scan_of_another_drive_can_never_touch_files` |
| 3 | High | Sunburst rings came apart from labels and click targets after zooming to the side | The shader ignored the position of the rings | `modelViewMatrix` (`gpu.ts`) | Reproduced: the new pixel test fails with the old shader and passes with the new one |
| 4 | High | A click opened folders, so nothing could be selected, let go of, or compared in place | Selection and navigation were one state | Click selects, again lets go, double click opens (`store.ts`, `clicks.ts`, all maps, list) | unit and e2e |
| 5 | High | After a rescan a file that no longer existed stayed selected | Only the open folder was checked | All places are checked in the new scan in one step (`store.ts`, `Exists`) | unit and e2e |
| 6 | High | The 3D picture could shrink to a dot or leave the window | Loose limits, no centre | Exact framing from the scene, limits, zooming out returns to the middle (`rig.ts`, `stage.ts`) | unit and e2e |
| 7 | High | Failure report said "can be restored from the Recycle Bin" with nothing moved | Text did not depend on the result | Separate numbers for moved, not moved, deleted (never) and measured free space | e2e |
| 8 | Medium | Command Center cards stretched, the map was below the window; empty Planner and History cards | Cards filled the height | Cards end with their content, the map takes the rest (`CommandCenter.tsx`, `List.tsx`, `ui.tsx`) | e2e at four window sizes |
| 9 | Medium | Names of films all shortened to the same beginning | Cut at the end | Shared beginnings are dropped, long names shortened in the middle (`model.ts`) | unit |
| 10 | Medium | Many needle-thin slices | Every entry drew its own | Thin slices are summed, the total stays exact (`model.ts`) | unit |
| 11 | Medium | Lost graphics ended 3D for good | No recovery | One new context, view restored (`View3D.tsx`) | e2e with a forced loss |
| 12 | Medium | "Show in the older scan" selected nothing | Two changes at once | Found by the e2e suite during this work; the scan change is awaited (`TimeMachine.tsx`) | e2e |
| 13 | Medium | With a folder selected, the Galaxy could keep drawing at rest | Found during this work: two rules set the brightness of the same sphere | One rule (`stage.ts`) | e2e waits for rest |

## 1.1.0

Found by watching a recording of 1.0.0 on a real 475 GB Windows drive and by reproducing it at the same scale. Tests are in
`crates/core/tests/refinement.rs` (engine), `e2e/refinement.spec.ts` (e2e) and `tests/three.test.ts` (unit). All of them pass on Linux.

| # | Severity | Issue | Root cause | Correction (files) | Verified by |
|---|---|---|---|---|---|
| 1 | High | Inspector stayed empty for seconds at the drive root | It walked every folder to find five files | Index, best-first search (`index.rs`, `query.rs`, `engine.rs`) | Benchmark: 3,450 to 17 ms |
| 2 | High | Large Files blank for about 12 s | Full walk for totals; unoptimized engine in development builds | Index first, totals follow; engine optimized in dev (`LargeFiles.tsx`, `Cargo.toml`) | Benchmark; `quick_answers_say_when_they_are_partial` |
| 3 | High | Backups, virtual disks and Git objects suggested for deletion | Planner judged files one by one | Known units are explained instead (`managed.rs`, `planner.rs`, `Planner.tsx`) | `parts_of_a_backup_are_reported_as_one_unit`, e2e |
| 4 | High | File from 1980 called 47 years old | Placeholder dates were trusted | Date reliability (`dates.rs`) | `placeholder_dates_are_never_called_old` |
| 5 | High | Large Files described a folder selected elsewhere | One global selection | Each page passes its own (`Inspector.tsx`, `LargeFiles.tsx`) | e2e: each page keeps its own selection |
| 6 | Medium | Inspector cut off, sideways scrollbar | Grid column grew with long names | Bounded columns, wrapping (`Inspector.tsx`, `ui.tsx`) | e2e at three window sizes |
| 7 | Medium | Empty areas in Command Center and Settings | Fixed cards, full-height panels | New layouts (`CommandCenter.tsx`, `Settings.tsx`) | Screenshots at three sizes |
| 8 | Medium | Every message shown twice | Event listener registered twice in development | Start runs once (`store.ts`) | e2e: one message per event |
| 9 | Medium | Unexplained space blamed on restore points | Text stated a guess | Measured amount, cause unknown (`account.ts`) | unit: drive accounting |
| 10 | Medium | Clicking a change left Time Machine | Lists navigated at once | Change details panel (`TimeMachine.tsx`) | e2e: time machine |
| 11 | Low | Phone backups shown as "Other" | Files without extension | Classified as archives (`classify.rs`) | `parts_of_a_backup_are_reported_as_one_unit` |
| 12 | Low | Treemap wasted space on nested single folders, tiny labels | One header per level, fixed font | Merged headers, adaptive labels (`layout.ts`, `draw.ts`) | unit: draws a folder that holds only one folder as one |
| 13 | Low | Unclear "Deep" button, icons without tooltips | | Renamed, tooltips by default (`Universe.tsx`, `ui.tsx`) | e2e: every control has a name and something to do |

The control audit checks that each button, list row, field and resize handle on every page has a name and a handler. The main
workflows are then clicked through in the other scenarios; not every single button is pressed by a test.

Not confirmed: the installer, the real Recycle Bin and 3D speed on Windows hardware.
