# Control matrix, 1.2.0

"Test" names the kind of test that really uses the control. "Audit" means only that a test found a name and a handler on it.
Buttons are disabled while their action runs or cannot work. Errors appear as a message.

| Control | Command | While working | Impossible or failed | Test |
|---|---|---|---|---|
| Click, click again, double click, empty space, Esc on 3D maps and list | store only; `inspect`, `tree`, `children` | Title at once, then numbers | Outdated answers are ignored | e2e |
| Same on the treemap | same | same | same | e2e; empty space unit |
| Back, Alt+Left | store only | | Disabled at the ends | e2e |
| Forward, Parent, breadcrumbs | store only | | Disabled at the ends | Backspace and breadcrumbs e2e; Forward audit |
| Orbit, Pan, Zoom in, Zoom out, Fit, Top view, Previous view, Reset, Root overview, Full screen | camera only | Can be interrupted | Focus and Previous disabled when empty | e2e |
| Focus selection | camera only | | Disabled without selection | Disabled state e2e |
| Drag, right drag, wheel | camera only | | Never selects | e2e |
| Hide panels, resize panels | stored in the window | | | e2e |
| Preview, Space, double click on a file | `preview` | Placeholder | Reason shown; disabled when the drive is away | e2e; native on Linux |
| Open, Show | `open`, `reveal` | | Refused for programs, missing files, other drives | Refusals in engine; opening a window is not tested |
| Show them in the file manager | `revealAll` | | More than five folders refused | Presence e2e; result not tested |
| Clean up, Add to review | `queueAdd` | | Protected files refused with a reason | e2e |
| Review, Move, Check the rest again | `cleanupPrepare`, `cleanupExecute` | Progress; a second click does nothing | Reason for each file | engine, e2e |
| Scan, Scan again, F5 | `scanStart` | Activity bar | Message | Scan e2e; Scan again and F5 audit |
| Pause, Cancel | `scanPause`, `scanCancel` | | | engine |
| Scan shown | `exists` | Last choice wins | | unit, e2e |
| Search, pasted path | `files`, `locate` | Index first, then all | "No scan covers this path" | e2e |
| Compare folders | `compareFolders`, `compareLevel` | Placeholder | Message | e2e; Swap sides audit |
| Age of files | `ages`, `ageFiles` | Placeholder | | e2e; own period audit |
| Duplicates, Time Machine, reports, export, delete scan | see FEATURE_MATRIX.md | | | e2e |
| Monitoring, notifications, updates | `monitorAdd` | | | Monitoring engine; others not tested |
