import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  ExternalLink,
  FolderOpen,
  Pin,
  Play,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { api } from "./api";
import { ActionRail } from "./components/ActionRail";
import { BackupsModal } from "./components/BackupsModal";
import { LaunchArgsModal } from "./components/LaunchArgsModal";
import { ModColumn, type ColumnModItem } from "./components/ModColumn";
import { ModDetailsPanel } from "./components/ModDetailsPanel";
import { PathsBar } from "./components/PathsBar";
import { PlayerLogModal } from "./components/PlayerLogModal";
import { ProfilesModal } from "./components/ProfilesModal";
import { RuleSourcesDrawer } from "./components/RuleSourcesDrawer";
import { SavesModal } from "./components/SavesModal";
import { matchModSearch } from "./utils/search";
import { formatSimpleDiagnostic } from "./utils/simpleDiagnostics";
import type {
  AppSettings,
  DiagnosticIssue,
  DiagnosticSeverity,
  InactiveSortMode,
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
  launchArgs: [],
};

const EMPTY_USER_RULE: UserModRule = {
  loadAfter: [],
  loadBefore: [],
  loadTop: false,
  loadBottom: false,
  incompatibleWith: [],
  comment: null,
};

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
  const [inactiveSortMode, setInactiveSortMode] = useState<InactiveSortMode>("name");

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [showAllDiagnostics, setShowAllDiagnostics] = useState(false);
  const [pathsBarOpen, setPathsBarOpen] = useState(false);
  const [requestedDetailsTab, setRequestedDetailsTab] = useState<{
    tab: "description" | "rules" | "issues";
    nonce: number;
  } | null>(null);

  // Preview image cache (packageId -> data URL | null)
  const previewCacheRef = useRef<Map<string, string | null>>(new Map());
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // Modals
  const [rulesModalTab, setRulesModalTab] = useState<"rules" | "paths" | null>(null);
  const [profilesModalTab, setProfilesModalTab] = useState<"profiles" | "export" | "import" | null>(
    null
  );
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [savesOpen, setSavesOpen] = useState(false);
  const [playerLogOpen, setPlayerLogOpen] = useState(false);
  const [launchArgsOpen, setLaunchArgsOpen] = useState(false);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const toastIdRef = useRef(1);
  const analyzeTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string, kind: "info" | "success" | "error" = "info") => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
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
    const record = (pkgId: string, d: DiagnosticIssue) => {
      const prev = map.get(pkgId);
      if (!prev || rank(d.severity) > rank(prev.severity)) {
        const summary = settings.advancedMode
          ? d.message
          : formatSimpleDiagnostic(d, pkgId, modsById, paths.gameVersionShort);
        map.set(pkgId, { severity: d.severity, summary });
      }
    };
    for (const d of diagnostics) {
      record(d.packageId, d);
      if (d.kind === "incompatible" && d.targetPackageId) {
        record(d.targetPackageId, d);
      }
    }
    return map;
  }, [diagnostics, settings.advancedMode, modsById, paths.gameVersionShort]);

  const diagnosticCounts = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    for (const d of diagnostics) {
      if (d.severity === "error") errors++;
      else if (d.severity === "warning") warnings++;
    }
    return { errors, warnings };
  }, [diagnostics]);

  const activeDbSummary = useMemo(() => {
    const enabled: string[] = [];
    if (settings.ruleDb.useAboutXml) enabled.push("About.xml");
    if (settings.ruleDb.useRimpyDb && ruleDbStatus.rimpyDbDetected) enabled.push("RimPy DB");
    if (settings.ruleDb.useCommunityRules && ruleDbStatus.communityRulesCached) {
      enabled.push("Community Rules");
    }
    if (settings.ruleDb.useSteamDb && ruleDbStatus.steamDbCached) enabled.push("Steam DB");
    if (settings.ruleDb.useUserRules && ruleDbStatus.userRulesCount > 0) {
      enabled.push(`User (${ruleDbStatus.userRulesCount})`);
    }
    return enabled.length > 0 ? enabled.join(" · ") : "None";
  }, [settings.ruleDb, ruleDbStatus]);

  // Fetch About/Preview.png whenever inspectedId changes
  useEffect(() => {
    if (!inspectedId || !modsById.has(inspectedId)) {
      setPreviewUrl(null);
      return;
    }
    if (previewCacheRef.current.has(inspectedId)) {
      setPreviewUrl(previewCacheRef.current.get(inspectedId) ?? null);
      return;
    }
    let cancelled = false;
    api
      .getModPreview(inspectedId)
      .then((url) => {
        if (previewCacheRef.current.size > 120) {
          const firstKey = previewCacheRef.current.keys().next().value;
          if (firstKey) previewCacheRef.current.delete(firstKey);
        }
        previewCacheRef.current.set(inspectedId, url);
        if (!cancelled) setPreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPreviewUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [inspectedId, modsById]);

  const runScan = useCallback(
    async (showToast = false) => {
      setLoading(true);
      try {
        const res = await api.scanWorkspace();
        previewCacheRef.current.clear();
        setPaths(res.paths);
        setMods(res.mods);
        setActiveMods(res.activeMods);
        setSavedActiveMods(res.activeMods);
        setSettings({
          ...DEFAULT_SETTINGS,
          ...res.settings,
          launchArgs: res.settings.launchArgs ?? [],
        });
        setRuleDbStatus(res.ruleDbStatus);
        setUserRules(res.userRules);
        setExplanations(res.explanations);
        setDiagnostics(res.diagnostics);
        setScanDurationMs(res.scanDurationMs);

        // Preselect the first active mod if nothing is selected yet so the details pane feels alive immediately.
        setInspectedId((prev) => {
          if (prev && res.mods.some((m) => m.packageId === prev)) return prev;
          return res.activeMods[0] ?? res.mods[0]?.packageId ?? null;
        });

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

  // Close context menu / modals on Escape or outside click
  useEffect(() => {
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setContextMenu(null);
        setRulesModalTab(null);
        setProfilesModalTab(null);
        setBackupsOpen(false);
        setSavesOpen(false);
        setPlayerLogOpen(false);
        setLaunchArgsOpen(false);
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
    }, 100);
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

  // Ctrl+S save shortcut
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

  const handleSort = async () => {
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
      notify(`Sort failed: ${String(e)}`, "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreUnsaved = () => {
    updateActiveMods([...savedActiveMods]);
    notify("Reverted unsaved load-order changes.", "info");
  };

  const handleClearNonCore = () => {
    const coreOnly = activeMods.filter((id) => id === "ludeon.rimworld");
    const next = coreOnly.length > 0 ? coreOnly : ["ludeon.rimworld"];
    updateActiveMods(next);
    notify("Cleared all non-Core mods from Active list.", "info");
  };

  const handleLaunch = async (overrideArgs?: string[]) => {
    try {
      await api.launchRimworld(overrideArgs);
      notify("Launching RimWorld...", "info");
    } catch (e) {
      notify(`Launch failed: ${String(e)}`, "error");
    }
  };

  const handleToggleMode = async (advancedMode: boolean) => {
    if (settings.advancedMode === advancedMode) return;
    if (!advancedMode) {
      setShowAllDiagnostics(false);
    }
    const next = { ...settings, advancedMode };
    setSettings(next);
    try {
      await api.saveAppSettings(next);
    } catch {
      // Non-fatal preference save failure.
    }
  };

  const handleSaveLaunchArgs = async (args: string[]) => {
    const next = { ...settings, launchArgs: args };
    setSettings(next);
    try {
      await api.saveAppSettings(next);
      notify(
        args.length > 0
          ? `Saved launch arguments: ${args.join(" ")}`
          : "Cleared custom launch arguments.",
        "success"
      );
    } catch (e) {
      notify(`Failed to save launch arguments: ${String(e)}`, "error");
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

  const focusMod = (pkgId: string) => {
    setShowAllDiagnostics(false);
    setInspectedId(pkgId);
    setSelectedIds(new Set([pkgId]));
  };

  // Build Inactive & Active lists
  const activeSet = useMemo(() => new Set(activeMods), [activeMods]);

  const inactiveAll = useMemo<ColumnModItem[]>(() => {
    const gv = paths.gameVersionShort;
    const list = mods
      .filter((m) => !activeSet.has(m.packageId))
      .map((m) => {
        const versionSummary = !m.supportedForGameVersion
          ? m.supportedVersions.length > 0
            ? gv
              ? `Made for RimWorld ${m.supportedVersions.join(", ")} (installed: ${gv}).`
              : `Made for RimWorld ${m.supportedVersions.join(", ")}.`
            : gv
              ? `Does not declare support for RimWorld ${gv}.`
              : "Does not declare support for the installed RimWorld version."
          : undefined;
        return {
          packageId: m.packageId,
          modInfo: m,
          issueSeverity: !m.supportedForGameVersion
            ? ("warning" as DiagnosticSeverity)
            : m.hasDuplicateInstall
              ? ("warning" as DiagnosticSeverity)
              : null,
          issueSummary:
            versionSummary ??
            (m.hasDuplicateInstall
              ? "Multiple copies of this mod are installed."
              : undefined),
        };
      });

    list.sort((a, b) => {
      const ma = a.modInfo;
      const mb = b.modInfo;
      if (!ma || !mb) return a.packageId.localeCompare(b.packageId);
      if (inactiveSortMode === "author") {
        return (
          ma.author.toLowerCase().localeCompare(mb.author.toLowerCase()) ||
          ma.name.toLowerCase().localeCompare(mb.name.toLowerCase())
        );
      }
      if (inactiveSortMode === "folder") {
        return ma.folderPath.toLowerCase().localeCompare(mb.folderPath.toLowerCase());
      }
      return ma.name.toLowerCase().localeCompare(mb.name.toLowerCase());
    });
    return list;
  }, [mods, activeSet, inactiveSortMode, paths.gameVersionShort]);

  const activeAll = useMemo<ColumnModItem[]>(() => {
    const gv = paths.gameVersionShort;
    return activeMods.map((pkgId, idx) => {
      const modInfo = modsById.get(pkgId);
      const sev = severityByPkg.get(pkgId);
      const fallbackVersionSummary =
        modInfo && !modInfo.supportedForGameVersion
          ? modInfo.supportedVersions.length > 0
            ? gv
              ? `Made for RimWorld ${modInfo.supportedVersions.join(", ")} (installed: ${gv}).`
              : `Made for RimWorld ${modInfo.supportedVersions.join(", ")}.`
            : gv
              ? `Does not declare support for RimWorld ${gv}.`
              : "Does not declare support for the installed RimWorld version."
          : undefined;
      return {
        packageId: pkgId,
        modInfo,
        activeIndex: idx,
        issueSeverity:
          sev?.severity ??
          (!modInfo
            ? "error"
            : !modInfo.supportedForGameVersion || modInfo.hasDuplicateInstall
              ? "warning"
              : null),
        issueSummary:
          sev?.summary ??
          (!modInfo
            ? "Active in your load order, but not installed locally."
            : fallbackVersionSummary ??
              (modInfo.hasDuplicateInstall
                ? "Multiple copies of this mod are installed."
                : undefined)),
      };
    });
  }, [activeMods, modsById, severityByPkg, paths.gameVersionShort]);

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
      if (filter === "duplicates" && !m?.hasDuplicateInstall) return false;
      return matchModSearch(search, m, item.packageId);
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
      y: Math.min(e.clientY, window.innerHeight - 280),
      item,
      column,
    });
  };

  const hasPathOverrides = Boolean(
    settings.pathOverrides.gameDir ||
      settings.pathOverrides.configDir ||
      settings.pathOverrides.modsConfigPath ||
      settings.pathOverrides.workshopDir ||
      settings.pathOverrides.localModsDir ||
      settings.pathOverrides.rimpyDbDir
  );

  return (
    <div className="app-shell">
      {/* Compact 34px Native Top Header Bar */}
      <header className="top-bar">
        <div className="top-left">
          <span className="brand-title">RimDock</span>
          <span className="top-divider" />
          <span className="game-version-label" title={paths.gameVersionFull || undefined}>
            {paths.gameVersionFull
              ? `RimWorld ${paths.gameVersionFull}`
              : paths.gameVersionShort
                ? `RimWorld ${paths.gameVersionShort}`
                : "RimWorld"}
          </span>
          {settings.advancedMode && (
            <>
              <span className="top-divider" />
              <button
                className={`diag-btn ${
                  diagnosticCounts.errors > 0
                    ? "has-errors"
                    : diagnosticCounts.warnings > 0
                      ? "has-warnings"
                      : "clean"
                }`}
                onClick={() => setShowAllDiagnostics((v) => !v)}
                title="View all active load-order diagnostics"
              >
                {diagnosticCounts.errors > 0 ? (
                  <AlertCircle size={12} />
                ) : diagnosticCounts.warnings > 0 ? (
                  <AlertTriangle size={12} />
                ) : (
                  <CheckCircle2 size={12} />
                )}
                {diagnosticCounts.errors > 0
                  ? `${diagnosticCounts.errors} err · ${diagnosticCounts.warnings} warn`
                  : diagnosticCounts.warnings > 0
                    ? `${diagnosticCounts.warnings} warning${diagnosticCounts.warnings === 1 ? "" : "s"}`
                    : "Order OK"}
              </button>
              <button
                className={`diag-btn ${pathsBarOpen ? "active-toggle" : ""}`}
                onClick={() => setPathsBarOpen((v) => !v)}
                title="Show or hide RimWorld folder paths bar"
              >
                <FolderOpen size={12} />
                Paths
                {hasPathOverrides && <span className="paths-custom-dot" />}
                {pathsBarOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              </button>
            </>
          )}
        </div>

        <div className="top-right">
          {!settings.advancedMode && (
            <>
              <button
                className="btn"
                disabled={loading || busyAction !== null}
                onClick={handleSort}
                title="Sort active mods"
              >
                <ArrowUpDown size={13} />
                {busyAction === "sort" ? "Sorting..." : "Sort"}
              </button>

              <button
                className={`btn ${isDirty ? "btn-save-dirty" : ""}`}
                disabled={loading || busyAction !== null}
                onClick={handleSave}
                title="Save ModsConfig.xml (Ctrl+S)"
              >
                <Save size={13} />
                {busyAction === "save" ? "Saving..." : isDirty ? "Save*" : "Save"}
              </button>

              <button
                className="btn btn-primary"
                disabled={loading}
                onClick={() => handleLaunch()}
                title="Launch RimWorld"
              >
                <Play size={13} /> Run
              </button>
            </>
          )}

          <button
            className="btn"
            disabled={loading}
            onClick={() => runScan(true)}
            title="Rescan installed mods and ModsConfig.xml"
          >
            <RefreshCw size={13} className={loading ? "spin" : ""} /> Refresh
          </button>

          <span className="top-divider" />

          <div className="mode-switch" role="group" aria-label="Interface Mode">
            <button
              className={`mode-switch-btn ${!settings.advancedMode ? "active" : ""}`}
              onClick={() => handleToggleMode(false)}
            >
              Simple
            </button>
            <button
              className={`mode-switch-btn ${settings.advancedMode ? "active" : ""}`}
              onClick={() => handleToggleMode(true)}
            >
              Advanced
            </button>
          </div>
        </div>
      </header>

      {/* Toggleable Compact RimPy Paths Bar in Advanced Mode */}
      {settings.advancedMode && pathsBarOpen && (
        <PathsBar
          settings={settings}
          paths={paths}
          disabled={loading}
          onSaveSettings={handleSaveSettings}
          onOpenFolder={openFolder}
          onNotify={notify}
        />
      )}

      {/* Main Workspace: Persistent Left Preview Panel in BOTH Simple & Advanced Mode */}
      <main className={settings.advancedMode ? "workspace-advanced" : "workspace-simple"}>
        {/* Zone 1: Persistent Left Mod Details & Preview Panel */}
        <ModDetailsPanel
          advancedMode={settings.advancedMode}
          gameVersionShort={paths.gameVersionShort}
          inspectedId={inspectedId}
          previewUrl={previewUrl}
          requestedTab={requestedDetailsTab}
          modsById={modsById}
          activeMods={activeMods}
          explanations={explanations}
          diagnostics={diagnostics}
          userRules={userRules}
          showAllDiagnostics={showAllDiagnostics}
          onToggleShowAllDiagnostics={setShowAllDiagnostics}
          onInspectMod={focusMod}
          onActivateMod={(pkgId) => handleActivateIds([pkgId])}
          onSaveUserRule={handleSaveUserRule}
          onOpenFolder={openFolder}
          onOpenUrl={openUrl}
          onCopyText={copyText}
        />

        {/* Zone 2: Inactive List */}
        <ModColumn
          kind="inactive"
          title="Inactive"
          items={filteredInactive}
          totalCount={inactiveAll.length}
          search={inactiveSearch}
          onSearchChange={setInactiveSearch}
          filter={inactiveFilter}
          onFilterChange={setInactiveFilter}
          sortMode={settings.advancedMode ? inactiveSortMode : undefined}
          onSortModeChange={settings.advancedMode ? setInactiveSortMode : undefined}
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

        {/* Zone 3: Active List */}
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

        {/* Zone 4: Far-Right RimPy Vertical Utility Rail (Advanced Mode only) */}
        {settings.advancedMode && (
          <ActionRail
            loading={loading}
            busyAction={busyAction}
            isDirty={isDirty}
            hasConfigDir={Boolean(paths.configDir)}
            launchArgsCount={settings.launchArgs.length}
            onSort={handleSort}
            onSave={handleSave}
            onRestoreUnsaved={handleRestoreUnsaved}
            onClearNonCore={handleClearNonCore}
            onOpenProfiles={() => setProfilesModalTab("profiles")}
            onOpenFromSave={() => setSavesOpen(true)}
            onOpenImportExport={() => setProfilesModalTab("export")}
            onOpenBackups={() => setBackupsOpen(true)}
            onOpenRuleSources={() => setRulesModalTab("rules")}
            onOpenPlayerLog={() => setPlayerLogOpen(true)}
            onOpenSettingsPaths={() => setRulesModalTab("paths")}
            onOpenConfigFolder={() => paths.configDir && openFolder(paths.configDir)}
            onLaunch={() => handleLaunch()}
            onOpenLaunchArgs={() => setLaunchArgsOpen(true)}
          />
        )}
      </main>

      {/* Real Native 24px Bottom Status Bar */}
      <footer className="status-bar">
        <div className="status-bar-group">
          <span>{mods.length} mods</span>
          <span className="status-sep">·</span>
          <span>{activeMods.length} active</span>
          <span className="status-sep">·</span>
          <span className={isDirty ? "status-dirty" : "status-ok"}>
            {isDirty ? "Unsaved changes" : "Saved"}
          </span>
        </div>

        <div className="status-bar-group">
          <span>DB: {activeDbSummary}</span>
          {diagnosticCounts.errors > 0 && (
            <>
              <span className="status-sep">·</span>
              <span className="status-err">
                {diagnosticCounts.errors} error{diagnosticCounts.errors === 1 ? "" : "s"}
              </span>
            </>
          )}
          {diagnosticCounts.warnings > 0 && (
            <>
              <span className="status-sep">·</span>
              <span style={{ color: "var(--warn)" }}>
                {diagnosticCounts.warnings} warning{diagnosticCounts.warnings === 1 ? "" : "s"}
              </span>
            </>
          )}
          {scanDurationMs > 0 && (
            <>
              <span className="status-sep">·</span>
              <span className="mono">{scanDurationMs} ms</span>
            </>
          )}
        </div>
      </footer>

      {/* Native Right-Click Context Menu */}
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
            {contextMenu.column === "inactive" ? (
              <>
                <ArrowLeftRight size={13} /> Activate Mod
              </>
            ) : (
              <>
                <Trash2 size={13} /> Remove from Active
              </>
            )}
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
              <Database size={13} /> Inspect in Advanced Mode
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
              <FolderOpen size={13} /> Open Folder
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
              <ExternalLink size={13} /> Open Steam Workshop
            </button>
          )}

          <button
            className="context-item"
            onClick={() => {
              copyText(
                contextMenu.item.modInfo?.rawPackageId ?? contextMenu.item.packageId,
                "PackageId"
              );
              setContextMenu(null);
            }}
          >
            <Copy size={13} /> Copy PackageId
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
                    setInspectedId(contextMenu.item.packageId);
                    setShowAllDiagnostics(false);
                    setRequestedDetailsTab({ tab: "rules", nonce: Date.now() });
                    setContextMenu(null);
                  }}
                >
                  <ArrowUpDown size={13} /> Add Load Before / After Rule
                </button>
                <button
                  className="context-item"
                  onClick={() => {
                    const cur = userRules[contextMenu.item.packageId] ?? EMPTY_USER_RULE;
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
                    ? "Unpin Top"
                    : "Pin Top (User Rule)"}
                </button>
                <button
                  className="context-item"
                  onClick={() => {
                    const cur = userRules[contextMenu.item.packageId] ?? EMPTY_USER_RULE;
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
                    ? "Unpin Bottom"
                    : "Pin Bottom (User Rule)"}
                </button>
              </>
            )}
        </div>
      )}

      {/* Modals */}
      {rulesModalTab && (
        <RuleSourcesDrawer
          initialTab={rulesModalTab}
          settings={settings}
          paths={paths}
          status={ruleDbStatus}
          onClose={() => setRulesModalTab(null)}
          onSaveSettings={handleSaveSettings}
          onSyncOpenDbs={handleSyncOpenDbs}
          onOpenFolder={openFolder}
          onOpenUrl={openUrl}
          onNotify={notify}
        />
      )}

      {profilesModalTab && (
        <ProfilesModal
          initialTab={profilesModalTab}
          activeMods={activeMods}
          configDir={paths.configDir}
          onClose={() => setProfilesModalTab(null)}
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
            notify(`Restored ${fileName} (${cfg.activeMods.length} active mods).`, "success");
          }}
          onNotify={notify}
        />
      )}

      {savesOpen && (
        <SavesModal
          activeMods={activeMods}
          modsById={modsById}
          savesDir={paths.savesDir}
          onClose={() => setSavesOpen(false)}
          onApplyModList={(nextMods, label) => {
            updateActiveMods(nextMods);
            notify(`${label}. Click Save to write ModsConfig.xml.`, "success");
          }}
          onNotify={notify}
        />
      )}

      {playerLogOpen && (
        <PlayerLogModal
          modsById={modsById}
          defaultLogPath={paths.playerLogPath}
          onClose={() => setPlayerLogOpen(false)}
          onJumpToMod={focusMod}
          onOpenLogFile={openFolder}
          onNotify={notify}
        />
      )}

      {launchArgsOpen && (
        <LaunchArgsModal
          launchArgs={settings.launchArgs}
          gameExecutable={paths.gameExecutable}
          onClose={() => setLaunchArgsOpen(false)}
          onSaveArgs={handleSaveLaunchArgs}
          onSaveAndLaunch={async (args) => {
            await handleSaveLaunchArgs(args);
            await handleLaunch(args);
          }}
        />
      )}

      {/* Subtle Native Toasts */}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
