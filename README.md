# RimDock

A fast, native desktop mod manager for RimWorld built with Tauri v2, Rust, and React.

RimDock keeps everyday mod management uncluttered in **Simple Mode** by default, while **Advanced Mode** switches with one click to a full RimPy-style 4-zone desktop workbench with mod cover previews, transparent sorting rules, `.rws` save modlist loading, `Player.log` error analysis, profiles, and rolling backups.

## Features

1. **Simple Mode (Default):**
   - Zero-config auto-detection of Steam `libraryfolders.vdf`, RimWorld `Data` expansions (`Core`, `Royalty`, `Ideology`, `Biotech`, `Anomaly`, `Odyssey`), Local `Mods/`, Steam Workshop (`294100`), `ModsConfig.xml`, RimWorld 1.7 (`RimWorld.exe`, `Logs\Player.log`) and legacy Unity installs (`RimWorldWin64.exe`, `Player.log`), and optional RimPy Workshop Database (`1847679158`).
   - Persistent left **Mod Preview & Details** panel displaying `About/Preview.png` artwork, mod name, author, supported versions, plain-English issue callouts (with one-click dependency activation), and scrollable description.
   - Clean two-column **Inactive** and **Active** virtualized lists with `26px` desktop rows that scroll smoothly across 750+ mods.
   - Instant filtering supporting RimPy `-version` negation syntax (e.g., `-1.7` or `-1.6`), filter dropdown (`All`, `DLC`, `Outdated`, `Issues`, `Duplicates`), multi-select transfer, drag-and-drop between columns, and drag reorder inside Active.
   - Minimal header actions: **Sort**, **Save** (`Ctrl+S`), **Run**, **Refresh**, and the **Simple / Advanced** switch.

2. **Advanced Mode (RimPy-Style 4-Zone Desktop Workbench):**
   - **Left Details & Preview Panel:** Stays anchored in the same left column when toggling modes, unlocking full technical metadata (`PackageId` with copy, Source + Steam Workshop link, Folder + Open), and native tabs for **Description**, **Rules** ("Why is this mod here?" with source-tagged `loadAfter`, `loadBefore`, dependencies, incompatibilities, and inline `userRules.json` editing), and **Issues** (errors, warnings, missing dependencies, and duplicate Workshop/Local folders).
   - **Collapsible RimPy Paths Bar & Native Folder Pickers:** Toggle the compact Paths bar in the header (or open **Settings / Paths**) to browse, open, or reset overrides for **Game Folder**, **Config Folder**, **Steam Workshop Mods**, **Local Mods**, and **RimPy Workshop DB (`1847679158`)** using native OS folder dialogs.
   - **Inactive & Active Lists:** Full Inactive sort options (`Name`, `Author`, `Folder`), 1-based Active load indices, right-click context menu (Open Folder, Open Steam Workshop, Copy PackageId, Add Load Before / After Rule, Pin Top / Bottom, Remove), and header diagnostics switcher.
   - **Far-Right Vertical Action Rail:**
     - **Order:** `Sort`, `Save`, `Restore` (revert unsaved edits), `Clear` (clear non-Core active mods)
     - **Lists:** `Profiles`, `From Save (.rws)` (streams only the `<meta>` header of RimWorld save files, shows added/removed/missing/reordered diffs, supports browsing any `.rws` file on disk, and loads the save's modlist), `Import / Export` (native file pickers + clipboard for `.xml`, `.rml`, and `.json`), `Backups`
     - **Tools:** `Rule Sources`, `Player.log` (parses `Logs\Player.log`, legacy `Player.log`, or any chosen `.log`/`.txt` file such as `Player-prev.log` for duplicate `packageId`s, `ReflectionTypeLoadException` assembly failures, XML Def errors, `[Likely: ...]` culprits, and repeated runtime errors with click-to-focus), `Settings / Paths`, `Open Config`
     - **Launch:** Bottom-anchored **Run** button with configurable custom launch arguments (e.g., `-popupwindow`, `-quicktest`).
   - **Layered Sorting Databases:** Toggle and prioritize:
     1. Mod `About/About.xml` (including version-keyed `*ByVersion` tags)
     2. Local RimPy Steam Workshop Database (`1847679158`) when subscribed
     3. Open Community Rules (`RimSort/Community-Rules-Database` `communityRules.json`) with one-click sync and caching
     4. Open Steam Workshop Database (`RimSort/Steam-Workshop-Database` `steamDB.json`) with one-click sync and caching
     5. Local User Rules (`userRules.json`) for per-mod `Load After`, `Load Before`, `Pin Top`, and `Pin Bottom` overrides

## Installation

1. Build from source (see **Development** below) or run the generated Windows installer (`RimDock_0.3.0_x64-setup.exe`) or standalone `RimDock.exe`.
2. Launch RimDock — your RimWorld install, Workshop folder, saves, `Player.log`, and `ModsConfig.xml` are detected automatically.
3. Click **Sort** to organize your active list, then **Save** (`Ctrl+S`) and **Run**.

## Development

### Prerequisites

1. Rust toolchain (`1.85+`, Cargo)
2. Node.js (`20+`) and npm
3. Platform Tauri v2 prerequisites (Visual Studio Build Tools + WebView2 on Windows)

### Commands

```powershell
# 1. Install frontend dependencies
npm install

# 2. Run in development mode
npm run tauri dev

# 3. Type-check and build frontend
npx tsc --noEmit
npm run build

# 4. Run Rust unit and integration tests
cd src-tauri
cargo test

# 5. Build production desktop binary and installer
cd ..
npm run tauri build
```

## Architecture

1. `src-tauri/src/paths.rs` — Steam `libraryfolders.vdf`, RimWorld 1.7 (`RimWorld.exe`, `Logs\Player.log`) and legacy Unity executable/log detection, game version, Workshop `294100`, `Saves/`, `ModsConfig.xml`, and RimPy DB (`1847679158`) auto-detection plus user overrides.
2. `src-tauri/src/scanner.rs` — Parallel (`rayon` + `quick-xml`) `About.xml` parser with version-keyed tag resolution, deterministic duplicate tie-breaking with duplicate path tracking, malformed-XML recovery, and non-mod item filtering.
3. `src-tauri/src/rules_db.rs` — RimPy DB (`1847679158`), cached GitHub `communityRules.json` / `steamDB.json` sync, and local `userRules.json` storage.
4. `src-tauri/src/sorter.rs` — Deterministic tiered Kahn topological sorter with cycle detection, minimal-disruption cycle breaking, per-mod `SortExplanation` graph edges, and diagnostics.
5. `src-tauri/src/config_io.rs` — Faithful `ModsConfig.xml` reader/writer, atomic swap, rolling backups, profiles, and RimPy XML / JSON import/export.
6. `src-tauri/src/diagnostics_io.rs` — Safe mod `About/Preview.png` loader, streaming `.rws` save `<meta>` modlist reader & diff calculator, and `Player.log` error analyzer.
7. `src/` — React + TypeScript + Vite matte native desktop UI with `@tanstack/react-virtual` virtualized lists.

## License

MIT
