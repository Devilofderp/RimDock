# RimDock

A fast, native desktop mod manager for RimWorld built with Tauri v2, Rust, and React.

RimDock keeps everyday mod management uncluttered in **Simple Mode** by default, while **Advanced Mode** switches with one click to a full RimPy-style 4-zone desktop workbench with mod cover previews, transparent sorting rules, `.rws` save modlist loading, `Player.log` error analysis, save presets, and rolling backups.

## Download

Grab the latest Windows (64-bit) build from **[GitHub Releases](https://github.com/Devilofderp/RimDock/releases/latest)**:

1. **`RimDock_0.4.0_x64-setup.exe`** — Standard Windows installer (recommended).
2. **`RimDock.exe`** — Standalone portable executable (no installation required; put it in its own folder and run).

**Requirements:** Windows 10 or Windows 11 (x64) with the built-in Microsoft Edge WebView2 runtime.  
**First-launch note:** RimDock is currently unsigned; if Windows SmartScreen prompts on first launch, click **More info -> Run anyway**.

## Features

1. **Simple Mode (Default):**
   - Zero-config auto-detection of Steam `libraryfolders.vdf`, RimWorld `Data` expansions (`Core`, `Royalty`, `Ideology`, `Biotech`, `Anomaly`, `Odyssey`), Local `Mods/`, Steam Workshop (`294100`), `ModsConfig.xml`, RimWorld 1.7 (`RimWorld.exe`, `Logs\Player.log`) and legacy Unity installs (`RimWorldWin64.exe`, `Player.log`), and optional RimPy Workshop Database (`1847679158`).
   - Persistent left **Mod Preview & Details** panel displaying `About/Preview.png` artwork, mod name, author, supported versions, plain-English issue callouts (with one-click dependency activation), and scrollable description.
   - Clean two-column **Inactive** and **Active** virtualized lists with `26px` desktop rows, RimPy-style status tints and right-click custom row colors (single or multi-select), plus a **Presets** dropdown to save and swap modlists across playthroughs.
   - Instant filtering supporting RimPy `-version` negation syntax (e.g., `-1.7` or `-1.6`), filter dropdown (`All`, `DLC`, `Outdated`, `Issues`, `Duplicates`), **Hide version warnings** toggle, multi-select transfer, drag-and-drop between columns, drag reorder inside Active, and right-click Steam Workshop unsubscription.
   - Minimal header actions: **Sort**, **Save** (`Ctrl+S`), **Run**, **Refresh**, **Presets**, and the **Simple / Advanced** switch.

2. **Advanced Mode (RimPy-Style 4-Zone Desktop Workbench):**
   - **Left Details & Preview Panel:** Stays anchored in the same left column when toggling modes, unlocking full technical metadata (`PackageId` with copy, Source + Steam Workshop link, Folder + Open), and native tabs for **Description**, **Rules** ("Why is this mod here?" with source-tagged `loadAfter`, `loadBefore`, dependencies, incompatibilities, and inline `userRules.json` editing), and **Issues** (errors, warnings, missing dependencies, and duplicate Workshop/Local folders).
   - **Auto-Open RimPy Paths Bar & Native Folder Pickers:** Automatically displays the compact Paths bar below the header in Advanced Mode (also accessible via **Settings / Paths**) to browse, open, or reset overrides for **Game Folder**, **Config Folder**, **Steam Workshop Mods**, **Local Mods**, and **RimPy Workshop DB (`1847679158`)** using native OS folder dialogs.
   - **Inactive & Active Lists:** Full Inactive sort options (`Name`, `Author`, `Folder`), 1-based Active load indices, RimPy-style custom & status row coloring, right-click context menu (Open Folder, Open Steam Workshop, Copy PackageId, Set Color, Add Load Before / After Rule, Pin Top / Bottom, Remove, Unsubscribe from Steam Workshop), and header diagnostics / Hide version warnings switches.
   - **Far-Right Vertical Action Rail:**
     - **Order:** `Sort`, `Save`, `Restore` (revert unsaved edits), `Clear` (clear non-Core active mods)
     - **Lists:** `Presets` (shared across Simple and Advanced Mode), `From Save (.rws)` (streams only the `<meta>` header of RimWorld save files, shows added/removed/missing/reordered diffs, supports Load & Save as Preset, browsing any `.rws` file on disk, and loading the save's modlist), `Import / Export` (native file pickers + clipboard for `.xml`, `.rml`, and `.json`), `Backups`
     - **Tools:** `Rule Sources`, `Player.log` (parses `Logs\Player.log`, legacy `Player.log`, or any chosen `.log`/`.txt` file such as `Player-prev.log` for duplicate `packageId`s, `ReflectionTypeLoadException` assembly failures, XML Def errors, `[Likely: ...]` culprits, and repeated runtime errors with click-to-focus), `Settings / Paths`, `Open Config`
     - **Launch:** Bottom-anchored **Run** button with configurable custom launch arguments (e.g., `-popupwindow`, `-quicktest`).
   - **Layered Sorting Databases:** Toggle and prioritize:
     1. Mod `About/About.xml` (including version-keyed `*ByVersion` tags)
     2. Local RimPy Steam Workshop Database (`1847679158`) when subscribed
     3. Open Community Rules (`RimSort/Community-Rules-Database` `communityRules.json`) with one-click sync and caching
     4. Open Steam Workshop Database (`RimSort/Steam-Workshop-Database` `steamDB.json`) with one-click sync and caching
     5. Local User Rules (`userRules.json`) for per-mod `Load After`, `Load Before`, `Pin Top`, and `Pin Bottom` overrides

## Quick Start

1. Download **`RimDock_0.4.0_x64-setup.exe`** (or portable **`RimDock.exe`**) from **[GitHub Releases](https://github.com/Devilofderp/RimDock/releases/latest)** and run it (click **More info -> Run anyway** if SmartScreen prompts).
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
5. `src-tauri/src/config_io.rs` — Faithful `ModsConfig.xml` reader/writer, atomic swap, rolling backups, presets/profiles, and RimPy XML / JSON import/export.
6. `src-tauri/src/diagnostics_io.rs` — Safe mod `About/Preview.png` loader, streaming `.rws` save `<meta>` modlist reader & diff calculator, and `Player.log` error analyzer.
7. `src-tauri/src/steam_ugc.rs` — Isolated Steamworks `ISteamUGC` unsubscription subprocess handler with safe init/callback pacing and shutdown cleanup.
8. `src/` — React + TypeScript + Vite matte native desktop UI with `@tanstack/react-virtual` virtualized lists.

## License

[MIT](LICENSE)
