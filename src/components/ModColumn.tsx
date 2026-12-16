import React, { useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowLeft, ArrowRight, Search, X } from "lucide-react";
import { computeRowColorStyle } from "../utils/modColors";
import type {
  DiagnosticSeverity,
  InactiveSortMode,
  ModInfo,
  QuickFilter,
  UserModRule,
} from "../types";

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
  sortMode?: InactiveSortMode;
  onSortModeChange?: (s: InactiveSortMode) => void;
  selectedIds: Set<string>;
  inspectedId: string | null;
  userRules: Record<string, UserModRule>;
  modColors: Record<string, string>;
  hideVersionWarnings: boolean;
  gameVersionShort?: string | null;
  onSelect: (ids: Set<string>, primaryId: string | null) => void;
  onTransfer: (ids: string[], insertAtIndex?: number) => void;
  onReorderActive?: (draggedIds: string[], targetIndex: number) => void;
  onContextMenu: (
    e: React.MouseEvent,
    item: ColumnModItem,
    column: "inactive" | "active"
  ) => void;
}

export const ModColumn: React.FC<ModColumnProps> = ({
  kind,
  title,
  items,
  totalCount,
  search,
  onSearchChange,
  filter,
  onFilterChange,
  sortMode,
  onSortModeChange,
  selectedIds,
  inspectedId,
  userRules,
  modColors,
  hideVersionWarnings,
  gameVersionShort,
  onSelect,
  onTransfer,
  onReorderActive,
  onContextMenu,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastClickedIndexRef = useRef<number | null>(null);

  const [isColumnDragOver, setIsColumnDragOver] = useState(false);
  const [dropHint, setDropHint] = useState<{
    index: number;
    position: "before" | "after";
  } | null>(null);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 26,
    overscan: 18,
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
      className={`pane ${isColumnDragOver ? "drag-target-active" : ""}`}
      onDragOver={handleColumnDragOver}
      onDragLeave={handleColumnDragLeave}
      onDrop={handleColumnDrop}
    >
      <div className="pane-header">
        <div className="pane-title">
          <span>{title}</span>
          <span className="pane-count">
            ({items.length === totalCount ? totalCount : `${items.length}/${totalCount}`})
          </span>
        </div>

        {selectedInThisColumn.length > 0 && (
          <button
            className="btn btn-xs"
            onClick={() => onTransfer(selectedInThisColumn)}
            title={
              kind === "inactive"
                ? "Activate selected mods"
                : "Deactivate selected mods"
            }
          >
            {kind === "inactive" ? (
              <>
                Activate ({selectedInThisColumn.length}) <ArrowRight size={12} />
              </>
            ) : (
              <>
                <ArrowLeft size={12} /> Remove ({selectedInThisColumn.length})
              </>
            )}
          </button>
        )}
      </div>

      <div className="pane-toolbar">
        <div className="search-wrap">
          <Search size={12} className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder={`Filter ${title.toLowerCase()} (e.g. -1.7)...`}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            title="Filter by name, author, packageId, Workshop ID, or version (-1.7 excludes 1.7)"
          />
          {search && (
            <button
              className="search-clear"
              onClick={() => onSearchChange("")}
              aria-label="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <select
          className="native-select"
          aria-label={`${title} filter`}
          value={filter}
          onChange={(e) => onFilterChange(e.target.value as QuickFilter)}
        >
          <option value="all">All</option>
          <option value="dlc">DLC</option>
          <option value="outdated">Outdated</option>
          <option value="issues">Issues</option>
          <option value="duplicates">Duplicates</option>
        </select>

        {kind === "inactive" && sortMode && onSortModeChange && (
          <select
            className="native-select"
            aria-label="Sort inactive list"
            value={sortMode}
            onChange={(e) => onSortModeChange(e.target.value as InactiveSortMode)}
            title="Sort inactive mods by"
          >
            <option value="name">Name</option>
            <option value="author">Author</option>
            <option value="folder">Folder</option>
          </select>
        )}
      </div>

      <div ref={scrollRef} className="mod-list-well">
        {items.length === 0 ? (
          <div className="empty-list">
            <div style={{ color: "var(--text-secondary)", fontWeight: 600 }}>No matching mods</div>
            <div>
              {search || filter !== "all"
                ? "Clear search or switch filter back to All."
                : kind === "active"
                  ? "Double-click or drag mods here to activate."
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
              const verInfo = formatBestVersion(mod);
              const userRule = userRules[item.packageId];
              const customHex = modColors[item.packageId];
              const customStyle = customHex ? computeRowColorStyle(customHex) : undefined;
              const isOfficial = Boolean(mod && (mod.isCore || mod.isDlc));
              const isDropBefore =
                dropHint?.index === vRow.index && dropHint.position === "before";
              const isDropAfter =
                dropHint?.index === vRow.index && dropHint.position === "after";

              const nameClass = [
                "mod-name",
                !mod ? "is-missing" : "",
                isOfficial && !customStyle ? "is-official" : "",
                mod && item.issueSeverity === "error" ? "is-error" : "",
                mod && item.issueSeverity === "warning" && !customStyle ? "is-warn" : "",
                customStyle && item.issueSeverity !== "error" ? "is-custom-colored" : "",
              ]
                .filter(Boolean)
                .join(" ");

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
                    vRow.index % 2 === 1 ? "alt" : "",
                    isOfficial ? "is-official-row" : "",
                    customStyle ? "has-custom-color" : "",
                    item.issueSeverity === "error"
                      ? "sev-error"
                      : item.issueSeverity === "warning"
                        ? "sev-warning"
                        : "",
                    isSelected ? "selected" : "",
                    isInspected ? "inspected" : "",
                    isDropBefore ? "drop-before" : "",
                    isDropAfter ? "drop-after" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{
                    ...customStyle,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                  title={item.issueSummary || mod?.rawPackageId || item.packageId}
                >
                  {kind === "active" && (
                    <span className="mod-idx">{(item.activeIndex ?? vRow.index) + 1}</span>
                  )}

                  <div className="mod-name-wrap">
                    <span className={nameClass}>
                      {mod ? mod.name : `${item.packageId} (Not installed)`}
                    </span>
                  </div>

                  <div className="mod-meta-right">
                    {item.issueSeverity === "error" && (
                      <span
                        className="row-flag flag-err"
                        title={item.issueSummary || "Mod error detected"}
                      >
                        ERR
                      </span>
                    )}
                    {userRule?.loadTop && <span className="row-flag flag-pin">TOP</span>}
                    {userRule?.loadBottom && <span className="row-flag flag-pin">BOT</span>}
                    {mod?.hasDuplicateInstall && (
                      <span className="row-flag flag-dup" title="Duplicate installation detected">
                        DUP
                      </span>
                    )}
                    {isOfficial && (
                      <span className="row-flag flag-official">
                        {mod?.isCore ? "CORE" : "DLC"}
                      </span>
                    )}
                    {mod?.source === "local" && (
                      <span className="row-flag flag-local">LOC</span>
                    )}
                    {verInfo && (
                      <span
                        className={`row-ver ${
                          !verInfo.ok && !hideVersionWarnings ? "old" : ""
                        }`}
                      >
                        {verInfo.label}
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
