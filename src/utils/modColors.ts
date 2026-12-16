import type React from "react";

export interface ModColorPreset {
  name: string;
  hex: string;
}

export const MOD_COLOR_PRESETS: ModColorPreset[] = [
  { name: "Crimson", hex: "#a84448" },
  { name: "Rust", hex: "#b8673a" },
  { name: "Gold", hex: "#b38d38" },
  { name: "Sage Green", hex: "#4d8a64" },
  { name: "Teal", hex: "#3d868e" },
  { name: "Steel Blue", hex: "#4a7fb5" },
  { name: "Plum", hex: "#825b99" },
  { name: "Rose", hex: "#a6587e" },
  { name: "Slate", hex: "#6f7d8f" },
];

function parseHexRgb(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return [r, g, b];
}

function blendRgb(
  base: [number, number, number],
  tint: [number, number, number],
  ratio: number
): string {
  const r = Math.round(base[0] * (1 - ratio) + tint[0] * ratio);
  const g = Math.round(base[1] * (1 - ratio) + tint[1] * ratio);
  const b = Math.round(base[2] * (1 - ratio) + tint[2] * ratio);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Computes restrained flat matte row styling CSS variables from a hex color
 * so custom mod row colors blend cleanly with RimDock's dark desktop theme
 * without neon glare or unreadable text contrast.
 */
export function computeRowColorStyle(hex: string): React.CSSProperties | undefined {
  const rgb = parseHexRgb(hex);
  if (!rgb) return undefined;

  // Lift very dark user-picked colors slightly for the left bar and text harmonization.
  const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  const lifted: [number, number, number] =
    luma < 70
      ? [
          Math.min(255, rgb[0] + 65),
          Math.min(255, rgb[1] + 65),
          Math.min(255, rgb[2] + 65),
        ]
      : rgb;

  const bg = blendRgb([21, 23, 26], rgb, 0.19);
  const bgAlt = blendRgb([26, 29, 33], rgb, 0.21);
  const bgHover = blendRgb([36, 41, 48], rgb, 0.26);
  const text = blendRgb([228, 232, 238], lifted, 0.34);

  return {
    "--row-custom-bar": `rgb(${lifted[0]}, ${lifted[1]}, ${lifted[2]})`,
    "--row-custom-bg": bg,
    "--row-custom-bg-alt": bgAlt,
    "--row-custom-bg-hover": bgHover,
    "--row-custom-text": text,
  } as React.CSSProperties;
}
