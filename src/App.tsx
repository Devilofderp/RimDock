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
  FileCode2,
  FolderOpen,
  Layers,
  Palette,
  Pin,
  Play,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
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
import { SavePresetModal } from "./components/SavePresetModal";
import { SavesModal } from "./components/SavesModal";
import {
  UnsubscribeModal,
  type UnsubscribeTargetMod,
} from "./components/UnsubscribeModal";
import { MOD_COLOR_PRESETS } from "./utils/modColors";
import { matchModSearch } from "./utils/search";
import { formatSimpleDiagnostic } from "./utils/simpleDiagnostics";
import type {
  AppSettings,
  DiagnosticIssue,
  DiagnosticSeverity,
  InactiveSortMode,
  ModInfo,
  ModProfile,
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
  targetIds: string[];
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
  modColors: {},
  hideVersionWarnings: false,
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
  const [pathsBarOpen, setPathsBarOpen] = useState(true);
  const [presets, setPresets] = useState<ModProfile[]>([]);
  const [presetsMenuOpen, setPresetsMenuOpen] = useState(false);
  const [savePresetOpen, setSavePresetOpen] = useState(false);
  const [unsubTargets, setUnsubTargets] = useState<UnsubscribeTargetMod[] | null>(null);
  const [unsubBusy, setUnsubBusy] = useState(false);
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

  const visibleDiagnostics = useMemo(
    () =>
      settings.hideVersionWarnings
        ? diagnostics.filter((d) => d.kind !== "versionMismatch")
        : diagnostics,
    [diagnostics, settings.hideVersionWarnings]
  );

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
    for (const d of visibleDiagnostics) {
      record(d.packageId, d);
      if (d.kind === "incompatible" && d.targetPackageId) {
        record(d.targetPackageId, d);
      }
    }
    return map;
  }, [visibleDiagnostics, settings.advancedMode, modsById, paths.gameVersionShort]);

  const diagnosticCounts = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    for (const d of visibleDiagnostics) {
      if (d.severity === "error") errors++;
      else if (d.severity === "warning") warnings++;
    }
    return { errors, warnings };
  }, [visibleDiagnostics]);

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

  const refreshPresets = useCallback(async () => {
    try {
      setPresets(await api.listProfiles());
    } catch {
      // Non-fatal preset list refresh failure.
    }
  }, []);

  const runScan = useCallback(
    async (showToast = false) => {
      setLoading(true);
      try {
        const [res, profileList] = await Promise.all([
          api.scanWorkspace(),
          api.listProfiles().catch(() => [] as ModProfile[]),
        ]);
        previewCacheRef.current.clear();
        setPaths(res.paths);
        setMods(res.mods);
        setActiveMods(res.activeMods);
        setSavedActiveMods(res.activeMods);
        setSettings({
          ...DEFAULT_SETTINGS,
          ...res.settings,
          launchArgs: res.settings.launchArgs ?? [],
          modColors: res.settings.modColors ?? {},
          hideVersionWarnings: res.settings.hideVersionWarnings ?? false,
        });
        setPresets(profileList);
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

  // Close context menu / popovers / modals on Escape or outside click
  useEffect(() => {
    const close = () => {
      setContextMenu(null);
      setPresetsMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setContextMenu(null);
        setPresetsMenuOpen(false);
        setRulesModalTab(null);
        setProfilesModalTab(null);
        setBackupsOpen(false);
        setSavesOpen(false);
        setPlayerLogOpen(false);
        setLaunchArgsOpen(false);
        setSavePresetOpen(false);
        if (!unsubBusy) {
          setUnsubTargets(null);
        }
      }
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [unsubBusy]);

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
      const shownDiags = settings.hideVersionWarnings
        ? res.diagnostics.filter((d) => d.kind !== "versionMismatch")
        : res.diagnostics;
      const errCount = shownDiags.filter((d) => d.severity === "error").length;
      const warnCount = shownDiags.filter((d) => d.severity === "warning").length;
      const parts = [`Sorted ${res.sortedActiveMods.length} mods in ${res.sortDurationMs} ms`];
      if (res.cyclesBroken > 0) parts.push(`broke ${res.cyclesBroken} cycle(s)`);
      if (errCount > 0) parts.push(`${errCount} error${errCount === 1 ? "" : "s"}`);
      if (warnCount > 0) parts.push(`${warnCount} warning${warnCount === 1 ? "" : "s"}`);
      notify(`${parts.join(" · ")}.`, "success");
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
    if (advancedMode) {
      setPathsBarOpen(true);
    } else {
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

  const handleToggleHideVersionWarnings = async (hideVersionWarnings: boolean) => {
    const next = { ...settings, hideVersionWarnings };
    setSettings(next);
    try {
      await api.saveAppSettings(next);
    } catch {
      // Non-fatal preference save failure.
    }
  };

  const handleSetModColors = async (pkgIds: string[], hex: string | null) => {
    const nextColors = { ...settings.modColors };
    for (const id of pkgIds) {
      const key = id.toLowerCase();
      if (hex) {
        nextColors[key] = hex;
      } else {
        delete nextColors[key];
      }
    }
    const next = { ...settings, modColors: nextColors };
    setSettings(next);
    try {
      await api.saveAppSettings(next);
    } catch (e) {
      notify(`Failed to save mod color: ${String(e)}`, "error");
    }
  };

  const handleSavePreset = async (name: string, modsToSave: string[]) => {
    await api.saveProfile(name, modsToSave);
    await refreshPresets();
  };

  const handleConfirmUnsubscribe = async () => {
    if (!unsubTargets || unsubTargets.length === 0 || unsubBusy) return;
    setUnsubBusy(true);
    try {
      const pfids = unsubTargets.map((t) => t.publishedFileId);
      const res = await api.unsubscribeWorkshopItems(pfids);
      const unsubPfidSet = new Set(res.unsubscribed);
      const removedPkgSet = new Set(
        unsubTargets
          .filter((t) => unsubPfidSet.has(t.publishedFileId))
          .map((t) => t.packageId)
      );

      let nextActive = activeMods;
      if (removedPkgSet.size > 0) {
        nextActive = activeMods.filter((id) => !removedPkgSet.has(id));
      }

      if (res.unsubscribed.length > 0) {
        // Rescan installed mods while removing unsubscribed mods from activeMods cleanly.
        const scan = await api.scanWorkspace();
        previewCacheRef.current.clear();
        setPaths(scan.paths);
        setMods(scan.mods);
        setActiveMods(nextActive);
        setSavedActiveMods(scan.activeMods);
        setRuleDbStatus(scan.ruleDbStatus);
        setUserRules(scan.userRules);
        setScanDurationMs(scan.scanDurationMs);
        setSelectedIds((prev) => {
          const nextSel = new Set<string>();
          for (const id of prev) {
            if (!removedPkgSet.has(id)) nextSel.add(id);
          }
          return nextSel;
        });
        setInspectedId((prev) => {
          if (prev && !removedPkgSet.has(prev) && scan.mods.some((m) => m.packageId === prev)) {
            return prev;
          }
          return nextActive[0] ?? scan.mods[0]?.packageId ?? null;
        });
        scheduleAnalyze(nextActive);
      }

      setUnsubTargets(null);
      notify(res.message, res.failed.length === 0 ? "success" : "error");
    } catch (e) {
      notify(`Unsubscribe failed: ${String(e)}`, "error");
    } finally {
      setUnsubBusy(false);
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
    const hideVer = settings.hideVersionWarnings;
    const list = mods
      .filter((m) => !activeSet.has(m.packageId))
      .map((m) => {
        const versionWarn = !hideVer && !m.supportedForGameVersion;
        const versionSummary = versionWarn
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
          issueSeverity: versionWarn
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
  }, [mods, activeSet, inactiveSortMode, paths.gameVersionShort, settings.hideVersionWarnings]);

  const activeAll = useMemo<ColumnModItem[]>(() => {
    const gv = paths.gameVersionShort;
    const hideVer = settings.hideVersionWarnings;
    return activeMods.map((pkgId, idx) => {
      const modInfo = modsById.get(pkgId);
      const sev = severityByPkg.get(pkgId);
      const versionWarn = Boolean(modInfo && !hideVer && !modInfo.supportedForGameVersion);
      const fallbackVersionSummary = versionWarn && modInfo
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
            : versionWarn || modInfo.hasDuplicateInstall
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
  }, [activeMods, modsById, severityByPkg, paths.gameVersionShort, settings.hideVersionWarnings]);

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
    setPresetsMenuOpen(false);
    setInspectedId(item.packageId);

    const columnItems = column === "inactive" ? filteredInactive : filteredActive;
    let targetIds: string[];
    if (selectedIds.has(item.packageId)) {
      const selectedInColumn = columnItems
        .filter((it) => selectedIds.has(it.packageId))
        .map((it) => it.packageId);
      targetIds = selectedInColumn.length > 0 ? selectedInColumn : [item.packageId];
    } else {
      targetIds = [item.packageId];
      setSelectedIds(new Set(targetIds));
    }

    setContextMenu({
      x: Math.min(e.clientX, window.innerWidth - 260),
      y: Math.min(e.clientY, window.innerHeight - 380),
      item,
      column,
      targetIds,
    });
  };

  const contextWorkshopTargets = useMemo<UnsubscribeTargetMod[]>(() => {
    if (!contextMenu) return [];
    const seen = new Set<string>();
    const out: UnsubscribeTargetMod[] = [];
    for (const pkgId of contextMenu.targetIds) {
      const mod = modsById.get(pkgId);
      const pfid = mod?.publishedFileId?.trim();
      if (!mod || !pfid || seen.has(pfid)) continue;
      seen.add(pfid);
      out.push({
        packageId: pkgId,
        name: mod.name,
        publishedFileId: pfid,
        isActive: activeSet.has(pkgId),
      });
    }
    return out;
  }, [contextMenu, modsById, activeSet]);

  const contextSharedColor = useMemo(() => {
    if (!contextMenu || contextMenu.targetIds.length === 0) return null;
    const first = settings.modColors[contextMenu.targetIds[0]] ?? null;
    if (!first) return null;
    for (const id of contextMenu.targetIds) {
      if ((settings.modColors[id] ?? null) !== first) return null;
    }
    return first;
  }, [contextMenu, settings.modColors]);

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
                  ? diagnosticCounts.warnings > 0
                    ? `${diagnosticCounts.errors} err · ${diagnosticCounts.warnings} warn`
                    : `${diagnosticCounts.errors} error${diagnosticCounts.errors === 1 ? "" : "s"}`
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
          {/* Presets Menu (First-class in BOTH Simple & Advanced Mode) */}
          <div
            className="presets-dropdown-wrap"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className={`btn btn-sm ${presetsMenuOpen ? "btn-active" : ""}`}
              disabled={loading}
              onClick={() => {
                setContextMenu(null);
                setPresetsMenuOpen((v) => !v);
              }}
              title="Switch, save, or load modlist presets"
              aria-expanded={presetsMenuOpen}
              aria-haspopup="menu"
            >
              <Layers size={12} />
              Presets{presets.length > 0 ? ` (${presets.length})` : ""}
              <ChevronDown size={12} />
            </button>

            {presetsMenuOpen && (
              <div className="presets-menu" role="menu">
                <div className="presets-menu-section-label">Saved Presets</div>
                {presets.length === 0 ? (
                  <div className="presets-menu-empty">No saved presets yet</div>
                ) : (
                  <div className="presets-menu-list">
                    {presets.map((p) => (
                      <button
                        key={p.name}
                        className="context-item presets-menu-item"
                        role="menuitem"
                        onClick={() => {
                          updateActiveMods(p.activeMods);
                          notify(
                            `Loaded preset "${p.name}" (${p.modCount} mods). Click Save to write ModsConfig.xml.`,
                            "success"
                          );
                          setPresetsMenuOpen(false);
                        }}
                      >
                        <span className="presets-menu-name" title={p.name}>
                          {p.name}
                        </span>
                        <span className="mono presets-menu-count">{p.modCount}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="context-sep" />

                <button
                  className="context-item"
                  role="menuitem"
                  onClick={() => {
                    setPresetsMenuOpen(false);
                    setSavePresetOpen(true);
                  }}
                >
                  <Save size={13} /> Save Current as Preset...
                </button>
                <button
                  className="context-item"
                  role="menuitem"
                  onClick={() => {
                    setPresetsMenuOpen(false);
                    setSavesOpen(true);
                  }}
                >
                  <FileCode2 size={13} /> Load from Save (.rws)...
                </button>
                <button
                  className="context-item"
                  role="menuitem"
                  onClick={() => {
                    setPresetsMenuOpen(false);
                    setProfilesModalTab("profiles");
                  }}
                >
                  <SlidersHorizontal size={13} /> Manage Presets...
                </button>
              </div>
            )}
          </div>

          <label
            className="top-toggle"
            title="Hide outdated RimWorld version warnings while keeping errors visible"
          >
            <input
              type="checkbox"
              className="toggle-checkbox"
              checked={settings.hideVersionWarnings}
              onChange={(e) => handleToggleHideVersionWarnings(e.target.checked)}
            />
            <span>Hide version warnings</span>
          </label>

          <span className="top-divider" />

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
          hideVersionWarnings={settings.hideVersionWarnings}
          gameVersionShort={paths.gameVersionShort}
          inspectedId={inspectedId}
          previewUrl={previewUrl}
          requestedTab={requestedDetailsTab}
          modsById={modsById}
          activeMods={activeMods}
          explanations={explanations}
          diagnostics={visibleDiagnostics}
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
          modColors={settings.modColors}
          hideVersionWarnings={settings.hideVersionWarnings}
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
          modColors={settings.modColors}
          hideVersionWarnings={settings.hideVersionWarnings}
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
                handleActivateIds(contextMenu.targetIds);
              } else {
                handleDeactivateIds(contextMenu.targetIds);
              }
              setContextMenu(null);
            }}
          >
            {contextMenu.column === "inactive" ? (
              <>
                <ArrowLeftRight size={13} />
                {contextMenu.targetIds.length > 1
                  ? `Activate ${contextMenu.targetIds.length} Mods`
                  : "Activate Mod"}
              </>
            ) : (
              <>
                <Trash2 size={13} />
                {contextMenu.targetIds.length > 1
                  ? `Remove ${contextMenu.targetIds.length} Mods from Active`
                  : "Remove from Active"}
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

          {/* RimPy-Style Set Color Swatch Row (Single or Multi-Select, Both Modes) */}
          <div className="context-color-block">
            <div className="context-color-label">
              <Palette size={12} />
              <span>
                {contextMenu.targetIds.length > 1
                  ? `Set Color (${contextMenu.targetIds.length} mods)`
                  : "Set Color"}
              </span>
            </div>
            <div className="color-swatch-row">
              <button
                className={`color-swatch color-swatch-clear ${
                  !contextSharedColor ? "active" : ""
                }`}
                title="Clear custom color"
                aria-label="Clear custom color"
                onClick={() => {
                  handleSetModColors(contextMenu.targetIds, null);
                  setContextMenu(null);
                }}
              >
                <X size={10} />
              </button>
              {MOD_COLOR_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  className={`color-swatch ${
                    contextSharedColor?.toLowerCase() === preset.hex.toLowerCase()
                      ? "active"
                      : ""
                  }`}
                  style={{ backgroundColor: preset.hex }}
                  title={preset.name}
                  aria-label={`Set color to ${preset.name}`}
                  onClick={() => {
                    handleSetModColors(contextMenu.targetIds, preset.hex);
                    setContextMenu(null);
                  }}
                />
              ))}
              <label
                className="color-picker-swatch"
                title="Choose custom color..."
                aria-label="Choose custom color"
              >
                <input
                  type="color"
                  className="color-picker-input"
                  value={contextSharedColor || "#4a7fb5"}
                  onChange={(e) => {
                    handleSetModColors(contextMenu.targetIds, e.target.value);
                  }}
                />
                <span className="color-picker-glyph">+</span>
              </label>
            </div>
          </div>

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

          {contextWorkshopTargets.length > 0 && (
            <>
              <div className="context-sep" />
              <button
                className="context-item context-item-danger"
                onClick={() => {
                  setUnsubTargets(contextWorkshopTargets);
                  setContextMenu(null);
                }}
              >
                <Trash2 size={13} />
                {contextWorkshopTargets.length === 1
                  ? "Unsubscribe from Steam Workshop..."
                  : `Unsubscribe ${contextWorkshopTargets.length} Workshop mods...`}
              </button>
            </>
          )}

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
          onPresetsChanged={refreshPresets}
          onNotify={notify}
        />
      )}

      {savePresetOpen && (
        <SavePresetModal
          activeModCount={activeMods.length}
          onCancel={() => setSavePresetOpen(false)}
          onSave={async (name) => {
            try {
              await handleSavePreset(name, activeMods);
              notify(`Saved preset "${name}" (${activeMods.length} mods).`, "success");
            } catch (e) {
              notify(`Failed to save preset: ${String(e)}`, "error");
              throw e;
            }
          }}
        />
      )}

      {unsubTargets && (
        <UnsubscribeModal
          targets={unsubTargets}
          busy={unsubBusy}
          onCancel={() => setUnsubTargets(null)}
          onConfirm={handleConfirmUnsubscribe}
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
          onSaveAsPreset={handleSavePreset}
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
