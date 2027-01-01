# Testing

## Results for 1.3.0 (1 January 2027)

| Suite | Where it ran | Result |
|---|---|---|
| Engine and platform: 124 tests on real files | Ubuntu 24.04 arm64, unprivileged user | 124 passed |
| The same as Windows x64 binaries | Wine on x64 Linux | 113 passed (the others are for Unix). Wine has no Recycle Bin and reports no creation dates, so the actual move to the bin is not proven there |
| Interface: 47 unit and component tests | jsdom | 47 passed |
| End-to-end: 52 scenarios, interface + real engine + real files | Chromium on Linux, software WebGL | 51 passed in the full run; one pressed a key before the map was ready. The test was corrected and passed 8 of 8 repeats |
| Accessibility: axe on ten pages in both themes, cleanup with the keyboard alone | part of the end-to-end suite | No violations |
| Spacing: measured gaps between cards at five window sizes | part of the end-to-end suite | Equal |
| Website: 24 scenarios (sizes from 320 px, keyboard, reduced motion, no WebGL, release data missing or damaged, axe) | Chromium on Linux | 24 passed. One more runs only against the published site |
| Native app: start, first steps, scan of a folder | Linux (WebKitGTK) | Worked |
| Lint: rustfmt, Clippy with warnings as errors, TypeScript strict | Linux | Clean |
| Known vulnerabilities: `npm audit`, app and website | | None |
| Windows installer | Built on Linux | **Not yet run on real Windows** |
| Recycle Bin on real Windows, files and folders | The release workflow tests it | **Not confirmed** |
| Recycle Bin check on a real USB stick | | **Not confirmed** |
| 3D frame rate on a real graphics card, app and website | | **Not measured** |
| GitHub Actions workflows, published website | | **Not run** |
| macOS | | **Not run** |

## Before announcing a Windows release

These need a real Windows PC:

1. Run the installer, choose a folder, tick the desktop shortcut, start the app.
2. Scan `C:\` and compare the total with the used space of the drive.
3. Plug in a USB drive, scan it, unplug it during a second scan.
4. On a USB stick, review a file for cleanup: DiskVerse must say that there is no Recycle Bin and leave the file.
   Also try the preview of a picture and a film, 3D, and full screen.
5. Review a test folder, move it, and restore it from the Recycle Bin.
6. Put two copies of a file in a test folder, find them, move one, restore it from the Recycle Bin.
7. Uninstall and check that the shortcuts are gone.

CI also runs the engine tests on `windows-latest`, including the real Recycle Bin.

## Running

See the command table in [DEVELOPMENT.md](DEVELOPMENT.md). Permission tests need a normal user: as root they skip locally and
fail when `CI` is set. The end-to-end suite uses `PLAYWRIGHT_CHROMIUM` if you want a specific browser binary.

## Filesystem cases

| Case | Test |
|---|---|
| Empty, nested, zero-byte, Unicode | `empty_nested_zero_byte_and_unicode` |
| Paths over 260 characters | `paths_longer_than_260_characters` |
| Hidden files | `hidden_files_are_included` |
| Permission denied | `permission_denied_is_reported_not_shown_as_empty`, `permission_loss_is_not_deletion` |
| Symbolic links, junctions | `symlinks_are_listed_but_never_followed`, `junctions_are_not_followed` |
| Hard links, sparse files | `hard_links_are_counted_once_in_unique_usage`, `sparse_files_show_both_sizes` |
| Undecodable names | `undecodable_names_survive_and_are_flagged` |
| Files changing during a scan | `files_changing_during_the_scan_leave_consistent_totals` |
| Drive removed during a scan | `a_drive_that_disappears_is_detected` (the root is removed mid-scan) |
| Cancelled and interrupted scans | `a_cancelled_scan_leaves_no_snapshot_and_no_orphans`, `an_interrupted_scan_is_marked_on_restart` |
| Size aggregation | `totals_match_an_independent_count`, `tree_areas_always_add_up` |
| Duplicates | `duplicates_are_verified_by_content`, `hard_links_are_not_duplicates`, `files_edited_after_the_scan_are_not_reported` |
| Cleanup safety | all tests in `crates/core/tests/cleanup.rs` |
| Whole folders: changed contents, overlap, protected places, links, cancelling | all tests in `crates/core/tests/folders.rs` |

## Performance

`bench --files 2270000`, release build, 2 virtual CPUs, warm disk cache: 2.27 million files in 795,000 folders, close to a real
system drive. "Before" is version 1.0.0 on the same kind of generated tree.

| Measure | 1.0.0 | 1.1.0 | 1.2.0 | 1.3.0 |
|---|---|---|---|---|
| Inspector for the whole drive | 3,450 ms | 17 ms | 18 ms | 17 ms |
| Large Files, top 100 | 3,466 ms | 16 ms | 16 ms | 17 ms |
| Large Files, videos only: first rows | 3,429 ms | 17 ms | 16 ms | 15 ms |
| Large Files, videos only: exact totals | 3,429 ms | 2,737 ms | 2,754 ms | 2,676 ms |
| Name search over all files | 3,534 ms | 2,566 ms | 2,584 ms; first results from the index 18 ms | 2,499 ms; first results 18 ms |
| Cleanup plan | 573 ms | 628 ms, then remembered | 614 ms, then remembered | 617 ms, then remembered |
| First scan | 51.2 s | 55.1 s | 50.5 s | 49.6 s |
| Repeat scan | 51.9 s | 52.1 s | 52.0 s | 48.3 s |
| History for both scans | 176.8 MB | 197.6 MB | 197.6 MB | 197.5 MB |
| Peak memory, engine | 33 MB | 56 MB | 69 MB | 71 MB |

Files of one period went from 90 to 71 ms, and the age chart takes 44 ms. Adding an item to the review no longer recalculates
the insights (617 ms before, kept now).

New in 1.3.0, for a folder of 324,290 files: looking it up takes 0.1 ms, checking it on disk before a move 7.6 s (9.8 s with
one thread), and the move with the refreshed totals 1.0 s.

Peak memory rose with the new age queries. Differences of a few
percent between runs are noise.

Scans did not get faster in the release build: listing the same tree with `find` alone took 40 s, so the filesystem sets the
pace. In 1.1.0 the size ranking used file size instead of space on disk, because the generated large files are sparse.

The development build (`npm run tauri dev`) now optimizes the engine. With 500,000 files the first scan went from 6.5 s to
2.6 s and the inspector from 2,637 ms to 3 ms.
