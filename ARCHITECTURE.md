# Architecture

```
React interface (src/)            one typed `engine` command        Tauri shell (src-tauri/)
  views, canvas maps, store   <------------------------------->       window, dialogs, updates
                                    one `engine` event stream                 |
                                                                     diskverse-core (crates/core/)
                                                          scanner  query  duplicates  timemachine
                                                          planner  cleanup  insights  monitor  db
                                                                              |
                                                                 diskverse-platform (crates/platform/)
                                                              directory listing, metadata, volumes per OS
```

| Concern | Where |
|---|---|
| Desktop shell | `src-tauri/src/main.rs`, `updates.rs`, `capabilities/main.json` |
| Filesystem engine | `crates/platform`, `crates/core/src/scanner.rs` |
| Storage analysis | `query.rs`, `insights.rs`, `timemachine.rs`, `planner.rs`, `classify.rs` |
| Duplicate detection | `duplicates.rs` |
| Database | `db.rs` |
| Native operations | `cleanup.rs`, `monitor.rs`, `safety.rs` |
| Boundary types | `api.rs` and its mirror `src/lib/types.ts` |
| Visualization | `src/viz` (pure layout in `layout.ts`, drawing in `draw.ts`, interaction in `StorageMap.tsx`) |
| Packaging | `src-tauri/tauri.conf.json`, `src-tauri/installer`, `scripts/make-icons.mjs` |

The engine has no interface dependency. The Tauri shell, the test bridge (`crates/bridge`, never shipped) and the Rust
tests all use the same `Engine::handle(Request)`.

## Data model

A snapshot is a **Merkle tree of immutable folder blocks**. A block holds one folder's direct entries plus category totals
of everything below it. It is serialised, hashed with BLAKE3 and stored once under that hash. A folder's entry in its parent
carries the child's hash and recursive totals: files, folders, sizes, largest file, newest change, unreadable places.

What follows from that:

- Opening a folder is one lookup. Nothing loads a whole tree.
- An unchanged folder costs nothing in later snapshots. A second scan of an identical million-file tree added about 0 MB.
- Comparing two snapshots skips identical subtrees.
- "Files over 1 GB" skips every folder whose largest file is smaller.
- Historical data does not depend on the original files, and damage is detected by the hash.

Last-access time is deliberately not stored: it changes without the content changing. The inspector shows it live.

### Tables

| Table | Holds |
|---|---|
| `snapshots` | One row per scan: identity, volume, status, totals, root hash |
| `blocks` | Folder blocks by hash (LZ4) |
| `file_index` | Files of 1 MB or more of the two newest snapshots per place, indexed by size, path, type, category and date |
| `issues` | What was skipped or unreadable, up to 1,000 examples per kind; exact counts live in the snapshot |
| `dup_runs`, `dup_groups`, `dup_files` | Verified duplicates |
| `cleanup_queue`, `cleanup_ops`, `cleanup_items` | Files in review, and the result for every file moved |
| `monitors`, `activity`, `kv` | Watched folders, recent events, settings |

Migrations run in order inside transactions and are tracked by `user_version`. Released entries are never edited.

**Lineage** decides what may be compared: a hash of the volume's own identity and the path on that volume. A USB drive that
returns under another letter keeps its history; two different drives that both appear as `E:` are never mixed.

## Scanner

Workers take folders from a last-in-first-out queue, so the walk is roughly depth-first and only the unfinished frontier is
in memory. The worker that completes a folder's last child encodes the block, passes it to the writer through a bounded
channel and frees it. Writes are batched. The snapshot row gets its root hash in one final transaction, so a crash or
cancellation leaves no half snapshot; stray blocks are collected later.

On Windows one handle per folder returns names, sizes, allocation, timestamps, reparse tags and file references together
(`FileIdBothDirectoryInfo`). Files themselves are not opened.

## Cleanup

`cleanupPrepare` checks every file on disk and returns a plan with a single-use token that expires after 15 minutes.
`cleanupExecute` accepts only that token. For each file it checks protection, containment in the scanned folder and the
fingerprint (size, time, identity); compares a duplicate byte for byte with a copy that stays; moves it to the trash;
confirms it is gone; and records the result. There is no permanent-delete code path.

## Interface

`src/lib/store.ts` owns the open folder, selection and history. The map, list, breadcrumbs and inspector read the same state,
which is what keeps them in step. Maps draw to canvas; hover and selection use a second canvas so moving the pointer never
repaints cells. Folder transitions scale two pre-rendered bitmaps.

Colour is reserved for file data. The palette passes colour-vision checks in both themes for neighbouring legend entries;
names and sizes are always available as text.

## 3D maps

`src/viz/three` is a separate chunk, loaded when first opened. `model` turns a tree into nested spheres or ring segments,
`rig` is an interruptible spring camera, `stage` draws. Every shape is one of a few instanced meshes whose buffers are refilled
per frame; items outside the view or below a pixel are skipped, and nothing is drawn while the scene rests. Positions are kept
as doubles and sent relative to the camera, so deep folders stay sharp. Remembered views are stored relative to a folder, which
is what makes returning exact. Slow frames first lower the resolution, then switch to the flat maps.

## Selection and navigation

`store.ts` holds the open folder and the selection separately. `clicks.ts` is the one rule for clicks on every map: a double
click means what its first click hit, because the camera is already moving. `moveTo` is the only way to change the shown scan.
`stage.ts` keeps the camera from before a selection; `View3D.tsx` keeps the last camera of every folder.

## After a cleanup: the view

A snapshot never changes. When something moves to the Recycle Bin, `view.rs` builds a second root that leaves it out and shares
every untouched folder block with the snapshot. Map, lists, search, totals, insights and the planner read the view; Time Machine,
History and exports read the snapshot. Cleanups are applied after they finish, to the scan they came from and to later scans of
the same place; one that was cut off is caught up at the next start.

`folder.rs` reads a folder from disk with several threads and sums one hash per entry, so the order does not matter. The same sum
can be computed from a snapshot without touching the disk.
