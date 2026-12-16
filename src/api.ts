import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  BackupEntry,
  DiagnosticIssue,
  ModProfile,
  ModsConfigData,
  PlayerLogAnalysis,
  RuleDbStatus,
  SaveFileInfo,
  SaveModlistResult,
  ScanWorkspaceResult,
  SortExplanation,
  SortResult,
  UnsubscribeResult,
  UserModRule,
} from "./types";

declare global {
  interface Window {
    __RIMDOCK_MOCK_API__?: typeof tauriApi;
  }
}

const tauriApi = {
  scanWorkspace: () => invoke<ScanWorkspaceResult>("scan_workspace"),

  sortMods: (activeMods: string[]) =>
    invoke<SortResult>("sort_mods", { activeMods }),

  analyzeMods: (activeMods: string[]) =>
    invoke<{
      explanations: Record<string, SortExplanation>;
      diagnostics: DiagnosticIssue[];
    }>("analyze_mods", { activeMods }),

  saveModsConfig: (activeMods: string[]) =>
    invoke<BackupEntry | null>("save_mods_config", { activeMods }),

  saveAppSettings: (settings: AppSettings) =>
    invoke<AppSettings>("save_app_settings", { settings }),

  syncRuleDatabases: (syncCommunityRules: boolean, syncSteamDb: boolean) =>
    invoke<RuleDbStatus>("sync_rule_databases", {
      syncCommunityRules,
      syncSteamDb,
    }),

  saveUserRule: (packageId: string, rule: UserModRule) =>
    invoke<{
      userRules: Record<string, UserModRule>;
      ruleDbStatus: RuleDbStatus;
    }>("save_user_rule", { packageId, rule }),

  listProfiles: () => invoke<ModProfile[]>("list_profiles"),

  saveProfile: (name: string, activeMods: string[]) =>
    invoke<ModProfile>("save_profile", { name, activeMods }),

  deleteProfile: (name: string) => invoke<void>("delete_profile", { name }),

  exportModlist: (activeMods: string[], format: "xml" | "rml" | "json") =>
    invoke<string>("export_modlist", { activeMods, format }),

  exportModlistFile: (
    path: string,
    format: "xml" | "rml" | "json",
    activeMods: string[]
  ) => invoke<string>("export_modlist_file", { path, format, activeMods }),

  importModlist: (content: string) =>
    invoke<string[]>("import_modlist", { content }),

  importModlistFile: (path: string) =>
    invoke<string[]>("import_modlist_file", { path }),

  listBackups: () => invoke<BackupEntry[]>("list_backups"),

  restoreBackup: (fileName: string) =>
    invoke<ModsConfigData>("restore_backup", { fileName }),

  getModPreview: (packageId: string) =>
    invoke<string | null>("get_mod_preview", { packageId }),

  listSaves: () => invoke<SaveFileInfo[]>("list_saves"),

  readSaveModlist: (fileName: string, currentActive: string[]) =>
    invoke<SaveModlistResult>("read_save_modlist", { fileName, currentActive }),

  readSaveModlistPath: (path: string, currentActive: string[]) =>
    invoke<SaveModlistResult>("read_save_modlist_path", { path, currentActive }),

  analyzePlayerLog: () => invoke<PlayerLogAnalysis>("analyze_player_log"),

  analyzePlayerLogPath: (path: string) =>
    invoke<PlayerLogAnalysis>("analyze_player_log_path", { path }),

  pickFolder: (title?: string, initialDir?: string | null) =>
    invoke<string | null>("pick_folder", {
      title: title ?? null,
      initialDir: initialDir ?? null,
    }),

  pickFile: (
    title?: string,
    initialDir?: string | null,
    filterName?: string,
    extensions?: string[]
  ) =>
    invoke<string | null>("pick_file", {
      title: title ?? null,
      initialDir: initialDir ?? null,
      filterName: filterName ?? null,
      extensions: extensions ?? null,
    }),

  saveFile: (
    title?: string,
    initialDir?: string | null,
    defaultName?: string,
    filterName?: string,
    extensions?: string[]
  ) =>
    invoke<string | null>("save_file", {
      title: title ?? null,
      initialDir: initialDir ?? null,
      defaultName: defaultName ?? null,
      filterName: filterName ?? null,
      extensions: extensions ?? null,
    }),

  launchRimworld: (extraArgs?: string[]) =>
    invoke<void>("launch_rimworld", { extraArgs: extraArgs ?? null }),

  openPathInExplorer: (path: string) =>
    invoke<void>("open_path_in_explorer", { path }),

  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),

  unsubscribeWorkshopItems: (publishedFileIds: string[]) =>
    invoke<UnsubscribeResult>("unsubscribe_workshop_items", { publishedFileIds }),
};

// Proxy lets browser-based visual verification inject realistic mock data cleanly
// while Tauri desktop runtime always invokes native Rust IPC directly.
export const api: typeof tauriApi = new Proxy(tauriApi, {
  get(target, prop, receiver) {
    if (typeof window !== "undefined" && window.__RIMDOCK_MOCK_API__) {
      const mockFn = window.__RIMDOCK_MOCK_API__[prop as keyof typeof tauriApi];
      if (mockFn) return mockFn;
    }
    return Reflect.get(target, prop, receiver);
  },
});
