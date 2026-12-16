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

  exportModlist: (activeMods: string[], format: "xml" | "json") =>
    invoke<string>("export_modlist", { activeMods, format }),

  importModlist: (content: string) =>
    invoke<string[]>("import_modlist", { content }),

  listBackups: () => invoke<BackupEntry[]>("list_backups"),

  restoreBackup: (fileName: string) =>
    invoke<ModsConfigData>("restore_backup", { fileName }),

  getModPreview: (packageId: string) =>
    invoke<string | null>("get_mod_preview", { packageId }),

  listSaves: () => invoke<SaveFileInfo[]>("list_saves"),

  readSaveModlist: (fileName: string, currentActive: string[]) =>
    invoke<SaveModlistResult>("read_save_modlist", { fileName, currentActive }),

  analyzePlayerLog: () => invoke<PlayerLogAnalysis>("analyze_player_log"),

  launchRimworld: (extraArgs?: string[]) =>
    invoke<void>("launch_rimworld", { extraArgs: extraArgs ?? null }),

  openPathInExplorer: (path: string) =>
    invoke<void>("open_path_in_explorer", { path }),

  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),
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
