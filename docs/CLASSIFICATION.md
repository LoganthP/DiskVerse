# File categories

Rules are applied in this order (`crates/core/src/classify.rs`). File contents are never inspected.

1. **System**: anything below an operating-system folder at the top of a drive. Windows: `Windows`, `Windows.old`,
   `$Recycle.Bin`, `System Volume Information`, `Recovery`, `$WinREAgent`, `Boot`, `EFI`. macOS: `System`, `Library`,
   `private`, `usr`, `bin`, `sbin`, `cores`. Linux: `usr`, `bin`, `sbin`, `lib*`, `boot`, `etc`, `var`, `snap` and similar.
2. **Development**: anything below tool-generated folders such as `node_modules`, `.git`, `.venv`, `__pycache__`, `.gradle`,
   `.m2`, `.cargo`, `.nuget`, `.next`.
3. Otherwise the extension decides:

| Category | Examples |
|---|---|
| Documents | pdf, docx, xlsx, pptx, odt, txt, md, csv, epub, pst, log |
| Images | jpg, png, gif, webp, heic, svg, psd, raw formats |
| Videos | mp4, mkv, mov, avi, webm, project files of video editors |
| Audio | mp3, wav, flac, m4a, ogg, opus |
| Archives | zip, rar, 7z, tar, gz, iso, dmg, vhdx, vmdk, bak |
| Applications | exe, msi, dll, so, apk, deb, jar, game data (pak, vpk, ucas), generic program data (bin, dat) |
| Development | source code, json, yaml, obj, lib, pdb, wasm, sqlite, model files (gguf, safetensors, onnx) |
| System | sys, drv, etl, evtx, dmp, fonts, lnk, tmp |

4. **Other**: everything else, including files without an extension.

A folder shows the colour of the category that holds most of its bytes.
