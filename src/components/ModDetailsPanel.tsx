import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  ImageOff,
  Pin,
  Plus,
  Trash2,
} from "lucide-react";
import { getSimpleIssuesForMod } from "../utils/simpleDiagnostics";
import type {
  DiagnosticIssue,
  ModInfo,
  RuleSource,
  SortExplanation,
  UserModRule,
} from "../types";

interface ModDetailsPanelProps {
  advancedMode: boolean;
  hideVersionWarnings: boolean;
  gameVersionShort?: string | null;
  inspectedId: string | null;
  previewUrl: string | null;
  requestedTab?: { tab: "description" | "rules" | "issues"; nonce: number } | null;
  modsById: Map<string, ModInfo>;
  activeMods: string[];
  explanations: Record<string, SortExplanation>;
  diagnostics: DiagnosticIssue[];
  userRules: Record<string, UserModRule>;
  showAllDiagnostics: boolean;
  onToggleShowAllDiagnostics: (show: boolean) => void;
  onInspectMod: (pkgId: string) => void;
  onActivateMod: (pkgId: string) => void;
  onSaveUserRule: (pkgId: string, rule: UserModRule) => Promise<void>;
  onOpenFolder: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onCopyText: (text: string, label: string) => void;
}

const SOURCE_LABELS: Record<RuleSource, string> = {
  aboutXml: "About.xml",
  rimPyDb: "RimPy DB",
  communityRules: "Community",
  steamDb: "Steam DB",
  userRule: "User Rule",
  canonicalDlc: "Official",
};

const EMPTY_USER_RULE: UserModRule = {
  loadAfter: [],
  loadBefore: [],
  loadTop: false,
  loadBottom: false,
  incompatibleWith: [],
  comment: null,
};

export const ModDetailsPanel: React.FC<ModDetailsPanelProps> = ({
  advancedMode,
  hideVersionWarnings,
  gameVersionShort,
  inspectedId,
  previewUrl,
  requestedTab,
  modsById,
  activeMods,
  explanations,
  diagnostics,
  userRules,
  showAllDiagnostics,
  onToggleShowAllDiagnostics,
  onInspectMod,
  onActivateMod,
  onSaveUserRule,
  onOpenFolder,
  onOpenUrl,
  onCopyText,
}) => {
  const [tab, setTab] = useState<"description" | "rules" | "issues">("description");
  React.useEffect(() => {
    if (requestedTab) {
      setTab(requestedTab.tab);
    }
  }, [requestedTab]);
  const [ruleDirection, setRuleDirection] = useState<"after" | "before">("after");
  const [targetSearch, setTargetSearch] = useState("");
  const [selectedTarget, setSelectedTarget] = useState("");
  const [savingRule, setSavingRule] = useState(false);

  const activeSet = useMemo(() => new Set(activeMods), [activeMods]);
  const mod = inspectedId ? modsById.get(inspectedId) : undefined;
  const explanation = inspectedId ? explanations[inspectedId] : undefined;
  const currentUserRule = inspectedId
    ? userRules[inspectedId] ?? EMPTY_USER_RULE
    : EMPTY_USER_RULE;

  const modDiagnostics = useMemo(() => {
    if (!inspectedId) return [];
    return diagnostics.filter(
      (d) =>
        d.packageId === inspectedId ||
        ((d.kind === "incompatible" || d.kind === "loadOrderViolation") &&
          d.targetPackageId === inspectedId)
    );
  }, [diagnostics, inspectedId]);

  const simpleIssues = useMemo(
    () =>
      getSimpleIssuesForMod(
        inspectedId,
        mod,
        diagnostics,
        modsById,
        activeSet,
        gameVersionShort,
        hideVersionWarnings
      ),
    [inspectedId, mod, diagnostics, modsById, activeSet, gameVersionShort, hideVersionWarnings]
  );

  const candidateTargets = useMemo(() => {
    const q = targetSearch.trim().toLowerCase();
    const all = Array.from(modsById.values()).filter((m) => m.packageId !== inspectedId);
    if (!q) return all.slice(0, 60);
    return all
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) || m.packageId.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [modsById, targetSearch, inspectedId]);

  const modName = (pkgId: string) => modsById.get(pkgId)?.name ?? pkgId;

  const workshopUrl = mod?.publishedFileId
    ? `https://steamcommunity.com/sharedfiles/filedetails/?id=${mod.publishedFileId}`
    : mod?.url || null;

  const handleTogglePin = async (which: "top" | "bottom") => {
    if (!inspectedId) return;
    setSavingRule(true);
    try {
      const next: UserModRule = {
        ...currentUserRule,
        loadTop: which === "top" ? !currentUserRule.loadTop : false,
        loadBottom: which === "bottom" ? !currentUserRule.loadBottom : false,
      };
      await onSaveUserRule(inspectedId, next);
    } finally {
      setSavingRule(false);
    }
  };

  const handleAddEdgeRule = async () => {
    if (!inspectedId || !selectedTarget) return;
    setSavingRule(true);
    try {
      const next: UserModRule = {
        ...currentUserRule,
        loadAfter: [...currentUserRule.loadAfter],
        loadBefore: [...currentUserRule.loadBefore],
      };
      if (ruleDirection === "after") {
        if (!next.loadAfter.includes(selectedTarget)) next.loadAfter.push(selectedTarget);
        next.loadBefore = next.loadBefore.filter((id) => id !== selectedTarget);
      } else {
        if (!next.loadBefore.includes(selectedTarget)) next.loadBefore.push(selectedTarget);
        next.loadAfter = next.loadAfter.filter((id) => id !== selectedTarget);
      }
      await onSaveUserRule(inspectedId, next);
      setSelectedTarget("");
      setTargetSearch("");
    } finally {
      setSavingRule(false);
    }
  };

  const handleRemoveEdgeRule = async (dir: "after" | "before", targetId: string) => {
    if (!inspectedId) return;
    setSavingRule(true);
    try {
      const next: UserModRule = {
        ...currentUserRule,
        loadAfter:
          dir === "after"
            ? currentUserRule.loadAfter.filter((id) => id !== targetId)
            : [...currentUserRule.loadAfter],
        loadBefore:
          dir === "before"
            ? currentUserRule.loadBefore.filter((id) => id !== targetId)
            : [...currentUserRule.loadBefore],
      };
      await onSaveUserRule(inspectedId, next);
    } finally {
      setSavingRule(false);
    }
  };

  // All-Diagnostics view when user clicks the header diagnostics counter (Advanced Mode only)
  if (advancedMode && showAllDiagnostics) {
    return (
      <section className="pane">
        <div className="pane-header">
          <div className="pane-title">
            <span>All Active Issues</span>
            <span className="pane-count">({diagnostics.length})</span>
          </div>
          {inspectedId && (
            <button
              className="btn btn-xs"
              onClick={() => onToggleShowAllDiagnostics(false)}
            >
              Back to Mod
            </button>
          )}
        </div>

        <div className="details-scroll">
          {diagnostics.length === 0 ? (
            <div className="empty-list">
              <CheckCircle2 size={22} color="var(--ok)" />
              <div style={{ color: "var(--text-primary)", fontWeight: 600 }}>
                No Active Issues
              </div>
              <div>Your active load order has no detected errors or warnings.</div>
            </div>
          ) : (
            <>
              {diagnostics.slice(0, 150).map((d) => (
                <div key={d.id} className={`diag-card ${d.severity}`}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                    }}
                  >
                    <button
                      className="link-btn"
                      style={{ fontWeight: 600 }}
                      onClick={() => {
                        onToggleShowAllDiagnostics(false);
                        onInspectMod(d.packageId);
                        setTab("issues");
                      }}
                    >
                      {modName(d.packageId)}
                    </button>
                    {d.source && (
                      <span className={`src-tag src-${d.source}`}>
                        {SOURCE_LABELS[d.source]}
                      </span>
                    )}
                  </div>
                  <div style={{ color: "var(--text-secondary)" }}>{d.message}</div>
                  <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                    {d.kind === "missingDependency" &&
                      d.targetPackageId &&
                      modsById.has(d.targetPackageId) &&
                      !activeSet.has(d.targetPackageId) && (
                        <button
                          className="btn btn-xs btn-primary"
                          onClick={() => onActivateMod(d.targetPackageId!)}
                        >
                          Activate {modName(d.targetPackageId)}
                        </button>
                      )}
                    {d.workshopUrl && (
                      <button
                        className="btn btn-xs"
                        onClick={() => onOpenUrl(d.workshopUrl!)}
                      >
                        <ExternalLink size={11} /> Workshop
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {diagnostics.length > 150 && (
                <div style={{ color: "var(--text-muted)", fontSize: 11, textAlign: "center" }}>
                  Showing first 150 of {diagnostics.length} issues.
                </div>
              )}
            </>
          )}
        </div>
      </section>
    );
  }

  const activePos = inspectedId ? activeMods.indexOf(inspectedId) : -1;
  const issueCount =
    modDiagnostics.length + (mod?.hasDuplicateInstall ? 1 : 0);

  const sourceLabel = mod
    ? mod.isCore
      ? "Official Core"
      : mod.isDlc
        ? "Official DLC"
        : mod.source === "workshop"
          ? `Workshop ${mod.publishedFileId ?? ""}`.trim()
          : "Local Mods"
    : "Not Installed";

  return (
    <section className="pane">
      <div className="pane-header">
        <div className="pane-title">
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={mod?.name ?? inspectedId ?? "Mod Details"}
          >
            {mod?.name ?? inspectedId ?? "Mod Details"}
          </span>
        </div>
        {activePos >= 0 && <span className="pane-count">#{activePos + 1}</span>}
      </div>

      {/* 16:9 Mod Preview Artwork */}
      <div className="preview-box">
        {previewUrl ? (
          <img src={previewUrl} alt={`${mod?.name ?? "Mod"} preview`} />
        ) : (
          <div className="preview-fallback">
            <ImageOff size={20} strokeWidth={1.6} />
            <span>
              {inspectedId ? "No About/Preview.png" : "Select a mod to view details"}
            </span>
          </div>
        )}
      </div>

      {/* Compact Native Metadata Table */}
      <div className="meta-table">
        <span className="meta-k">Name</span>
        <span className="meta-v" title={mod?.name ?? inspectedId ?? ""}>
          <span className="meta-v-text" style={{ fontWeight: 600 }}>
            {mod?.name ?? inspectedId ?? "—"}
          </span>
        </span>

        <span className="meta-k">Author</span>
        <span className="meta-v" title={mod?.author ?? ""}>
          <span className="meta-v-text">{mod?.author ?? "—"}</span>
        </span>

        {advancedMode && (
          <>
            <span className="meta-k">PackageId</span>
            <span className="meta-v">
              <span
                className="meta-v-text mono"
                title={mod?.rawPackageId ?? inspectedId ?? ""}
              >
                {mod?.rawPackageId ?? inspectedId ?? "—"}
              </span>
              {inspectedId && (
                <button
                  className="inline-icon-btn"
                  onClick={() =>
                    onCopyText(mod?.rawPackageId ?? inspectedId, "Package ID")
                  }
                  title="Copy PackageId"
                >
                  <Copy size={11} />
                </button>
              )}
            </span>
          </>
        )}

        <span className="meta-k">Versions</span>
        <span className="meta-v">
          <span
            className="meta-v-text mono"
            style={{
              color:
                mod && !mod.supportedForGameVersion && !hideVersionWarnings
                  ? "var(--warn)"
                  : "var(--text-primary)",
            }}
          >
            {mod
              ? mod.supportedVersions.length > 0
                ? mod.supportedVersions.join(", ")
                : mod.isCore || mod.isDlc
                  ? "Official"
                  : "Unspecified"
              : "—"}
          </span>
        </span>

        {advancedMode && (
          <>
            <span className="meta-k">Source</span>
            <span className="meta-v">
              <span className="meta-v-text">{inspectedId ? sourceLabel : "—"}</span>
              {workshopUrl && (
                <button
                  className="inline-icon-btn"
                  onClick={() => onOpenUrl(workshopUrl)}
                  title="Open Steam Workshop page"
                >
                  <ExternalLink size={11} />
                </button>
              )}
            </span>

            <span className="meta-k">Folder</span>
            <span className="meta-v">
              <span
                className="meta-v-text mono"
                title={mod?.folderPath ?? ""}
                style={{ color: "var(--text-secondary)" }}
              >
                {mod?.folderPath ?? "—"}
              </span>
              {mod && (
                <button
                  className="inline-icon-btn"
                  onClick={() => onOpenFolder(mod.folderPath)}
                  title="Open mod folder in Explorer"
                >
                  <FolderOpen size={11} />
                </button>
              )}
            </span>
          </>
        )}
      </div>

      {/* Native Rectangular Tab Strip (Advanced Mode only) */}
      {advancedMode && (
        <div className="tab-strip" role="tablist">
          <button
            role="tab"
            aria-selected={tab === "description"}
            className={`tab-btn ${tab === "description" ? "active" : ""}`}
            onClick={() => setTab("description")}
          >
            Description
          </button>
          <button
            role="tab"
            aria-selected={tab === "rules"}
            className={`tab-btn ${tab === "rules" ? "active" : ""}`}
            onClick={() => setTab("rules")}
          >
            Rules
          </button>
          <button
            role="tab"
            aria-selected={tab === "issues"}
            className={`tab-btn ${tab === "issues" ? "active" : ""}`}
            onClick={() => setTab("issues")}
          >
            Issues ({issueCount})
          </button>
        </div>
      )}

      {/* Scrollable Inner Content */}
      <div className="details-scroll">
        {!inspectedId ? (
          <div className="empty-list">
            {advancedMode
              ? "Click any mod in Inactive or Active to inspect its preview, description, sorting rules, and issues."
              : "Click any mod in Inactive or Active to view its preview and description."}
          </div>
        ) : !advancedMode ? (
          <>
            {simpleIssues.length > 0 && (
              <div className="simple-issue-list" role="alert">
                {simpleIssues.map((issue) => (
                  <div
                    key={issue.id}
                    className={`simple-issue-banner ${issue.severity}`}
                  >
                    <div className="simple-issue-row">
                      {issue.severity === "error" ? (
                        <AlertCircle size={13} className="simple-issue-icon" />
                      ) : (
                        <AlertTriangle size={13} className="simple-issue-icon" />
                      )}
                      <span className="simple-issue-text">{issue.text}</span>
                    </div>
                    {issue.activatableTargetId && (
                      <div className="simple-issue-actions">
                        <button
                          className="btn btn-xs btn-primary"
                          onClick={() => onActivateMod(issue.activatableTargetId!)}
                        >
                          Activate {issue.activatableTargetName}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="desc-text">
              {mod?.description?.trim()
                ? mod.description.trim()
                : "No description provided in About.xml."}
            </div>
          </>
        ) : tab === "description" ? (
          <div className="desc-text">
            {mod?.description?.trim()
              ? mod.description.trim()
              : "No description provided in About.xml."}
          </div>
        ) : tab === "rules" ? (
          <>
            {/* Tier & Position Summary */}
            <div className="detail-section">
              <div className="detail-section-hdr">
                <span>Sorting Tier</span>
                {explanation?.tierSource && (
                  <span className={`src-tag src-${explanation.tierSource}`}>
                    {SOURCE_LABELS[explanation.tierSource]}
                  </span>
                )}
              </div>
              <div style={{ fontWeight: 600, color: "var(--text-primary)" }}>
                {explanation
                  ? explanation.tierLabel
                  : activePos >= 0
                    ? "Active — ready to analyze"
                    : "Inactive (activate to compute graph)"}
              </div>
            </div>

            {/* Incoming Edges (Loads After) */}
            <div className="detail-section">
              <div className="detail-section-hdr">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <ArrowUp size={11} /> Loads After ({explanation?.incomingEdges.length ?? 0})
                </span>
              </div>
              {explanation && explanation.incomingEdges.length > 0 ? (
                <div className="edge-list">
                  {explanation.incomingEdges.map((edge, i) => (
                    <div key={`${edge.from}-${edge.source}-${i}`} className="edge-row">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <button
                          className="link-btn"
                          onClick={() => onInspectMod(edge.from)}
                        >
                          {modName(edge.from)}
                        </button>
                        {edge.comment && (
                          <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                            {edge.comment}
                          </div>
                        )}
                      </div>
                      <span className={`src-tag src-${edge.source}`}>
                        {SOURCE_LABELS[edge.source]}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                  No upstream constraints.
                </div>
              )}
            </div>

            {/* Outgoing Edges (Loads Before) */}
            <div className="detail-section">
              <div className="detail-section-hdr">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <ArrowDown size={11} /> Loads Before ({explanation?.outgoingEdges.length ?? 0})
                </span>
              </div>
              {explanation && explanation.outgoingEdges.length > 0 ? (
                <div className="edge-list">
                  {explanation.outgoingEdges.map((edge, i) => (
                    <div key={`${edge.to}-${edge.source}-${i}`} className="edge-row">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <button
                          className="link-btn"
                          onClick={() => onInspectMod(edge.to)}
                        >
                          {modName(edge.to)}
                        </button>
                        {edge.comment && (
                          <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                            {edge.comment}
                          </div>
                        )}
                      </div>
                      <span className={`src-tag src-${edge.source}`}>
                        {SOURCE_LABELS[edge.source]}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                  No downstream constraints.
                </div>
              )}
            </div>

            {/* Dependencies & Incompatibilities */}
            {mod && (mod.dependencies.length > 0 || mod.incompatibleWith.length > 0) && (
              <div className="detail-section">
                <div className="detail-section-hdr">
                  <span>Dependencies & Conflicts</span>
                  <span className="src-tag src-aboutXml">About.xml</span>
                </div>
                {mod.dependencies.length > 0 && (
                  <div className="edge-list">
                    {mod.dependencies.map((dep) => {
                      const isActive = activeSet.has(dep.packageId);
                      return (
                        <div key={dep.packageId} className="edge-row">
                          <button
                            className="link-btn"
                            onClick={() => onInspectMod(dep.packageId)}
                          >
                            {dep.displayName || modName(dep.packageId)}
                          </button>
                          <span
                            className="src-tag"
                            style={{
                              color: isActive ? "#84c59b" : "#e29090",
                              borderColor: isActive ? "#345f44" : "#733737",
                            }}
                          >
                            {isActive ? "Active" : "Missing"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
                {mod.incompatibleWith.length > 0 && (
                  <div className="edge-list" style={{ marginTop: 3 }}>
                    {mod.incompatibleWith.map((inc) => (
                      <div key={inc} className="edge-row">
                        <span className="mono" style={{ color: "#e29090" }}>
                          Incompatible: {modName(inc)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Inline User Rules (userRules.json) */}
            <div className="detail-section">
              <div className="detail-section-hdr">
                <span>User Rules</span>
                <span className="src-tag src-userRule">userRules.json</span>
              </div>

              <div style={{ display: "flex", gap: 5 }}>
                <button
                  className={`btn btn-xs ${currentUserRule.loadTop ? "btn-primary" : ""}`}
                  disabled={savingRule || mod?.isCore || mod?.isDlc}
                  onClick={() => handleTogglePin("top")}
                >
                  <Pin size={11} /> {currentUserRule.loadTop ? "Pinned Top" : "Pin Top"}
                </button>
                <button
                  className={`btn btn-xs ${currentUserRule.loadBottom ? "btn-primary" : ""}`}
                  disabled={savingRule || mod?.isCore || mod?.isDlc}
                  onClick={() => handleTogglePin("bottom")}
                >
                  <Pin size={11} /> {currentUserRule.loadBottom ? "Pinned Bottom" : "Pin Bottom"}
                </button>
              </div>

              <div style={{ display: "flex", gap: 4 }}>
                <select
                  className="native-select"
                  style={{ width: 98 }}
                  value={ruleDirection}
                  onChange={(e) => setRuleDirection(e.target.value as "after" | "before")}
                >
                  <option value="after">Load After</option>
                  <option value="before">Load Before</option>
                </select>
                <input
                  type="text"
                  className="text-input"
                  style={{ height: 24, fontSize: 11.5 }}
                  placeholder="Filter target mod..."
                  value={targetSearch}
                  onChange={(e) => setTargetSearch(e.target.value)}
                />
              </div>

              <div style={{ display: "flex", gap: 4 }}>
                <select
                  className="native-select"
                  style={{ flex: 1, minWidth: 0 }}
                  value={selectedTarget}
                  onChange={(e) => setSelectedTarget(e.target.value)}
                >
                  <option value="">Select target mod...</option>
                  {candidateTargets.map((m) => (
                    <option key={m.packageId} value={m.packageId}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={!selectedTarget || savingRule}
                  onClick={handleAddEdgeRule}
                >
                  <Plus size={12} /> Add
                </button>
              </div>

              {(currentUserRule.loadAfter.length > 0 ||
                currentUserRule.loadBefore.length > 0) && (
                <div className="edge-list" style={{ marginTop: 2 }}>
                  {currentUserRule.loadAfter.map((t) => (
                    <div key={`after-${t}`} className="edge-row">
                      <span className="mono" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                        After: {modName(t)}
                      </span>
                      <button
                        className="inline-icon-btn"
                        disabled={savingRule}
                        onClick={() => handleRemoveEdgeRule("after", t)}
                        title="Remove custom rule"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  {currentUserRule.loadBefore.map((t) => (
                    <div key={`before-${t}`} className="edge-row">
                      <span className="mono" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                        Before: {modName(t)}
                      </span>
                      <button
                        className="inline-icon-btn"
                        disabled={savingRule}
                        onClick={() => handleRemoveEdgeRule("before", t)}
                        title="Remove custom rule"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          /* Issues Tab */
          <>
            {mod?.hasDuplicateInstall && (
              <div className="diag-card warning">
                <div style={{ display: "flex", alignItems: "center", gap: 5, fontWeight: 600 }}>
                  <AlertTriangle size={12} color="var(--warn)" />
                  Duplicate Installation Detected
                </div>
                <div style={{ color: "var(--text-secondary)" }}>
                  Multiple folders share <span className="mono">{mod.rawPackageId}</span>.
                  RimDock selected the highest-priority compatible copy.
                </div>
                {mod.duplicatePaths && mod.duplicatePaths.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 2 }}>
                    {mod.duplicatePaths.map((p) => (
                      <div
                        key={p}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                        }}
                      >
                        <span
                          className="mono"
                          style={{
                            fontSize: 10.5,
                            color: "var(--text-secondary)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                          title={p}
                        >
                          {p}
                        </span>
                        <button
                          className="inline-icon-btn"
                          onClick={() => onOpenFolder(p)}
                          title="Open duplicate folder"
                        >
                          <FolderOpen size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {modDiagnostics.length === 0 && !mod?.hasDuplicateInstall ? (
              <div className="empty-list">
                <CheckCircle2 size={20} color="var(--ok)" />
                <div style={{ color: "var(--text-secondary)" }}>
                  No issues detected for this mod.
                </div>
              </div>
            ) : (
              modDiagnostics.map((d) => (
                <div key={d.id} className={`diag-card ${d.severity}`}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 600 }}>
                      {d.severity === "error" ? (
                        <AlertCircle size={12} color="var(--error)" />
                      ) : (
                        <AlertTriangle size={12} color="var(--warn)" />
                      )}
                      {d.kind}
                    </span>
                    {d.source && (
                      <span className={`src-tag src-${d.source}`}>
                        {SOURCE_LABELS[d.source]}
                      </span>
                    )}
                  </div>
                  <div style={{ color: "var(--text-secondary)" }}>{d.message}</div>
                  <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 2 }}>
                    {d.targetPackageId && d.targetPackageId !== inspectedId && (
                      <button
                        className="btn btn-xs"
                        onClick={() => onInspectMod(d.targetPackageId!)}
                      >
                        Focus {modName(d.targetPackageId)}
                      </button>
                    )}
                    {d.kind === "missingDependency" &&
                      d.targetPackageId &&
                      modsById.has(d.targetPackageId) &&
                      !activeSet.has(d.targetPackageId) && (
                        <button
                          className="btn btn-xs btn-primary"
                          onClick={() => onActivateMod(d.targetPackageId!)}
                        >
                          Activate
                        </button>
                      )}
                    {d.workshopUrl && (
                      <button
                        className="btn btn-xs"
                        onClick={() => onOpenUrl(d.workshopUrl!)}
                      >
                        <ExternalLink size={11} /> Workshop
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </>
        )}
      </div>
    </section>
  );
};
