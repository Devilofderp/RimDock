import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  Pin,
  Plus,
  Trash2,
} from "lucide-react";
import type {
  DiagnosticIssue,
  ModInfo,
  RuleSource,
  SortExplanation,
  UserModRule,
} from "../types";

interface InspectorPanelProps {
  inspectedId: string | null;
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

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  inspectedId,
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
  const [tab, setTab] = useState<"rules" | "diagnostics" | "userRules">("rules");
  const [ruleDirection, setRuleDirection] = useState<"after" | "before">("after");
  const [targetSearch, setTargetSearch] = useState("");
  const [selectedTarget, setSelectedTarget] = useState("");
  const [savingRule, setSavingRule] = useState(false);

  const activeSet = useMemo(() => new Set(activeMods), [activeMods]);
  const mod = inspectedId ? modsById.get(inspectedId) : undefined;
  const explanation = inspectedId ? explanations[inspectedId] : undefined;
  const currentUserRule = inspectedId ? userRules[inspectedId] ?? EMPTY_USER_RULE : EMPTY_USER_RULE;

  const modDiagnostics = useMemo(() => {
    if (!inspectedId) return [];
    return diagnostics.filter(
      (d) => d.packageId === inspectedId || d.targetPackageId === inspectedId
    );
  }, [diagnostics, inspectedId]);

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

  // All-Diagnostics overview mode when user clicks top diagnostics pill or nothing selected
  if (showAllDiagnostics || !inspectedId) {
    return (
      <section className="dock-panel">
        <div className="panel-header">
          <div className="panel-header-top">
            <div className="panel-title-group">
              <h2 className="panel-title">
                {showAllDiagnostics ? "Active Diagnostics" : "Mod & Rule Inspector"}
              </h2>
              <span className="count-badge">{diagnostics.length}</span>
            </div>
            {showAllDiagnostics && inspectedId && (
              <button
                className="btn btn-sm"
                onClick={() => onToggleShowAllDiagnostics(false)}
              >
                Back to Mod
              </button>
            )}
          </div>
        </div>

        <div className="inspector-body">
          {diagnostics.length === 0 ? (
            <div className="empty-list">
              <CheckCircle2 size={28} color="var(--accent-green)" />
              <div style={{ fontWeight: 600, color: "var(--text-primary)" }}>
                No Active Issues Detected
              </div>
              <div style={{ fontSize: 12 }}>
                Select any mod in Inactive or Active to inspect its About.xml metadata, sorting
                edges, and custom user rules.
              </div>
            </div>
          ) : (
            <>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                Click any item below to inspect that mod and resolve dependencies or load-order
                issues.
              </div>
              {diagnostics.slice(0, 150).map((d) => (
                <div key={d.id} className={`diag-item ${d.severity}`}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <button
                      className="edge-target-btn"
                      onClick={() => {
                        onToggleShowAllDiagnostics(false);
                        onInspectMod(d.packageId);
                      }}
                    >
                      {modName(d.packageId)}
                    </button>
                    {d.source && (
                      <span className={`src-pill src-${d.source}`}>
                        {SOURCE_LABELS[d.source]}
                      </span>
                    )}
                  </div>
                  <div style={{ color: "var(--text-secondary)", fontSize: 11.5 }}>{d.message}</div>
                  <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
                    {d.kind === "missingDependency" &&
                      d.targetPackageId &&
                      modsById.has(d.targetPackageId) &&
                      !activeSet.has(d.targetPackageId) && (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => onActivateMod(d.targetPackageId!)}
                        >
                          Activate {modName(d.targetPackageId)}
                        </button>
                      )}
                    {d.workshopUrl && (
                      <button
                        className="btn btn-sm"
                        onClick={() => onOpenUrl(d.workshopUrl!)}
                      >
                        <ExternalLink size={12} /> Steam Workshop
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {diagnostics.length > 150 && (
                <div style={{ fontSize: 11.5, color: "var(--text-muted)", textAlign: "center" }}>
                  Showing first 150 of {diagnostics.length} diagnostics. Filter by Issues in the
                  Active list to narrow down.
                </div>
              )}
            </>
          )}
        </div>
      </section>
    );
  }

  const activePos = activeMods.indexOf(inspectedId);

  return (
    <section className="dock-panel">
      <div className="panel-header">
        <div className="panel-header-top">
          <div className="panel-title-group" style={{ minWidth: 0 }}>
            <h2
              className="panel-title"
              style={{
                textTransform: "none",
                letterSpacing: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
              title={mod?.name ?? inspectedId}
            >
              {mod?.name ?? inspectedId}
            </h2>
          </div>
          {activePos >= 0 && <span className="count-badge">#{activePos + 1}</span>}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button
            className="btn btn-sm"
            onClick={() => onCopyText(mod?.rawPackageId ?? inspectedId, "Package ID")}
            title="Copy packageId"
          >
            <Copy size={12} />
            <span className="mono">{mod?.rawPackageId ?? inspectedId}</span>
          </button>
          {mod && (
            <button
              className="btn btn-sm"
              onClick={() => onOpenFolder(mod.folderPath)}
              title="Open mod folder"
            >
              <FolderOpen size={12} /> Folder
            </button>
          )}
          {workshopUrl && (
            <button
              className="btn btn-sm"
              onClick={() => onOpenUrl(workshopUrl)}
              title="Open Steam Workshop page"
            >
              <ExternalLink size={12} /> Workshop
            </button>
          )}
        </div>
      </div>

      <div className="inspector-tabs">
        <button
          className={`inspector-tab ${tab === "rules" ? "active" : ""}`}
          onClick={() => setTab("rules")}
        >
          Why Here?
        </button>
        <button
          className={`inspector-tab ${tab === "diagnostics" ? "active" : ""}`}
          onClick={() => setTab("diagnostics")}
        >
          Issues ({modDiagnostics.length})
        </button>
        <button
          className={`inspector-tab ${tab === "userRules" ? "active" : ""}`}
          onClick={() => setTab("userRules")}
        >
          User Rules
        </button>
      </div>

      <div className="inspector-body">
        {tab === "rules" && (
          <>
            {/* Tier & Position Summary */}
            <div className="inspector-card">
              <div className="inspector-section-title">
                <span>Sorting Tier</span>
                {explanation?.tierSource && (
                  <span className={`src-pill src-${explanation.tierSource}`}>
                    {SOURCE_LABELS[explanation.tierSource]}
                  </span>
                )}
              </div>
              <div style={{ fontWeight: 600, color: "var(--accent-cyan)" }}>
                {explanation
                  ? explanation.tierLabel
                  : activePos >= 0
                    ? "Active — ready to analyze"
                    : "Inactive (activate to compute load-order graph)"}
              </div>
            </div>

            {/* Incoming Edges (Loads After) */}
            <div className="inspector-card">
              <div className="inspector-section-title">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <ArrowUp size={12} /> Loads After ({explanation?.incomingEdges.length ?? 0})
                </span>
              </div>
              {explanation && explanation.incomingEdges.length > 0 ? (
                <div className="edge-list">
                  {explanation.incomingEdges.map((edge, i) => (
                    <div key={`${edge.from}-${edge.source}-${i}`} className="edge-item">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <button
                          className="edge-target-btn"
                          onClick={() => onInspectMod(edge.from)}
                        >
                          {modName(edge.from)}
                        </button>
                        {edge.comment && (
                          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                            {edge.comment}
                          </div>
                        )}
                      </div>
                      <span className={`src-pill src-${edge.source}`}>
                        {SOURCE_LABELS[edge.source]}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  No active upstream sorting constraints.
                </div>
              )}
            </div>

            {/* Outgoing Edges (Loads Before) */}
            <div className="inspector-card">
              <div className="inspector-section-title">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <ArrowDown size={12} /> Loads Before ({explanation?.outgoingEdges.length ?? 0})
                </span>
              </div>
              {explanation && explanation.outgoingEdges.length > 0 ? (
                <div className="edge-list">
                  {explanation.outgoingEdges.map((edge, i) => (
                    <div key={`${edge.to}-${edge.source}-${i}`} className="edge-item">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <button
                          className="edge-target-btn"
                          onClick={() => onInspectMod(edge.to)}
                        >
                          {modName(edge.to)}
                        </button>
                        {edge.comment && (
                          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                            {edge.comment}
                          </div>
                        )}
                      </div>
                      <span className={`src-pill src-${edge.source}`}>
                        {SOURCE_LABELS[edge.source]}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  No active downstream mods require loading after this mod.
                </div>
              )}
            </div>

            {/* About.xml Metadata */}
            {mod && (
              <div className="inspector-card">
                <div className="inspector-section-title">
                  <span>About.xml Metadata</span>
                  <span className="src-pill src-aboutXml">{mod.source}</span>
                </div>
                <div className="meta-grid">
                  <span className="meta-key">Author</span>
                  <span className="meta-val">{mod.author}</span>
                  {mod.modVersion && (
                    <>
                      <span className="meta-key">Mod Version</span>
                      <span className="meta-val mono">{mod.modVersion}</span>
                    </>
                  )}
                  <span className="meta-key">Supported</span>
                  <span className="meta-val mono">
                    {mod.supportedVersions.length > 0
                      ? mod.supportedVersions.join(", ")
                      : "Not specified"}
                  </span>
                  {mod.publishedFileId && (
                    <>
                      <span className="meta-key">Workshop ID</span>
                      <span className="meta-val mono">{mod.publishedFileId}</span>
                    </>
                  )}
                  <span className="meta-key">Folder</span>
                  <span className="meta-val mono" style={{ fontSize: 11 }}>
                    {mod.folderPath}
                  </span>
                </div>
                {mod.description && (
                  <>
                    <div
                      className="inspector-section-title"
                      style={{ marginTop: 6, paddingTop: 6, borderTop: "1px solid var(--border-subtle)" }}
                    >
                      Description
                    </div>
                    <div className="description-box">{mod.description}</div>
                  </>
                )}
              </div>
            )}
          </>
        )}

        {tab === "diagnostics" && (
          <>
            {modDiagnostics.length === 0 ? (
              <div className="empty-list">
                <CheckCircle2 size={24} color="var(--accent-green)" />
                <div style={{ color: "var(--text-secondary)" }}>
                  No warnings or conflicts for this mod.
                </div>
              </div>
            ) : (
              modDiagnostics.map((d) => (
                <div key={d.id} className={`diag-item ${d.severity}`}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        fontWeight: 600,
                      }}
                    >
                      <AlertTriangle size={13} /> {d.kind}
                    </span>
                    {d.source && (
                      <span className={`src-pill src-${d.source}`}>
                        {SOURCE_LABELS[d.source]}
                      </span>
                    )}
                  </div>
                  <div style={{ color: "var(--text-secondary)", fontSize: 12 }}>{d.message}</div>
                  <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
                    {d.kind === "missingDependency" &&
                      d.targetPackageId &&
                      modsById.has(d.targetPackageId) &&
                      !activeSet.has(d.targetPackageId) && (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => onActivateMod(d.targetPackageId!)}
                        >
                          Activate {modName(d.targetPackageId)}
                        </button>
                      )}
                    {d.workshopUrl && (
                      <button
                        className="btn btn-sm"
                        onClick={() => onOpenUrl(d.workshopUrl!)}
                      >
                        <ExternalLink size={12} /> Steam Workshop
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </>
        )}

        {tab === "userRules" && (
          <>
            <div className="inspector-card">
              <div className="inspector-section-title">
                <span>Tier Pinning</span>
                <span className="src-pill src-userRule">userRules.json</span>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className={`btn btn-sm ${currentUserRule.loadTop ? "btn-primary" : ""}`}
                  disabled={savingRule || mod?.isCore || mod?.isDlc}
                  onClick={() => handleTogglePin("top")}
                >
                  <Pin size={12} /> {currentUserRule.loadTop ? "Pinned Top" : "Pin Top"}
                </button>
                <button
                  className={`btn btn-sm ${currentUserRule.loadBottom ? "btn-primary" : ""}`}
                  disabled={savingRule || mod?.isCore || mod?.isDlc}
                  onClick={() => handleTogglePin("bottom")}
                >
                  <Pin size={12} /> {currentUserRule.loadBottom ? "Pinned Bottom" : "Pin Bottom"}
                </button>
              </div>
              {(mod?.isCore || mod?.isDlc) && (
                <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                  Official Core and DLC expansions keep their canonical tier automatically.
                </div>
              )}
            </div>

            <div className="inspector-card">
              <div className="inspector-section-title">
                <span>Add Custom Ordering Rule</span>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <select
                  className="select-input"
                  style={{ width: 132 }}
                  value={ruleDirection}
                  onChange={(e) => setRuleDirection(e.target.value as "after" | "before")}
                >
                  <option value="after">Load After</option>
                  <option value="before">Load Before</option>
                </select>
                <input
                  type="text"
                  className="text-input"
                  placeholder="Filter target mod..."
                  value={targetSearch}
                  onChange={(e) => setTargetSearch(e.target.value)}
                />
              </div>

              <div style={{ display: "flex", gap: 6 }}>
                <select
                  className="select-input"
                  value={selectedTarget}
                  onChange={(e) => setSelectedTarget(e.target.value)}
                >
                  <option value="">Select target mod...</option>
                  {candidateTargets.map((m) => (
                    <option key={m.packageId} value={m.packageId}>
                      {m.name} ({m.packageId})
                    </option>
                  ))}
                </select>
                <button
                  className="btn btn-primary"
                  disabled={!selectedTarget || savingRule}
                  onClick={handleAddEdgeRule}
                >
                  <Plus size={14} /> Add
                </button>
              </div>
            </div>

            <div className="inspector-card">
              <div className="inspector-section-title">
                <span>Custom Load After ({currentUserRule.loadAfter.length})</span>
              </div>
              {currentUserRule.loadAfter.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>None configured.</div>
              ) : (
                <div className="edge-list">
                  {currentUserRule.loadAfter.map((t) => (
                    <div key={t} className="edge-item">
                      <span className="mono">{modName(t)}</span>
                      <button
                        className="btn btn-icon btn-ghost"
                        disabled={savingRule}
                        onClick={() => handleRemoveEdgeRule("after", t)}
                        title="Remove rule"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="inspector-section-title" style={{ marginTop: 6 }}>
                <span>Custom Load Before ({currentUserRule.loadBefore.length})</span>
              </div>
              {currentUserRule.loadBefore.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>None configured.</div>
              ) : (
                <div className="edge-list">
                  {currentUserRule.loadBefore.map((t) => (
                    <div key={t} className="edge-item">
                      <span className="mono">{modName(t)}</span>
                      <button
                        className="btn btn-icon btn-ghost"
                        disabled={savingRule}
                        onClick={() => handleRemoveEdgeRule("before", t)}
                        title="Remove rule"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
};
