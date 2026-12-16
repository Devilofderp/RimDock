import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  BackupEntry,
  DiagnosticIssue,
  ModProfile,
  ModsConfigData,
  RuleDbStatus,
  ScanWorkspaceResult,
  SortExplanation,
  SortResult,
  UserModRule,
} from "./types";

export const api = {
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

  launchRimworld: () => invoke<void>("launch_rimworld"),

  openPathInExplorer: (path: string) =>
    invoke<void>("open_path_in_explorer", { path }),

  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),
};
