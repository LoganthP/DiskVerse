# Security and privacy

## What DiskVerse can and cannot do

- **No network use** except an update check you start yourself, and only in builds with an update address. The content policy
  blocks the interface from contacting anything else.
- **No administrator rights.** The app never asks for elevation. Inaccessible folders are reported.
- **No permanent deletion.** The only destructive action moves files and folders to the Recycle Bin or Trash. On Windows it uses a
  recycle-only shell call: if the bin cannot take a file, the file stays where it is.
- **No launching of programs.** Opening an executable, script, installer or shortcut from the app is refused.

## Boundaries

| Risk | Measure |
|---|---|
| Malformed or unexpected commands | Closed, typed request enum; anything else is rejected before the engine |
| Path traversal | Files are addressed as a snapshot id plus names that must exist in that snapshot. `..`, separators and NUL are refused |
| A folder swapped for a link | The real parent folder must still be inside the scanned location, checked at review and again at the move |
| File changed after review | Size, time and identity are compared again immediately before moving |
| Losing the last copy | A duplicate moves only while a byte-identical copy that is not selected still exists |
| A folder that is not what was reviewed | A checksum over every path, size and date below it, plus its identity, compared at review and again right before the move |
| A folder that holds more than it seems | Refused if it contains a protected place, system files, another drive, online-only files or anything unreadable. Account folders such as Desktop or AppData never move |
| Links inside a folder | Listed, never followed. The link moves, its target stays |
| Counting or moving something twice | Items inside a selected folder are folded into it; a plan works once |
| System damage | OS, program, app-data and user-protected locations are enforced in the engine, not in the interface |
| Hostile file names | Rendered as text only; formula characters are defused in CSV exports; undecodable names are never acted on |
| Interface compromise | Strict CSP, no remote content, and a capability file without file, shell or HTTP access |
| Tampered updates | Packages must match the public key compiled into the app |

Between the last check and the move a small window remains in which another program could change something; for a folder with
hundreds of thousands of files it can be seconds. The result
would still be in the Recycle Bin.

## Your data

Stored in one folder readable by your account (`%LOCALAPPDATA%\app.diskverse.desktop`, `~/.local/share/app.diskverse.desktop`,
`~/Library/Application Support/app.diskverse.desktop`): names, sizes and dates of scanned files, results, and settings. It is
**not encrypted**; use disk encryption if others can access your disk. The log contains no paths. Erase everything in
Settings, Privacy.

## Dependency note

`trash` 5.4.2 is pinned. Its author has announced it as the final release. It was chosen because that version refuses rather
than deletes when recycling is impossible. Plan to fork or replace it before it needs changes. CI audits all dependencies.

## Reporting

Please report vulnerabilities privately through GitHub security advisories on the repository.

## Previews

A preview reads a file only after you ask for it. Text is limited to 256 KB and shown as text, web pages included. Pictures,
sound and film reach the window through a private address with a random token; only the last four tokens work, only known
media types are answered, and nothing is executed or uploaded. Online-only files are not downloaded.
