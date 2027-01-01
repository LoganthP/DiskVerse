# Changelog

## 1.3.0

- Whole folders can go to review and to the Recycle Bin. Their contents are read again from disk first, and once more right
  before the move; anything that changed keeps the folder in place
- The same actions in the same order everywhere: Explore, Open, Show, Copy path, Skip, Add to review, Move to Recycle Bin.
  Also in the context menus of Explore and Large Files, and for selections, which are counted once even if they overlap
- "Already added" leads to the entry in the review list; the list shows details, can be undone, and its size is on the Cleanup
  button. What could not be moved goes there by itself
- After a cleanup the map, lists, search and totals leave the moved items out at once. Time Machine still compares what each
  scan really saw
- Intelligence uses one grid with equal distances. Growth names each place once instead of every parent folder, and a full
  Recycle Bin is mentioned as such
- Lists are usable with a screen reader and the keyboard, including the menu key. Contrast and target sizes corrected
- Adding to review no longer discards finished analyses
- Databases from 1.2 are upgraded on first start. Version 1.2 cannot open them afterwards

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
