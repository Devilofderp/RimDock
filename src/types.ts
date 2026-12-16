export type ModSource = "official" | "local" | "workshop";

export type RuleSource =
  | "aboutXml"
  | "rimPyDb"
  | "communityRules"
  | "steamDb"
  | "userRule"
  | "canonicalDlc";

export type EdgeKind =
  | "loadAfter"
  | "loadBefore"
  | "forceLoadAfter"
  | "forceLoadBefore"
  | "dependency"
  | "canonicalOrder";

export type DiagnosticSeverity = "info" | "warning" | "error";

export type DiagnosticKind =
  | "missingDependency"
  | "incompatible"
  | "loadOrderViolation"
  | "versionMismatch"
  | "cycle"
  | "missingMod"
  | "duplicatePackageId";

export type QuickFilter = "all" | "dlc" | "outdated" | "issues" | "duplicates";

export type InactiveSortMode = "name" | "author" | "folder";

export interface ModDependency {
  packageId: string;
  displayName?: string | null;
  steamWorkshopUrl?: string | null;
  downloadUrl?: string | null;
}

export interface ModInfo {
  packageId: string;
  rawPackageId: string;
  name: string;
  author: string;
  modVersion?: string | null;
  description: string;
  url?: string | null;
  supportedVersions: string[];
  source: ModSource;
  folderPath: string;
  publishedFileId?: string | null;
  isDlc: boolean;
  isCore: boolean;
  dependencies: ModDependency[];
  loadAfter: string[];
  forceLoadAfter: string[];
  loadBefore: string[];
  forceLoadBefore: string[];
  incompatibleWith: string[];
  supportedForGameVersion: boolean;
  hasDuplicateInstall: boolean;
  duplicatePaths?: string[];
}

export interface PathConfig {
  steamRoot?: string | null;
  gameDir?: string | null;
  dataDir?: string | null;
  localModsDir?: string | null;
  workshopDir?: string | null;
  configDir?: string | null;
  modsConfigPath?: string | null;
  savesDir?: string | null;
  playerLogPath?: string | null;
  gameExecutable?: string | null;
  rimpyDbDir?: string | null;
  gameVersionFull?: string | null;
  gameVersionShort?: string | null;
}

export interface PathOverrides {
  gameDir?: string | null;
  localModsDir?: string | null;
  workshopDir?: string | null;
  configDir?: string | null;
  modsConfigPath?: string | null;
  rimpyDbDir?: string | null;
}

export interface RuleDbSettings {
  useAboutXml: boolean;
  useRimpyDb: boolean;
  useCommunityRules: boolean;
  useSteamDb: boolean;
  useUserRules: boolean;
  priorityOrder: RuleSource[];
}

export interface RuleDbStatus {
  rimpyDbDetected: boolean;
  rimpyDbPath?: string | null;
  rimpyRulesCount: number;
  rimpySteamEntriesCount: number;
  communityRulesCached: boolean;
  communityRulesSyncedAt?: string | null;
  communityRulesCount: number;
  steamDbCached: boolean;
  steamDbSyncedAt?: string | null;
  steamDbEntriesCount: number;
  userRulesCount: number;
}

export interface UserModRule {
  loadAfter: string[];
  loadBefore: string[];
  loadTop: boolean;
  loadBottom: boolean;
  incompatibleWith: string[];
  comment?: string | null;
}

export interface AppSettings {
  advancedMode: boolean;
  pathOverrides: PathOverrides;
  ruleDb: RuleDbSettings;
  maxBackups: number;
  launchArgs: string[];
  modColors: Record<string, string>;
  hideVersionWarnings: boolean;
}

export interface UnsubscribeResult {
  unsubscribed: string[];
  failed: string[];
  message: string;
}

export interface SortEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  source: RuleSource;
  isForce: boolean;
  comment?: string | null;
}

export interface SortExplanation {
  packageId: string;
  tier: number;
  tierLabel: string;
  tierSource?: RuleSource | null;
  incomingEdges: SortEdge[];
  outgoingEdges: SortEdge[];
  incompatibleTargets: string[];
  missingDependencies: ModDependency[];
}

export interface DiagnosticIssue {
  id: string;
  kind: DiagnosticKind;
  severity: DiagnosticSeverity;
  packageId: string;
  targetPackageId?: string | null;
  targetDisplayName?: string | null;
  source?: RuleSource | null;
  message: string;
  workshopUrl?: string | null;
}

export interface SortResult {
  sortedActiveMods: string[];
  explanations: Record<string, SortExplanation>;
  diagnostics: DiagnosticIssue[];
  cyclesBroken: number;
  sortDurationMs: number;
}

export interface ScanWorkspaceResult {
  paths: PathConfig;
  mods: ModInfo[];
  activeMods: string[];
  knownExpansions: string[];
  configVersion: string;
  scanDurationMs: number;
  ruleDbStatus: RuleDbStatus;
  userRules: Record<string, UserModRule>;
  explanations: Record<string, SortExplanation>;
  diagnostics: DiagnosticIssue[];
  settings: AppSettings;
}

export interface ModProfile {
  name: string;
  createdAt: string;
  updatedAt: string;
  activeMods: string[];
  modCount: number;
}

export interface BackupEntry {
  fileName: string;
  path: string;
  createdAt: string;
  sizeBytes: number;
  activeModCount: number;
}

export interface ModsConfigData {
  version: string;
  activeMods: string[];
  knownExpansions: string[];
}

export interface SaveFileInfo {
  fileName: string;
  displayName: string;
  path: string;
  modifiedAt: string;
  sizeBytes: number;
}

export interface SaveModlistResult {
  fileName: string;
  gameVersion?: string | null;
  modIds: string[];
  modNames: string[];
  added: string[];
  removed: string[];
  missingLocally: string[];
  reorderedCount: number;
}

export type LogIssueCategory =
  | "assemblyLoadError"
  | "defLoadError"
  | "modError"
  | "runtimeError"
  | "duplicatePackageId"
  | "otherError";

export interface LogCulpritSummary {
  label: string;
  matchedPackageId?: string | null;
  category: LogIssueCategory;
  count: number;
  sampleMessage: string;
  firstLine: number;
}

export interface PlayerLogAnalysis {
  logPath: string;
  fileSizeBytes: number;
  modifiedAt?: string | null;
  gameVersion?: string | null;
  totalLines: number;
  errorLines: number;
  warningLines: number;
  duplicatePackageIds: string[];
  failedAssemblies: string[];
  culprits: LogCulpritSummary[];
  recentErrors: string[];
}
