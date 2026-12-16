# RimDock

A fast, clean external mod manager for RimWorld built with Tauri v2 and Rust.

## Highlights

1. **Simple Mode by Default:** Uncluttered two-column Inactive / Active mod workspace with instant search, version badges, drag-and-drop sorting, Save, and Launch.
2. **One-Click Advanced Mode:** Reveals the rule inspector ("Why is this mod here?"), layered database controls, custom user rules, profiles, and safe config backup restoration.
3. **Layered Sorting Databases:** Combines each mod's `About/About.xml` metadata, local RimPy Steam Workshop Database (`1847679158`) when present, open Community Rules (`communityRules.json` / `steamDB.json`), and custom `userRules.json`.
4. **Native Performance & Safety:** Parallel Rust XML scanning with atomic `ModsConfig.xml` writes and automatic rolling backups.

## Development

Requires Rust toolchain, Node.js (v20+), and platform Tauri v2 prerequisites.

```powershell
npm install
npm run tauri dev
```
