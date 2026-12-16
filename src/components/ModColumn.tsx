import React, { useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowLeft, ArrowRight, Search, X } from "lucide-react";
import type { DiagnosticSeverity, ModInfo, QuickFilter, UserModRule } from "../types";

export interface ColumnModItem {
  packageId: string;
  modInfo?: ModInfo;
  activeIndex?: number; // 0-based index inside the full Active list
  issueSeverity: DiagnosticSeverity | null;
  issueSummary?: string;
}

interface ModColumnProps {
  kind: "inactive" | "active";
  title: string;
  items: ColumnModItem[];
  totalCount: number;
  search: string;
  onSearchChange: (val: string) => void;
  filter: QuickFilter;
  onFilterChange: (f: QuickFilter) => void;
  selectedIds: Set<string>;
  inspectedId: string | null;
  userRules: Record<string, UserModRule>;
  gameVersionShort?: string | null;
  onSelect: (ids: Set<string>, primaryId: string | null) => void;
  onTransfer: (ids: string[], insertAtIndex?: number) => void;
  onReorderActive?: (draggedIds: string[], targetIndex: number) => void;
  onContextMenu: (e: React.MouseEvent, item: ColumnModItem, column: "inactive" | "active") => void;
}

const FILTERS: { id: QuickFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "dlc", label: "DLC" },
  { id: "outdated", label: "Outdated" },
  { id: "issues", label: "Issues" },
];

export const ModColumn: React.FC<ModColumnProps> = ({
  kind,
  title,
  items,
  totalCount,
  search,
  onSearchChange,
  filter,
  onFilterChange,
  selectedIds,
  inspectedId,
  userRules,
  gameVersionShort,
  onSelect,
  onTransfer,
  onReorderActive,
  onContextMenu,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastClickedIndexRef = useRef<number | null>(null);

  const [isColumnDragOver, setIsColumnDragOver] = useState(false);
  const [dropHint, setDropHint] = useState<{ index: number; position: "before" | "after" } | null>(
    null
  );

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 36,
    overscan: 14,
  });

  const selectedInThisColumn = useMemo(() => {
    const out: string[] = [];
    for (const item of items) {
      if (selectedIds.has(item.packageId)) {
        out.push(item.packageId);
      }
    }
    return out;
  }, [items, selectedIds]);

  const handleRowClick = (e: React.MouseEvent, index: number, pkgId: string) => {
    const next = new Set(selectedIds);
    if (e.shiftKey && lastClickedIndexRef.current !== null) {
      const start = Math.min(lastClickedIndexRef.current, index);
      const end = Math.max(lastClickedIndexRef.current, index);
      if (!e.ctrlKey && !e.metaKey) {
        next.clear();
      }
      for (let i = start; i <= end; i++) {
        if (items[i]) next.add(items[i].packageId);
      }
    } else if (e.ctrlKey || e.metaKey) {
      if (next.has(pkgId)) {
        next.delete(pkgId);
      } else {
        next.add(pkgId);
      }
      lastClickedIndexRef.current = index;
    } else {
      next.clear();
      next.add(pkgId);
      lastClickedIndexRef.current = index;
    }
    onSelect(next, pkgId);
  };

  const handleDragStart = (e: React.DragEvent, pkgId: string) => {
    const ids = selectedIds.has(pkgId)
      ? items.filter((it) => selectedIds.has(it.packageId)).map((it) => it.packageId)
      : [pkgId];

    e.dataTransfer.setData(
      "application/x-rimdock-mods",
      JSON.stringify({ sourceColumn: kind, ids })
    );
    e.dataTransfer.effectAllowed = "move";
  };

  const parseDragPayload = (
    e: React.DragEvent
  ): { sourceColumn: "inactive" | "active"; ids: string[] } | null => {
    const raw = e.dataTransfer.getData("application/x-rimdock-mods");
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };

  const handleColumnDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("application/x-rimdock-mods")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setIsColumnDragOver(true);
  };

  const handleColumnDragLeave = (e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsColumnDragOver(false);
      setDropHint(null);
    }
  };

  const handleColumnDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsColumnDragOver(false);
    setDropHint(null);
    const payload = parseDragPayload(e);
    if (!payload || payload.ids.length === 0) return;

    if (payload.sourceColumn !== kind) {
      onTransfer(payload.ids);
    } else if (kind === "active" && onReorderActive) {
      onReorderActive(payload.ids, totalCount);
    }
  };

  const handleRowDragOver = (e: React.DragEvent, rowIdx: number) => {
    if (kind !== "active") return;
    if (!e.dataTransfer.types.includes("application/x-rimdock-mods")) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const position = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
    setDropHint({ index: rowIdx, position });
    setIsColumnDragOver(true);
  };

  const handleRowDrop = (e: React.DragEvent, item: ColumnModItem, rowIdx: number) => {
    if (kind !== "active") return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const position = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
    setIsColumnDragOver(false);
    setDropHint(null);

    const payload = parseDragPayload(e);
    if (!payload || payload.ids.length === 0) return;

    const baseTargetIdx = item.activeIndex ?? rowIdx;
    const insertIdx = position === "after" ? baseTargetIdx + 1 : baseTargetIdx;

    if (payload.sourceColumn === "active" && onReorderActive) {
      onReorderActive(payload.ids, insertIdx);
    } else if (payload.sourceColumn === "inactive") {
      onTransfer(payload.ids, insertIdx);
    }
  };

  const formatBestVersion = (modInfo?: ModInfo): { label: string; ok: boolean } | null => {
    if (!modInfo || modInfo.isCore || modInfo.isDlc) return null;
    if (modInfo.supportedVersions.length === 0) {
      return { label: "?", ok: false };
    }
    if (gameVersionShort && modInfo.supportedVersions.includes(gameVersionShort)) {
      return { label: gameVersionShort, ok: true };
    }
    const latest = modInfo.supportedVersions[modInfo.supportedVersions.length - 1];
    return { label: latest, ok: modInfo.supportedForGameVersion };
  };

  return (
    <section
      className={`dock-panel ${isColumnDragOver ? "drag-target-active" : ""}`}
      onDragOver={handleColumnDragOver}
      onDragLeave={handleColumnDragLeave}
      onDrop={handleColumnDrop}
    >
      <div className="panel-header">
        <div className="panel-header-top">
          <div className="panel-title-group">
            <h2 className="panel-title">{title}</h2>
            <span className="count-badge">
              {items.length === totalCount ? totalCount : `${items.length} / ${totalCount}`}
            </span>
          </div>
          {selectedInThisColumn.length > 0 && (
            <button
              className="btn btn-sm"
              onClick={() => onTransfer(selectedInThisColumn)}
              title={
                kind === "inactive"
                  ? "Move selected mods to Active"
                  : "Move selected mods to Inactive"
              }
            >
              {kind === "inactive" ? (
                <>
                  Activate ({selectedInThisColumn.length}) <ArrowRight size={13} />
                </>
              ) : (
                <>
                  <ArrowLeft size={13} /> Deactivate ({selectedInThisColumn.length})
                </>
              )}
            </button>
          )}
        </div>

        <div className="search-row">
          <div className="search-input-wrap">
            <Search size={13} className="search-icon" />
            <input
              type="text"
              className="search-input"
              placeholder={`Search ${title.toLowerCase()} mods...`}
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {search && (
              <button
                className="search-clear"
                onClick={() => onSearchChange("")}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="filter-pills">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              className={`filter-pill ${filter === f.id ? "active" : ""}`}
              onClick={() => onFilterChange(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div ref={scrollRef} className="mod-list-scroll">
        {items.length === 0 ? (
          <div className="empty-list">
            <div style={{ fontWeight: 600, color: "var(--text-secondary)" }}>No mods match</div>
            <div style={{ fontSize: 12 }}>
              {search || filter !== "all"
                ? "Try clearing your search or switching back to All."
                : kind === "active"
                  ? "Double-click or drag mods here to activate them."
                  : "All installed mods are currently active."}
            </div>
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const item = items[vRow.index];
              const isSelected = selectedIds.has(item.packageId);
              const isInspected = inspectedId === item.packageId;
              const mod = item.modInfo;
              const verBadge = formatBestVersion(mod);
              const userRule = userRules[item.packageId];
              const isDropBefore =
                dropHint?.index === vRow.index && dropHint.position === "before";
              const isDropAfter =
                dropHint?.index === vRow.index && dropHint.position === "after";

              return (
                <div
                  key={item.packageId}
                  draggable
                  onDragStart={(e) => handleDragStart(e, item.packageId)}
                  onDragOver={(e) => handleRowDragOver(e, vRow.index)}
                  onDrop={(e) => handleRowDrop(e, item, vRow.index)}
                  onClick={(e) => handleRowClick(e, vRow.index, item.packageId)}
                  onDoubleClick={() => onTransfer([item.packageId])}
                  onContextMenu={(e) => onContextMenu(e, item, kind)}
                  className={[
                    "mod-row",
                    isSelected ? "selected" : "",
                    isInspected ? "inspected" : "",
                    isDropBefore ? "drop-before" : "",
                    isDropAfter ? "drop-after" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                  }}
                  title={item.issueSummary || mod?.rawPackageId || item.packageId}
                >
                  {kind === "active" && (
                    <span className="mod-order-idx">{(item.activeIndex ?? vRow.index) + 1}</span>
                  )}

                  <span
                    className={`status-dot ${
                      item.issueSeverity === "error"
                        ? "error"
                        : item.issueSeverity === "warning"
                          ? "warning"
                          : "none"
                    }`}
                  />

                  <div className="mod-name-col">
                    <span className={`mod-name ${!mod ? "missing" : ""}`}>
                      {mod ? mod.name : `${item.packageId} (Not installed)`}
                    </span>
                  </div>

                  <div className="mod-badges">
                    {userRule?.loadTop && <span className="tag-badge tag-pin">TOP</span>}
                    {userRule?.loadBottom && <span className="tag-badge tag-pin">BOT</span>}
                    {(mod?.isCore || mod?.isDlc) && (
                      <span className="tag-badge tag-dlc">{mod.isCore ? "CORE" : "DLC"}</span>
                    )}
                    {mod?.source === "local" && (
                      <span className="tag-badge tag-local">LOCAL</span>
                    )}
                    {verBadge && (
                      <span
                        className={`tag-badge ${verBadge.ok ? "tag-ver-ok" : "tag-ver-old"}`}
                      >
                        {verBadge.label}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
