# How storage is counted

| Number | Meaning |
|---|---|
| File size | Length of the contents |
| On disk | Space the filesystem has allocated. Smaller for compressed, sparse and online-only files, larger because of block sizes |
| Used, Free | What the operating system reports for the drive. Never derived from a scan |

## Why a scan and the drive differ

- Places your account cannot read are missing from the scan. They are counted and listed.
- Space that belongs to no visible file, such as restore points or filesystem metadata, cannot be attributed. DiskVerse shows
  the amount as "not in any scanned file" and does not guess the cause.
- Files change while a scan runs. A snapshot is a pass over the disk, not a frozen instant.

## Special cases

| Case | Treatment |
|---|---|
| Symbolic links, junctions, volume mount points | Listed, never followed |
| Other drives mounted inside a folder | Skipped and noted; can be included in Settings (Linux, macOS) |
| Hard links | Every name counts in its own folder, as in Explorer. The amount counted more than once is shown per scan |
| Sparse and compressed files | Both sizes shown |
| Online-only files (OneDrive, iCloud) | Counted with the space they use here; never read, so never downloaded |
| Online-only folders | Not opened, because that could download their listing |
| Extended attributes, alternate data streams | Not counted |

## Platform notes

- **Windows**: drives without the fast directory query, some network shares for example, report an *estimated* size on disk,
  rounded up to the cluster size and labelled. FAT and exFAT have no stable file identity, so renames there appear as removed
  and added. Network drives usually have no Recycle Bin; cleanup is then refused.
- **macOS**: the system and data volumes appear as one drive. Space shared by APFS clones is counted for each clone. Some
  folders need Full Disk Access. Trash recovery is not verified by automated tests.
- **Linux**: `tmpfs`, `squashfs` and other virtual filesystems are not offered as drives. Watching very large folders can
  reach the kernel's inotify limit; the reason is then shown.

Allocated sizes in Windows folder listings come from the directory index, which NTFS may update late for hard-linked files.

## Dates

A date before 1990 or in the future is a placeholder (ZIP tools write 1980) and never makes a file old. A file whose modification
date is older than its arrival on this disk counts from its arrival.
