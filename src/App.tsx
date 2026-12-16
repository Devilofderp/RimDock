import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Copy,
  Database,
  ExternalLink,
  FolderOpen,
  History,
  Layers,
  Pin,
  Play,
  RefreshCw,
  Save,
  Sparkles,
} from "lucide-react";
import { api } from "./api";
import { BackupsModal } from "./components/BackupsModal";
import { InspectorPanel } from "./components/InspectorPanel";
import { ModColumn, type ColumnModItem } from "./components/ModColumn";
import { ProfilesModal } from "./components/ProfilesModal";
import { RuleSourcesDrawer } from "./components/RuleSourcesDrawer";
import type {
  AppSettings,
  DiagnosticIssue,
  DiagnosticSeverity,
  ModInfo,
  PathConfig,
  QuickFilter,
  RuleDbStatus,
  SortExplanation,
  UserModRule,
} from "./types";

interface ToastItem {
  id: number;
  message: string;
  kind: "info" | "success" | "error";
}

interface ContextMenuState {
  x: number;
  y: number;
  item: ColumnModItem;
  column: "inactive" | "active";
}

const DEFAULT_SETTINGS: AppSettings = {
  advancedMode: false,
  pathOverrides: {},
  ruleDb: {
    useAboutXml: true,
    useRimpyDb: true,
    useCommunityRules: true,
    useSteamDb: true,
    useUserRules: true,
    priorityOrder: ["steamDb", "communityRules", "rimPyDb", "aboutXml", "userRule"],
  },
  maxBackups: 30,
};

function fuzzyMatch(query: string, mod?: ModInfo, fallbackId?: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = mod
    ? `${mod.name} ${mod.packageId} ${mod.author} ${mod.publishedFileId ?? ""}`.toLowerCase()
    : (fallbackId ?? "").toLowerCase();
  // Match all whitespace-separated tokens, or subsequence fallback for single token.
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.every((t) => hay.includes(t))) {
    return true;
  }
  if (tokens.length === 1) {
    let idx = 0;
    for (const ch of q) {
      idx = hay.indexOf(ch, idx);
      if (idx === -1) return false;
      idx += 1;
    }
    return true;
  }
  return false;
}

export default function App() {
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [paths, setPaths] = useState<PathConfig>({});
  const [mods, setMods] = useState<ModInfo[]>([]);
  const [activeMods, setActiveMods] = useState<string[]>([]);
  const [savedActiveMods, setSavedActiveMods] = useState<string[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [ruleDbStatus, setRuleDbStatus] = useState<RuleDbStatus>({
    rimpyDbDetected: false,
    rimpyRulesCount: 0,
    rimpySteamEntriesCount: 0,
    communityRulesCached: false,
    communityRulesCount: 0,
    steamDbCached: false,
    steamDbEntriesCount: 0,
    userRulesCount: 0,
  });
  const [userRules, setUserRules] = useState<Record<string, UserModRule>>({});
  const [explanations, setExplanations] = useState<Record<string, SortExplanation>>({});
  const [diagnostics, setDiagnostics] = useState<DiagnosticIssue[]>([]);
  const [scanDurationMs, setScanDurationMs] = useState<number>(0);

  const [inactiveSearch, setInactiveSearch] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [inactiveFilter, setInactiveFilter] = useState<QuickFilter>("all");
  const [activeFilter, setActiveFilter] = useState<QuickFilter>("all");

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [showAllDiagnostics, setShowAllDiagnostics] = useState(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const toastIdRef = useRef(1);
  const analyzeTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string, kind: "info" | "success" | "error" = "info") => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const modsById = useMemo(() => {
    const map = new Map<string, ModInfo>();
    for (const m of mods) {
      map.set(m.packageId, m);
    }
    return map;
  }, [mods]);

  const isDirty = useMemo(() => {
    if (activeMods.length !== savedActiveMods.length) return true;
    for (let i = 0; i < activeMods.length; i++) {
      if (activeMods[i] !== savedActiveMods[i]) return true;
    }
    return false;
  }, [activeMods, savedActiveMods]);

  const severityByPkg = useMemo(() => {
    const map = new Map<string, { severity: DiagnosticSeverity; summary: string }>();
    const rank = (s: DiagnosticSeverity) => (s === "error" ? 3 : s === "warning" ? 2 : 1);
    for (const d of diagnostics) {
      const prev = map.get(d.packageId);
      if (!prev || rank(d.severity) > rank(prev.severity)) {
        map.set(d.packageId, { severity: d.severity, summary: d.message });
      }
    }
    return map;
  }, [diagnostics]);

  const diagnosticCounts = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    for (const d of diagnostics) {
      if (d.severity === "error") errors++;
      else if (d.severity === "warning") warnings++;
    }
    return { errors, warnings };
  }, [diagnostics]);

  const runScan = useCallback(
    async (showToast = false) => {
      setLoading(true);
      try {
        const res = await api.scanWorkspace();
        setPaths(res.paths);
        setMods(res.mods);
        setActiveMods(res.activeMods);
        setSavedActiveMods(res.activeMods);
        setSettings(res.settings);
        setRuleDbStatus(res.ruleDbStatus);
        setUserRules(res.userRules);
        setExplanations(res.explanations);
        setDiagnostics(res.diagnostics);
        setScanDurationMs(res.scanDurationMs);
        if (showToast) {
          notify(`Scanned ${res.mods.length} mods in ${res.scanDurationMs} ms.`, "success");
        }
      } catch (e) {
        notify(`Workspace scan failed: ${String(e)}`, "error");
      } finally {
        setLoading(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    runScan(false);
  }, [runScan]);

  // Close context menu on any outside click or Escape.
  useEffect(() => {
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setContextMenu(null);
        setDrawerOpen(false);
        setProfilesOpen(false);
        setBackupsOpen(false);
      }
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const scheduleAnalyze = useCallback((nextActive: string[]) => {
    if (analyzeTimerRef.current) {
      window.clearTimeout(analyzeTimerRef.current);
    }
    analyzeTimerRef.current = window.setTimeout(() => {
      api
        .analyzeMods(nextActive)
        .then((res) => {
          setExplanations(res.explanations);
          setDiagnostics(res.diagnostics);
        })
        .catch(() => {});
    }, 120);
  }, []);

  const updateActiveMods = useCallback(
    (nextActive: string[]) => {
      setActiveMods(nextActive);
      scheduleAnalyze(nextActive);
    },
    [scheduleAnalyze]
  );

  const handleSave = useCallback(async () => {
    setBusyAction("save");
    try {
      const backup = await api.saveModsConfig(activeMods);
      setSavedActiveMods([...activeMods]);
      notify(
        backup
          ? `Saved ${activeMods.length} active mods (backup ${backup.fileName}).`
          : `Saved ${activeMods.length} active mods.`,
        "success"
      );
    } catch (e) {
      notify(`Save failed: ${String(e)}`, "error");
    } finally {
      setBusyAction(null);
    }
  }, [activeMods, notify]);

  // Ctrl+S save shortcut.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleSave]);

  const handleAutoSort = async () => {
    setBusyAction("sort");
    try {
      const res = await api.sortMods(activeMods);
      setActiveMods(res.sortedActiveMods);
      setExplanations(res.explanations);
      setDiagnostics(res.diagnostics);
      const cycleNote =
        res.cyclesBroken > 0 ? ` · broke ${res.cyclesBroken} cycle(s)` : "";
      notify(
        `Sorted ${res.sortedActiveMods.length} mods in ${res.sortDurationMs} ms${cycleNote}.`,
        "success"
      );
    } catch (e) {
      notify(`Auto-Sort failed: ${String(e)}`, "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleLaunch = async () => {
    try {
      await api.launchRimworld();
      notify("Launching RimWorld...", "info");
    } catch (e) {
      notify(`Launch failed: ${String(e)}`, "error");
    }
  };

  const handleToggleMode = async (advancedMode: boolean) => {
    if (settings.advancedMode === advancedMode) return;
    const next = { ...settings, advancedMode };
    setSettings(next);
    try {
      await api.saveAppSettings(next);
    } catch {
      // Non-fatal UI preference persist failure.
    }
  };

  const handleActivateIds = (ids: string[], insertAtIndex?: number) => {
    const currentSet = new Set(activeMods);
    const toAdd = ids.filter((id) => !currentSet.has(id));
    if (toAdd.length === 0) return;
    const next = [...activeMods];
    if (insertAtIndex !== undefined && insertAtIndex >= 0 && insertAtIndex <= next.length) {
      next.splice(insertAtIndex, 0, ...toAdd);
    } else {
      next.push(...toAdd);
    }
    updateActiveMods(next);
  };

  const handleDeactivateIds = (ids: string[]) => {
    const removeSet = new Set(ids.filter((id) => id !== "ludeon.rimworld"));
    if (removeSet.size === 0) {
      if (ids.includes("ludeon.rimworld")) {
        notify("RimWorld Core must remain active.", "info");
      }
      return;
    }
    const next = activeMods.filter((id) => !removeSet.has(id));
    updateActiveMods(next);
  };

  const handleReorderActive = (draggedIds: string[], targetIndex: number) => {
    const dragSet = new Set(draggedIds);
    const moved = activeMods.filter((id) => dragSet.has(id));
    if (moved.length === 0) return;

    // Count how many moved items were originally before targetIndex to adjust splice position cleanly.
    let beforeCount = 0;
    for (let i = 0; i < Math.min(targetIndex, activeMods.length); i++) {
      if (dragSet.has(activeMods[i])) beforeCount++;
    }

    const remaining = activeMods.filter((id) => !dragSet.has(id));
    const clampedIndex = Math.max(0, Math.min(targetIndex - beforeCount, remaining.length));
    remaining.splice(clampedIndex, 0, ...moved);
    updateActiveMods(remaining);
  };

  const handleSaveUserRule = async (pkgId: string, rule: UserModRule) => {
    try {
      const res = await api.saveUserRule(pkgId, rule);
      setUserRules(res.userRules);
      setRuleDbStatus(res.ruleDbStatus);
      scheduleAnalyze(activeMods);
      notify("Saved custom user rule.", "success");
    } catch (e) {
      notify(`Failed to save user rule: ${String(e)}`, "error");
    }
  };

  const handleSaveSettings = async (next: AppSettings, rescan: boolean) => {
    try {
      await api.saveAppSettings(next);
      setSettings(next);
      if (rescan) {
        await runScan(true);
      } else {
        scheduleAnalyze(activeMods);
        notify("Settings updated.", "success");
      }
    } catch (e) {
      notify(`Failed to save settings: ${String(e)}`, "error");
    }
  };

  const handleSyncOpenDbs = async (syncCommunity: boolean, syncSteam: boolean) => {
    try {
      const status = await api.syncRuleDatabases(syncCommunity, syncSteam);
      setRuleDbStatus(status);
      scheduleAnalyze(activeMods);
      notify("Synced open sorting databases.", "success");
    } catch (e) {
      notify(`Database sync failed: ${String(e)}`, "error");
    }
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    notify(`Copied ${label}.`, "info");
  };

  const openFolder = (path: string) => {
    api.openPathInExplorer(path).catch((e) => notify(String(e), "error"));
  };

  const openUrl = (url: string) => {
    api.openExternalUrl(url).catch((e) => notify(String(e), "error"));
  };

  // Build Inactive & Active column item lists.
  const activeSet = useMemo(() => new Set(activeMods), [activeMods]);

  const inactiveAll = useMemo<ColumnModItem[]>(() => {
    return mods
      .filter((m) => !activeSet.has(m.packageId))
      .map((m) => ({
        packageId: m.packageId,
        modInfo: m,
        issueSeverity: !m.supportedForGameVersion ? "warning" : null,
        issueSummary: !m.supportedForGameVersion
          ? `Targets ${m.supportedVersions.join(", ") || "unknown"}`
          : undefined,
      }));
  }, [mods, activeSet]);

  const activeAll = useMemo<ColumnModItem[]>(() => {
    return activeMods.map((pkgId, idx) => {
      const modInfo = modsById.get(pkgId);
      const sev = severityByPkg.get(pkgId);
      return {
        packageId: pkgId,
        modInfo,
        activeIndex: idx,
        issueSeverity: sev?.severity ?? (!modInfo ? "warning" : null),
        issueSummary: sev?.summary ?? (!modInfo ? "Not installed locally" : undefined),
      };
    });
  }, [activeMods, modsById, severityByPkg]);

  const applyColumnFilters = (
    items: ColumnModItem[],
    search: string,
    filter: QuickFilter
  ): ColumnModItem[] => {
    return items.filter((item) => {
      const m = item.modInfo;
      if (filter === "dlc" && !(m?.isCore || m?.isDlc)) return false;
      if (filter === "outdated" && (!m || m.supportedForGameVersion)) return false;
      if (filter === "issues" && !item.issueSeverity) return false;
      return fuzzyMatch(search, m, item.packageId);
    });
  };

  const filteredInactive = useMemo(
    () => applyColumnFilters(inactiveAll, inactiveSearch, inactiveFilter),
    [inactiveAll, inactiveSearch, inactiveFilter]
  );

  const filteredActive = useMemo(
    () => applyColumnFilters(activeAll, activeSearch, activeFilter),
    [activeAll, activeSearch, activeFilter]
  );

  const handleContextMenu = (
    e: React.MouseEvent,
    item: ColumnModItem,
    column: "inactive" | "active"
  ) => {
    e.preventDefault();
    setInspectedId(item.packageId);
    setSelectedIds(new Set([item.packageId]));
    setContextMenu({
      x: Math.min(e.clientX, window.innerWidth - 220),
      y: Math.min(e.clientY, window.innerHeight - 250),
      item,
      column,
    });
  };

  return (
    <div className="app-shell">
      {/* Top Action Bar */}
      <header className="top-bar">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <circle
                cx="12"
                cy="12"
                r="8.2"
                stroke="#38bdf8"
                strokeWidth="2.1"
                strokeDasharray="38 14"
              />
              <circle cx="17.3" cy="6.6" r="2.2" fill="#f59e0b" />
              <circle cx="12" cy="12" r="3.4" fill="#e6edf6" />
              <circle cx="12" cy="12" r="1.4" fill="#0ea5e9" />
            </svg>
          </div>
          <div className="brand-title-wrap">
            <span className="brand-title">RimDock</span>
            {paths.gameVersionShort && (
              <span className="version-pill" title={paths.gameVersionFull || undefined}>
                RimWorld {paths.gameVersionShort}
              </span>
            )}
            <span className="stats-chip">
              <strong>{activeMods.length}</strong> Active / <strong>{mods.length}</strong> Total
              {scanDurationMs > 0 && (
                <span style={{ color: "var(--text-muted)" }}>· {scanDurationMs} ms</span>
              )}
            </span>
          </div>
        </div>

        <div className="actions-group">
          <button
            className="btn btn-primary"
            disabled={loading || busyAction !== null}
            onClick={handleAutoSort}
            title="Sort active mods using enabled rule layers"
          >
            <Sparkles size={14} />
            {busyAction === "sort" ? "Sorting..." : "Auto-Sort"}
          </button>

          <button
            className={`btn ${isDirty ? "btn-save-dirty" : ""}`}
            disabled={loading || busyAction !== null}
            onClick={handleSave}
            title="Atomically save ModsConfig.xml (creates automatic rolling backup)"
          >
            <Save size={14} />
            {busyAction === "save" ? "Saving..." : isDirty ? "Save*" : "Save"}
          </button>

          <button
            className="btn btn-launch"
            disabled={loading}
            onClick={handleLaunch}
            title="Launch RimWorld"
          >
            <Play size={14} /> Launch RimWorld
          </button>

          <div className="mode-toggle" role="group" aria-label="Interface Mode">
            <button
              className={`mode-toggle-btn ${!settings.advancedMode ? "active" : ""}`}
              onClick={() => handleToggleMode(false)}
            >
              Simple
            </button>
            <button
              className={`mode-toggle-btn ${settings.advancedMode ? "active" : ""}`}
              onClick={() => handleToggleMode(true)}
            >
              Advanced
            </button>
          </div>
        </div>
      </header>

      {/* Advanced Mode Utility Strip */}
      {settings.advancedMode && (
        <div className="advanced-strip">
          <div className="advanced-strip-left">
            <button className="btn btn-sm" onClick={() => setDrawerOpen(true)}>
              <Database size={13} /> Rule Sources & Paths
            </button>
            <button className="btn btn-sm" onClick={() => setProfilesOpen(true)}>
              <Layers size={13} /> Profiles & Import/Export
            </button>
            <button className="btn btn-sm" onClick={() => setBackupsOpen(true)}>
              <History size={13} /> Backups
            </button>
            <button
              className="btn btn-sm"
              disabled={loading}
              onClick={() => runScan(true)}
            >
              <RefreshCw size={13} /> Rescan
            </button>
            {paths.configDir && (
              <button
                className="btn btn-sm"
                onClick={() => openFolder(paths.configDir!)}
              >
                <FolderOpen size={13} /> Config Folder
              </button>
            )}
          </div>

          <div className="advanced-strip-right">
            {diagnosticCounts.errors > 0 && (
              <button
                className="diag-summary-pill err"
                onClick={() => setShowAllDiagnostics(true)}
              >
                <AlertCircle size={12} /> {diagnosticCounts.errors} Error
                {diagnosticCounts.errors === 1 ? "" : "s"}
              </button>
            )}
            {diagnosticCounts.warnings > 0 && (
              <button
                className="diag-summary-pill warn"
                onClick={() => setShowAllDiagnostics(true)}
              >
                <AlertTriangle size={12} /> {diagnosticCounts.warnings} Warning
                {diagnosticCounts.warnings === 1 ? "" : "s"}
              </button>
            )}
            {diagnosticCounts.errors === 0 && diagnosticCounts.warnings === 0 && (
              <button
                className="diag-summary-pill clean"
                onClick={() => setShowAllDiagnostics(true)}
              >
                <CheckCircle2 size={12} /> Clean Order
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <main className={`workspace ${settings.advancedMode ? "advanced" : ""}`}>
        <ModColumn
          kind="inactive"
          title="Inactive"
          items={filteredInactive}
          totalCount={inactiveAll.length}
          search={inactiveSearch}
          onSearchChange={setInactiveSearch}
          filter={inactiveFilter}
          onFilterChange={setInactiveFilter}
          selectedIds={selectedIds}
          inspectedId={inspectedId}
          userRules={userRules}
          gameVersionShort={paths.gameVersionShort}
          onSelect={(ids, primary) => {
            setSelectedIds(ids);
            if (primary) {
              setInspectedId(primary);
              setShowAllDiagnostics(false);
            }
          }}
          onTransfer={(ids) => handleActivateIds(ids)}
          onContextMenu={handleContextMenu}
        />

        <ModColumn
          kind="active"
          title="Active"
          items={filteredActive}
          totalCount={activeAll.length}
          search={activeSearch}
          onSearchChange={setActiveSearch}
          filter={activeFilter}
          onFilterChange={setActiveFilter}
          selectedIds={selectedIds}
          inspectedId={inspectedId}
          userRules={userRules}
          gameVersionShort={paths.gameVersionShort}
          onSelect={(ids, primary) => {
            setSelectedIds(ids);
            if (primary) {
              setInspectedId(primary);
              setShowAllDiagnostics(false);
            }
          }}
          onTransfer={(ids, insertAt) => {
            // If coming from Inactive (drag into Active row), insertAt is set; if double-click/button from Active, deactivate.
            const fromInactive = ids.some((id) => !activeSet.has(id));
            if (fromInactive) {
              handleActivateIds(ids, insertAt);
            } else {
              handleDeactivateIds(ids);
            }
          }}
          onReorderActive={handleReorderActive}
          onContextMenu={handleContextMenu}
        />

        {settings.advancedMode && (
          <InspectorPanel
            inspectedId={inspectedId}
            modsById={modsById}
            activeMods={activeMods}
            explanations={explanations}
            diagnostics={diagnostics}
            userRules={userRules}
            showAllDiagnostics={showAllDiagnostics}
            onToggleShowAllDiagnostics={setShowAllDiagnostics}
            onInspectMod={(pkgId) => {
              setInspectedId(pkgId);
              setSelectedIds(new Set([pkgId]));
            }}
            onActivateMod={(pkgId) => handleActivateIds([pkgId])}
            onSaveUserRule={handleSaveUserRule}
            onOpenFolder={openFolder}
            onOpenUrl={openUrl}
            onCopyText={copyText}
          />
        )}
      </main>

      {/* Context Menu */}
      {contextMenu && (
        <div
          className="context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="context-item"
            onClick={() => {
              if (contextMenu.column === "inactive") {
                handleActivateIds([contextMenu.item.packageId]);
              } else {
                handleDeactivateIds([contextMenu.item.packageId]);
              }
              setContextMenu(null);
            }}
          >
            <ArrowLeftRight size={13} />
            {contextMenu.column === "inactive" ? "Activate Mod" : "Deactivate Mod"}
          </button>

          {!settings.advancedMode && (
            <button
              className="context-item"
              onClick={() => {
                setInspectedId(contextMenu.item.packageId);
                handleToggleMode(true);
                setContextMenu(null);
              }}
            >
              <Database size={13} /> Inspect Rules (Advanced)
            </button>
          )}

          <div className="context-sep" />

          {contextMenu.item.modInfo && (
            <button
              className="context-item"
              onClick={() => {
                openFolder(contextMenu.item.modInfo!.folderPath);
                setContextMenu(null);
              }}
            >
              <FolderOpen size={13} /> Open Mod Folder
            </button>
          )}

          {contextMenu.item.modInfo?.publishedFileId && (
            <button
              className="context-item"
              onClick={() => {
                openUrl(
                  `https://steamcommunity.com/sharedfiles/filedetails/?id=${
                    contextMenu.item.modInfo!.publishedFileId
                  }`
                );
                setContextMenu(null);
              }}
            >
              <ExternalLink size={13} /> Open Steam Workshop Page
            </button>
          )}

          <button
            className="context-item"
            onClick={() => {
              copyText(
                contextMenu.item.modInfo?.rawPackageId ?? contextMenu.item.packageId,
                "Package ID"
              );
              setContextMenu(null);
            }}
          >
            <Copy size={13} /> Copy Package ID
          </button>

          {settings.advancedMode &&
            contextMenu.item.modInfo &&
            !contextMenu.item.modInfo.isCore &&
            !contextMenu.item.modInfo.isDlc && (
              <>
                <div className="context-sep" />
                <button
                  className="context-item"
                  onClick={() => {
                    const cur = userRules[contextMenu.item.packageId] ?? {
                      loadAfter: [],
                      loadBefore: [],
                      loadTop: false,
                      loadBottom: false,
                      incompatibleWith: [],
                      comment: null,
                    };
                    handleSaveUserRule(contextMenu.item.packageId, {
                      ...cur,
                      loadTop: !cur.loadTop,
                      loadBottom: false,
                    });
                    setContextMenu(null);
                  }}
                >
                  <Pin size={13} />
                  {userRules[contextMenu.item.packageId]?.loadTop
                    ? "Unpin from Top"
                    : "Pin Top (User Rule)"}
                </button>
                <button
                  className="context-item"
                  onClick={() => {
                    const cur = userRules[contextMenu.item.packageId] ?? {
                      loadAfter: [],
                      loadBefore: [],
                      loadTop: false,
                      loadBottom: false,
                      incompatibleWith: [],
                      comment: null,
                    };
                    handleSaveUserRule(contextMenu.item.packageId, {
                      ...cur,
                      loadBottom: !cur.loadBottom,
                      loadTop: false,
                    });
                    setContextMenu(null);
                  }}
                >
                  <Pin size={13} />
                  {userRules[contextMenu.item.packageId]?.loadBottom
                    ? "Unpin from Bottom"
                    : "Pin Bottom (User Rule)"}
                </button>
              </>
            )}
        </div>
      )}

      {/* Drawers & Modals */}
      {drawerOpen && (
        <RuleSourcesDrawer
          settings={settings}
          paths={paths}
          status={ruleDbStatus}
          onClose={() => setDrawerOpen(false)}
          onSaveSettings={handleSaveSettings}
          onSyncOpenDbs={handleSyncOpenDbs}
          onOpenUrl={openUrl}
        />
      )}

      {profilesOpen && (
        <ProfilesModal
          activeMods={activeMods}
          onClose={() => setProfilesOpen(false)}
          onApplyModList={(nextMods, label) => {
            updateActiveMods(nextMods);
            notify(`${label}. Click Save to write ModsConfig.xml.`, "success");
          }}
          onNotify={notify}
        />
      )}

      {backupsOpen && (
        <BackupsModal
          onClose={() => setBackupsOpen(false)}
          onRestored={(cfg, fileName) => {
            setActiveMods(cfg.activeMods);
            setSavedActiveMods(cfg.activeMods);
            scheduleAnalyze(cfg.activeMods);
            notify(`Restored ${fileName} (${cfg.activeMods.length} mods).`, "success");
          }}
          onNotify={notify}
        />
      )}

      {/* Toasts */}
      <div className="toast-container">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
