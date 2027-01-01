# Changelog

## 1.2.0

- Cleanup checks first whether a drive has a Recycle Bin. USB sticks usually have none: DiskVerse says so and leaves the files
- Click selects, click again lets go, double click opens. The camera returns to where it was
- 3D: rings, labels and click targets stay together; exact framing; orbit and pan mode, top view, full screen, 30 pictures a
  second to save power; recovery after lost graphics
- Drives are recognised by identity. Removed drives stay explorable, and each drive remembers where you were
- New: compare any two folders or drives, preview pictures, text, sound and film, go to a pasted path, age of files by month
- Cards are as tall as their content; side panels can be hidden
- History shows drive, scope, folders and change since the scan before


## 1.1.0

- 3D Galaxy and Sunburst with a reversible camera: focus, zoom, turn, move, return to the previous view, flat fallback
- Large Files, inspector, planner and Intelligence answer from an index (measurements in TESTING.md)
- New: colour by size or age, filter by kind, charts for age, size, type, trend and duplicates, folder comparison by content,
  PDF and CSV reports, a list of storage owned by other programs, a performance page
- Every page has its own selection and details panel; panels can be resized; layouts checked at three window sizes
- Placeholder dates such as 1980 no longer make a file look old, and copied files count from the day they arrived
- Files inside phone backups, virtual disks and Git history are no longer offered for cleanup
- Unexplained drive space is shown as a measured amount without a guessed cause
- Messages are no longer shown twice in development builds
- Databases from 1.0 are upgraded on first start. Version 1.0 cannot open them afterwards

## 1.0.0

First release.

- Rust scanning engine with pause, cancel, exclusions and transparent issue reporting
- Storage Universe: treemap, sunburst, galaxy, folder list, inspector, focus mode, side-by-side comparison
- Large Files, Duplicate Finder, Intelligence
- Storage Time Machine with growth map, folder ranking, change explorer and answers
- Smart Cleanup Planner with documented scoring, review, trash-only execution and history
- Opt-in folder monitoring, export to CSV and JSON Lines, light and dark themes, command palette
