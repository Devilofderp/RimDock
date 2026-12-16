import React from "react";
import {
  ArrowUpDown,
  Database,
  FileCode2,
  FileText,
  FolderOpen,
  History,
  Layers,
  Play,
  RotateCcw,
  Save,
  Settings,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";

interface ActionRailProps {
  loading: boolean;
  busyAction: string | null;
  isDirty: boolean;
  hasConfigDir: boolean;
  launchArgsCount: number;
  onSort: () => void;
  onSave: () => void;
  onRestoreUnsaved: () => void;
  onClearNonCore: () => void;
  onOpenProfiles: () => void;
  onOpenFromSave: () => void;
  onOpenImportExport: () => void;
  onOpenBackups: () => void;
  onOpenRuleSources: () => void;
  onOpenPlayerLog: () => void;
  onOpenSettingsPaths: () => void;
  onOpenConfigFolder: () => void;
  onLaunch: () => void;
  onOpenLaunchArgs: () => void;
}

export const ActionRail: React.FC<ActionRailProps> = ({
  loading,
  busyAction,
  isDirty,
  hasConfigDir,
  launchArgsCount,
  onSort,
  onSave,
  onRestoreUnsaved,
  onClearNonCore,
  onOpenProfiles,
  onOpenFromSave,
  onOpenImportExport,
  onOpenBackups,
  onOpenRuleSources,
  onOpenPlayerLog,
  onOpenSettingsPaths,
  onOpenConfigFolder,
  onLaunch,
  onOpenLaunchArgs,
}) => {
  return (
    <aside className="action-rail" aria-label="RimPy Workbench Actions">
      <div className="rail-section-label">Order</div>
      <button
        className="rail-btn"
        disabled={loading || busyAction !== null}
        onClick={onSort}
        title="Sort active mods using enabled rule layers"
      >
        <ArrowUpDown size={13} />
        {busyAction === "sort" ? "Sorting..." : "Sort"}
      </button>
      <button
        className={`rail-btn ${isDirty ? "rail-save-dirty" : ""}`}
        disabled={loading || busyAction !== null}
        onClick={onSave}
        title="Save ModsConfig.xml atomically with automatic rolling backup (Ctrl+S)"
      >
        <Save size={13} />
        {busyAction === "save" ? "Saving..." : isDirty ? "Save*" : "Save"}
      </button>
      <button
        className="rail-btn"
        disabled={loading || !isDirty}
        onClick={onRestoreUnsaved}
        title="Revert unsaved active modlist changes"
      >
        <RotateCcw size={13} /> Restore
      </button>
      <button
        className="rail-btn"
        disabled={loading}
        onClick={onClearNonCore}
        title="Remove all non-Core mods from Active list"
      >
        <Trash2 size={13} /> Clear
      </button>

      <div className="rail-divider" />
      <div className="rail-section-label">Lists</div>
      <button className="rail-btn" onClick={onOpenProfiles}>
        <Layers size={13} /> Profiles
      </button>
      <button className="rail-btn" onClick={onOpenFromSave}>
        <FileCode2 size={13} /> From Save (.rws)
      </button>
      <button className="rail-btn" onClick={onOpenImportExport}>
        <Upload size={13} /> Import / Export
      </button>
      <button className="rail-btn" onClick={onOpenBackups}>
        <History size={13} /> Backups
      </button>

      <div className="rail-divider" />
      <div className="rail-section-label">Tools</div>
      <button className="rail-btn" onClick={onOpenRuleSources}>
        <Database size={13} /> Rule Sources
      </button>
      <button className="rail-btn" onClick={onOpenPlayerLog}>
        <FileText size={13} /> Player.log
      </button>
      <button className="rail-btn" onClick={onOpenSettingsPaths}>
        <Settings size={13} /> Settings / Paths
      </button>
      <button
        className="rail-btn"
        disabled={!hasConfigDir}
        onClick={onOpenConfigFolder}
        title="Open RimWorld Config folder in Explorer"
      >
        <FolderOpen size={13} /> Open Config
      </button>

      <div className="rail-spacer" />

      <div className="rail-run-group">
        <button
          className="rail-run-btn"
          disabled={loading}
          onClick={onLaunch}
          title={
            launchArgsCount > 0
              ? `Launch RimWorld (${launchArgsCount} launch arg${launchArgsCount === 1 ? "" : "s"})`
              : "Launch RimWorld"
          }
        >
          <Play size={13} /> Run
        </button>
        <button
          className={`rail-run-args-btn ${launchArgsCount > 0 ? "has-args" : ""}`}
          onClick={onOpenLaunchArgs}
          title="Configure RimWorld launch arguments (-popupwindow, -quicktest, etc.)"
          aria-label="Launch arguments"
        >
          <SlidersHorizontal size={13} />
        </button>
      </div>
    </aside>
  );
};
