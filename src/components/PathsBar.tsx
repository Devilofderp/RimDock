import React, { useState } from "react";
import { FolderOpen, FolderSearch, RotateCcw } from "lucide-react";
import { api } from "../api";
import type { AppSettings, PathConfig, PathOverrides } from "../types";

export interface PathFieldSpec {
  key: "gameDir" | "configDir" | "workshopDir" | "localModsDir" | "rimpyDbDir";
  label: string;
  dialogTitle: string;
  placeholder: string;
  detectedValue: (paths: PathConfig) => string | null | undefined;
}

export const PATH_FIELDS: PathFieldSpec[] = [
  {
    key: "gameDir",
    label: "Game Folder",
    dialogTitle: "Select RimWorld Game Folder",
    placeholder: "Auto-detect RimWorld install",
    detectedValue: (p) => p.gameDir,
  },
  {
    key: "configDir",
    label: "Config Folder",
    dialogTitle: "Select RimWorld Config Folder",
    placeholder: "Auto-detect RimWorld Config folder",
    detectedValue: (p) => p.configDir,
  },
  {
    key: "workshopDir",
    label: "Steam Workshop Mods",
    dialogTitle: "Select Steam Workshop Mods Folder (294100)",
    placeholder: "Auto-detect Workshop 294100",
    detectedValue: (p) => p.workshopDir,
  },
  {
    key: "localModsDir",
    label: "Local Mods",
    dialogTitle: "Select Local RimWorld Mods Folder",
    placeholder: "Auto-detect RimWorld/Mods",
    detectedValue: (p) => p.localModsDir,
  },
  {
    key: "rimpyDbDir",
    label: "RimPy DB (1847679158)",
    dialogTitle: "Select RimPy Workshop Database Folder (1847679158)",
    placeholder: "Auto-detect Workshop 1847679158",
    detectedValue: (p) => p.rimpyDbDir,
  },
];

interface PathsBarProps {
  settings: AppSettings;
  paths: PathConfig;
  disabled?: boolean;
  onSaveSettings: (next: AppSettings, rescan: boolean) => Promise<void>;
  onOpenFolder: (path: string) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}

export const PathsBar: React.FC<PathsBarProps> = ({
  settings,
  paths,
  disabled,
  onSaveSettings,
  onOpenFolder,
  onNotify,
}) => {
  const [pickingKey, setPickingKey] = useState<string | null>(null);

  const hasAnyOverride = Boolean(
    settings.pathOverrides.gameDir ||
      settings.pathOverrides.configDir ||
      settings.pathOverrides.modsConfigPath ||
      settings.pathOverrides.workshopDir ||
      settings.pathOverrides.localModsDir ||
      settings.pathOverrides.rimpyDbDir
  );

  const applyOverrideUpdate = async (patch: Partial<PathOverrides>) => {
    const next: AppSettings = {
      ...settings,
      pathOverrides: {
        ...settings.pathOverrides,
        ...patch,
      },
    };
    await onSaveSettings(next, true);
  };

  const handleBrowse = async (field: PathFieldSpec) => {
    setPickingKey(field.key);
    try {
      const current =
        settings.pathOverrides[field.key] || field.detectedValue(paths) || null;
      const picked = await api.pickFolder(field.dialogTitle, current);
      if (!picked) return;
      if (field.key === "configDir") {
        await applyOverrideUpdate({ configDir: picked, modsConfigPath: null });
      } else {
        await applyOverrideUpdate({ [field.key]: picked });
      }
    } catch (e) {
      onNotify(`Folder selection failed: ${String(e)}`, "error");
    } finally {
      setPickingKey(null);
    }
  };

  const handleResetField = async (field: PathFieldSpec) => {
    if (field.key === "configDir") {
      await applyOverrideUpdate({ configDir: null, modsConfigPath: null });
    } else {
      await applyOverrideUpdate({ [field.key]: null });
    }
  };

  const handleResetAll = async () => {
    await onSaveSettings({ ...settings, pathOverrides: {} }, true);
  };

  return (
    <section className="paths-bar" aria-label="RimWorld Paths">
      <div className="paths-bar-grid">
        {PATH_FIELDS.map((field) => {
          const overrideVal =
            field.key === "configDir"
              ? settings.pathOverrides.configDir ||
                (settings.pathOverrides.modsConfigPath ? paths.configDir : null)
              : settings.pathOverrides[field.key];
          const effectiveVal = field.detectedValue(paths) || "";
          const isOverridden = Boolean(
            field.key === "configDir"
              ? settings.pathOverrides.configDir || settings.pathOverrides.modsConfigPath
              : settings.pathOverrides[field.key]
          );

          return (
            <div key={field.key} className="paths-bar-item">
              <span className="paths-bar-label" title={field.label}>
                {field.label}
                {isOverridden && <span className="paths-custom-dot" title="Custom override" />}
              </span>
              <input
                type="text"
                className="paths-bar-input mono"
                readOnly
                value={overrideVal || effectiveVal}
                placeholder={field.placeholder}
                title={overrideVal || effectiveVal || field.placeholder}
              />
              <button
                className="btn btn-xs"
                disabled={disabled || pickingKey !== null}
                onClick={() => handleBrowse(field)}
                title={`Browse for ${field.label}`}
              >
                <FolderSearch size={11} /> Browse...
              </button>
              <button
                className="btn btn-xs btn-icon"
                disabled={!effectiveVal}
                onClick={() => effectiveVal && onOpenFolder(effectiveVal)}
                title={`Open ${field.label} in Explorer`}
                aria-label={`Open ${field.label}`}
              >
                <FolderOpen size={11} />
              </button>
              <button
                className="btn btn-xs btn-icon"
                disabled={disabled || !isOverridden}
                onClick={() => handleResetField(field)}
                title={`Reset ${field.label} to Auto`}
                aria-label={`Reset ${field.label} to Auto`}
              >
                <RotateCcw size={11} />
              </button>
            </div>
          );
        })}

        <div className="paths-bar-actions">
          <button
            className="btn btn-xs"
            disabled={disabled || !hasAnyOverride}
            onClick={handleResetAll}
            title="Reset all path overrides back to automatic detection"
          >
            <RotateCcw size={11} /> Reset All to Auto
          </button>
        </div>
      </div>
    </section>
  );
};
