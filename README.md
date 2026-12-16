# RimDock

A fast, clean external mod manager for RimWorld built with Tauri v2, Rust, and React.

RimDock keeps everyday mod management uncluttered in **Simple Mode** by default, while unlocking a full load-order rule inspector, layered sorting database controls, custom user rules, profiles, and backup restoration in **Advanced Mode** with one click.

## Features

1. **Simple Mode (Default):**
   - Zero-config auto-detection of Steam `libraryfolders.vdf`, RimWorld `Data` expansions (`Core`, `Royalty`, `Ideology`, `Biotech`, `Anomaly`, `Odyssey`), Local `Mods/`, Steam Workshop (`294100`), `ModsConfig.xml`, and optional RimPy Workshop Database (`1847679158`).
   - Virtualized two-column **Inactive** and **Active** workspace that scrolls smoothly with 750+ mods.
   - Instant fuzzy search, quick filter pills (`All`, `DLC`, `Outdated`, `Issues`), version compatibility badges, conflict/dependency dots, multi-select transfer, drag-and-drop between columns, and drag reorder inside Active.
   - Minimal action bar: **Auto-Sort**, **Save** (`Ctrl+S`), **Launch RimWorld**, and the **Simple / Advanced** toggle.
2. **Advanced Mode (One-Click Toggle):**
   - **Mod & Rule Inspector ("Why is this mod here?"):** Full `About.xml` metadata, sorting tier, incoming/outgoing load-order edges color-tagged by rule source, diagnostics with one-click dependency activation or Workshop links, and inline custom rule editing.
   - **Layered Rule Databases & Path Overrides:** Toggle and prioritize:
     1. Mod `About/About.xml` (including version-keyed `*ByVersion` tags)
     2. Local RimPy Steam Workshop Database (`1847679158`) when subscribed
     3. Open Community Rules (`RimSort/Community-Rules-Database` `communityRules.json`) with one-click sync and caching
     4. Open Steam Workshop Database (`RimSort/Steam-Workshop-Database` `steamDB.json`) with one-click sync and caching
     5. Local User Rules (`userRules.json`) for per-mod `Load After`, `Load Before`, `Pin Top`, and `Pin Bottom` overrides
   - **Profiles & Import/Export:** Save, switch, and delete named modlist profiles, or export and import RimPy-compatible XML and JSON modlists.
   - **Safe Atomic Saves & Rolling Backups:** Every save writes via a temporary file and atomic swap while storing a timestamped backup of the previous `ModsConfig.xml` with one-click restore.
   - **Right-Click Power Actions:** Open mod folder, open Steam Workshop page, copy `packageId`, inspect rules, or pin top/bottom.

## Installation

1. Build from source (see **Development** below) or run the generated Windows installer (`RimDock_0.1.0_x64-setup.exe`) or standalone `RimDock.exe`.
2. Launch RimDock — your RimWorld install, Workshop folder, and `ModsConfig.xml` are detected automatically.
3. Click **Auto-Sort** to organize your active list, then **Save** (`Ctrl+S`) and **Launch RimWorld**.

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

1. `src-tauri/src/paths.rs` — Steam `libraryfolders.vdf`, game version, Workshop `294100`, `ModsConfig.xml`, and RimPy DB (`1847679158`) auto-detection plus user overrides.
2. `src-tauri/src/scanner.rs` — Parallel (`rayon` + `quick-xml`) `About.xml` parser with version-keyed tag resolution, deterministic duplicate tie-breaking, malformed-XML recovery, and non-mod item filtering.
3. `src-tauri/src/rules_db.rs` — RimPy DB (`1847679158`), cached GitHub `communityRules.json` / `steamDB.json` sync, and local `userRules.json` storage.
4. `src-tauri/src/sorter.rs` — Deterministic tiered Kahn topological sorter with cycle detection, minimal-disruption cycle breaking, per-mod `SortExplanation` graph edges, and diagnostics.
5. `src-tauri/src/config_io.rs` — Faithful `ModsConfig.xml` reader/writer, atomic swap, rolling backups, profiles, and RimPy XML / JSON import/export.
6. `src/` — React + TypeScript + Vite desktop UI with `@tanstack/react-virtual` virtualized lists.

## License

MIT
