import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Database,
  ExternalLink,
  FolderOpen,
  FolderSearch,
  RefreshCw,
  RotateCcw,
  Settings,
  X,
} from "lucide-react";
import { api } from "../api";
import { PATH_FIELDS, type PathFieldSpec } from "./PathsBar";
import type {
  AppSettings,
  PathConfig,
  RuleDbStatus,
  RuleSource,
} from "../types";

interface RuleSourcesDrawerProps {
  initialTab?: "rules" | "paths";
  settings: AppSettings;
  paths: PathConfig;
  status: RuleDbStatus;
  onClose: () => void;
  onSaveSettings: (next: AppSettings, rescan: boolean) => Promise<void>;
  onSyncOpenDbs: (syncCommunity: boolean, syncSteam: boolean) => Promise<void>;
  onOpenFolder: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}

const RIMPY_WORKSHOP_URL = "https://steamcommunity.com/sharedfiles/filedetails/?id=1847679158";

const LAYER_META: Record<
  Exclude<RuleSource, "canonicalDlc">,
  { title: string; subtitle: string }
> = {
  aboutXml: {
    title: "Mod About/About.xml",
    subtitle: "Author-declared dependencies, loadAfter, loadBefore, and version-keyed rules",
  },
  rimPyDb: {
    title: "RimPy Steam Workshop Database (1847679158)",
    subtitle: "Auto-detected from local Workshop 294100\\1847679158 when subscribed",
  },
  communityRules: {
    title: "Open Community Rules (communityRules.json)",
    subtitle: "RimSort/Community-Rules-Database cached locally in RimDock app data",
  },
  steamDb: {
    title: "Open Steam Workshop DB (steamDB.json)",
    subtitle: "RimSort/Steam-Workshop-Database Workshop dependencies and ID lookup",
  },
  userRule: {
    title: "Local User Rules (userRules.json)",
    subtitle: "Your custom Load After, Load Before, Pin Top, and Pin Bottom rules",
  },
};

export const RuleSourcesDrawer: React.FC<RuleSourcesDrawerProps> = ({
  initialTab = "rules",
  settings,
  paths,
  status,
  onClose,
  onSaveSettings,
  onSyncOpenDbs,
  onOpenFolder,
  onOpenUrl,
  onNotify,
}) => {
  const [tab, setTab] = useState<"rules" | "paths">(initialTab);
  const [draft, setDraft] = useState<AppSettings>(() => JSON.parse(JSON.stringify(settings)));
  const [syncing, setSyncing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pickingPath, setPickingPath] = useState<string | null>(null);

  const handleBrowsePath = async (field: PathFieldSpec) => {
    setPickingPath(field.key);
    try {
      const current =
        draft.pathOverrides[field.key] || field.detectedValue(paths) || null;
      const picked = await api.pickFolder(field.dialogTitle, current);
      if (!picked) return;
      setDraft((prev) => ({
        ...prev,
        pathOverrides:
          field.key === "configDir"
            ? { ...prev.pathOverrides, configDir: picked, modsConfigPath: null }
            : { ...prev.pathOverrides, [field.key]: picked },
      }));
    } catch (e) {
      onNotify(`Folder picker failed: ${String(e)}`, "error");
    } finally {
      setPickingPath(null);
    }
  };

  const priorityLayers = draft.ruleDb.priorityOrder.filter(
    (s): s is Exclude<RuleSource, "canonicalDlc"> => s !== "canonicalDlc"
  );

  const isEnabled = (src: Exclude<RuleSource, "canonicalDlc">): boolean => {
    switch (src) {
      case "aboutXml":
        return draft.ruleDb.useAboutXml;
      case "rimPyDb":
        return draft.ruleDb.useRimpyDb;
      case "communityRules":
        return draft.ruleDb.useCommunityRules;
      case "steamDb":
        return draft.ruleDb.useSteamDb;
      case "userRule":
        return draft.ruleDb.useUserRules;
    }
  };

  const setEnabled = (src: Exclude<RuleSource, "canonicalDlc">, val: boolean) => {
    setDraft((prev) => ({
      ...prev,
      ruleDb: {
        ...prev.ruleDb,
        useAboutXml: src === "aboutXml" ? val : prev.ruleDb.useAboutXml,
        useRimpyDb: src === "rimPyDb" ? val : prev.ruleDb.useRimpyDb,
        useCommunityRules: src === "communityRules" ? val : prev.ruleDb.useCommunityRules,
        useSteamDb: src === "steamDb" ? val : prev.ruleDb.useSteamDb,
        useUserRules: src === "userRule" ? val : prev.ruleDb.useUserRules,
      },
    }));
  };

  const movePriority = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= priorityLayers.length) return;
    const nextOrder = [...priorityLayers];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(target, 0, moved);
    setDraft((prev) => ({
      ...prev,
      ruleDb: { ...prev.ruleDb, priorityOrder: nextOrder },
    }));
  };

  const handleSync = async (community: boolean, steam: boolean, key: string) => {
    setSyncing(key);
    try {
      await onSyncOpenDbs(community, steam);
    } finally {
      setSyncing(null);
    }
  };

  const handleApply = async (rescan: boolean) => {
    setSaving(true);
    try {
      await onSaveSettings(draft, rescan);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const formatTimestamp = (iso?: string | null) => {
    if (!iso) return "Not synced yet";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString();
  };

  const renderLayerStatus = (src: Exclude<RuleSource, "canonicalDlc">) => {
    switch (src) {
      case "aboutXml":
        return (
          <span style={{ fontSize: 11, color: "var(--ok)" }}>
            Always available from installed mods
          </span>
        );
      case "rimPyDb":
        return status.rimpyDbDetected ? (
          <div style={{ fontSize: 11, color: "var(--ok)" }}>
            Detected ({status.rimpyRulesCount.toLocaleString()} rules,{" "}
            {status.rimpySteamEntriesCount.toLocaleString()} Steam entries)
          </div>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Not subscribed locally
            </span>
            <button
              className="btn btn-xs"
              onClick={() => onOpenUrl(RIMPY_WORKSHOP_URL)}
            >
              <ExternalLink size={11} /> Subscribe on Workshop (1847679158)
            </button>
          </div>
        );
      case "communityRules":
        return (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <span
              style={{
                fontSize: 11,
                color: status.communityRulesCached ? "var(--ok)" : "var(--text-muted)",
              }}
            >
              {status.communityRulesCached
                ? `${status.communityRulesCount.toLocaleString()} mod rules · Synced ${formatTimestamp(status.communityRulesSyncedAt)}`
                : "Not cached yet"}
            </span>
            <button
              className="btn btn-xs"
              disabled={syncing !== null}
              onClick={() => handleSync(true, false, "cr")}
            >
              <RefreshCw size={11} className={syncing === "cr" ? "spin" : ""} />
              {syncing === "cr" ? "Syncing..." : "Sync Community Rules"}
            </button>
          </div>
        );
      case "steamDb":
        return (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <span
              style={{
                fontSize: 11,
                color: status.steamDbCached ? "var(--ok)" : "var(--text-muted)",
              }}
            >
              {status.steamDbCached
                ? `${status.steamDbEntriesCount.toLocaleString()} entries · Synced ${formatTimestamp(status.steamDbSyncedAt)}`
                : "Not cached yet"}
            </span>
            <button
              className="btn btn-xs"
              disabled={syncing !== null}
              onClick={() => handleSync(false, true, "sdb")}
            >
              <RefreshCw size={11} className={syncing === "sdb" ? "spin" : ""} />
              {syncing === "sdb" ? "Syncing..." : "Sync Steam DB"}
            </button>
          </div>
        );
      case "userRule":
        return (
          <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>
            {status.userRulesCount} custom mod rule{status.userRulesCount === 1 ? "" : "s"} active
          </span>
        );
    }
  };

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            {tab === "rules" ? <Database size={14} /> : <Settings size={14} />}
            <span>{tab === "rules" ? "Rule Sources" : "Settings & Paths"}</span>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <div className="tab-strip">
          <button
            className={`tab-btn ${tab === "rules" ? "active" : ""}`}
            onClick={() => setTab("rules")}
          >
            Sorting Rule Sources
          </button>
          <button
            className={`tab-btn ${tab === "paths" ? "active" : ""}`}
            onClick={() => setTab("paths")}
          >
            Paths &amp; Settings
          </button>
        </div>

        <div className="modal-body">
          {tab === "rules" ? (
            <>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                  Higher layers (bottom of list) win tie-breaks during cycle resolution.
                </div>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={syncing !== null}
                  onClick={() => handleSync(true, true, "both")}
                >
                  <RefreshCw size={12} className={syncing === "both" ? "spin" : ""} />
                  {syncing === "both" ? "Syncing..." : "Sync Open DBs"}
                </button>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {priorityLayers.map((src, idx) => (
                  <div key={src} className="detail-section">
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <label
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          cursor: "pointer",
                          fontWeight: 600,
                          fontSize: 12,
                        }}
                      >
                        <input
                          type="checkbox"
                          className="toggle-checkbox"
                          checked={isEnabled(src)}
                          onChange={(e) => setEnabled(src, e.target.checked)}
                        />
                        <span>
                          {idx + 1}. {LAYER_META[src].title}
                        </span>
                      </label>
                      <div style={{ display: "flex", gap: 2 }}>
                        <button
                          className="btn btn-icon btn-ghost"
                          disabled={idx === 0}
                          onClick={() => movePriority(idx, -1)}
                          title="Lower priority"
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          className="btn btn-icon btn-ghost"
                          disabled={idx === priorityLayers.length - 1}
                          onClick={() => movePriority(idx, 1)}
                          title="Higher priority"
                        >
                          <ArrowDown size={12} />
                        </button>
                      </div>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                      {LAYER_META[src].subtitle}
                    </div>
                    {renderLayerStatus(src)}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                  Leave any field blank to use automatic Steam &amp; RimWorld detection.
                </div>
                <button
                  className="btn btn-xs"
                  onClick={() => setDraft((prev) => ({ ...prev, pathOverrides: {} }))}
                >
                  <RotateCcw size={11} /> Reset All to Auto
                </button>
              </div>

              {PATH_FIELDS.map((field) => {
                const draftVal =
                  field.key === "configDir"
                    ? draft.pathOverrides.configDir || ""
                    : draft.pathOverrides[field.key] || "";
                const detected = field.detectedValue(paths) || "";
                const effectiveToOpen = draftVal || detected;
                const isOverridden = Boolean(
                  field.key === "configDir"
                    ? draft.pathOverrides.configDir || draft.pathOverrides.modsConfigPath
                    : draft.pathOverrides[field.key]
                );

                return (
                  <div key={field.key} className="field-group">
                    <label className="field-label">
                      {field.label}{" "}
                      <span className="mono" style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                        (Detected: {detected || "none"})
                      </span>
                    </label>
                    <div className="path-input-row">
                      <input
                        type="text"
                        className="text-input mono"
                        placeholder={detected || field.placeholder}
                        value={draftVal}
                        onChange={(e) => {
                          const v = e.target.value || null;
                          setDraft((p) => ({
                            ...p,
                            pathOverrides:
                              field.key === "configDir"
                                ? { ...p.pathOverrides, configDir: v, modsConfigPath: null }
                                : { ...p.pathOverrides, [field.key]: v },
                          }));
                        }}
                      />
                      <button
                        className="btn btn-sm"
                        disabled={pickingPath !== null}
                        onClick={() => handleBrowsePath(field)}
                        title={`Browse for ${field.label}`}
                      >
                        <FolderSearch size={12} /> Browse...
                      </button>
                      <button
                        className="btn btn-sm btn-icon"
                        disabled={!effectiveToOpen}
                        onClick={() => effectiveToOpen && onOpenFolder(effectiveToOpen)}
                        title={`Open ${field.label} in Explorer`}
                        aria-label={`Open ${field.label}`}
                      >
                        <FolderOpen size={12} />
                      </button>
                      <button
                        className="btn btn-sm btn-icon"
                        disabled={!isOverridden}
                        onClick={() =>
                          setDraft((p) => ({
                            ...p,
                            pathOverrides:
                              field.key === "configDir"
                                ? { ...p.pathOverrides, configDir: null, modsConfigPath: null }
                                : { ...p.pathOverrides, [field.key]: null },
                          }))
                        }
                        title={`Reset ${field.label} to Auto`}
                        aria-label={`Reset ${field.label} to Auto`}
                      >
                        <RotateCcw size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}

              <div className="detail-section">
                <div className="detail-section-hdr">Display</div>
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    cursor: "pointer",
                    fontSize: 12,
                    color: "var(--text-primary)",
                  }}
                >
                  <input
                    type="checkbox"
                    className="toggle-checkbox"
                    checked={draft.hideVersionWarnings}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        hideVersionWarnings: e.target.checked,
                      }))
                    }
                  />
                  <span>
                    Hide version warnings{" "}
                    <span style={{ color: "var(--text-secondary)", fontSize: 11 }}>
                      (suppresses outdated RimWorld version warnings while keeping real errors visible)
                    </span>
                  </span>
                </label>
              </div>

              <div className="detail-section">
                <div className="detail-section-hdr">Detected Environment</div>
                <div className="meta-table" style={{ padding: 0, border: "none", background: "transparent" }}>
                  <span className="meta-k">ModsConfig</span>
                  <span className="meta-v mono">{paths.modsConfigPath || "Not found"}</span>
                  <span className="meta-k">Executable</span>
                  <span className="meta-v mono">{paths.gameExecutable || "Steam URI"}</span>
                  <span className="meta-k">Saves Dir</span>
                  <span className="meta-v mono">{paths.savesDir || "Not found"}</span>
                  <span className="meta-k">Player.log</span>
                  <span className="meta-v mono">{paths.playerLogPath || "Not found"}</span>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={saving}
            onClick={() => handleApply(true)}
          >
            <CheckCircle2 size={13} /> {saving ? "Applying..." : "Apply & Rescan"}
          </button>
        </div>
      </div>
    </div>
  );
};
