import type { ReactNode } from "react";
import { useTheme } from "../lib/theme.ts";

/**
 * The Split coin: one coin cut in two, a half going out and a half coming back.
 * It is the only mark, at every size from the 16 px favicon up.
 */
export const MARK_PATHS = ["M16 29.5A21.5 21.5 0 0 1 59 29.5Z", "M5 34.5A21.5 21.5 0 0 0 48 34.5Z"] as const;

export function Mark({ size = 26, color = "var(--mark)" }: { size?: number; color?: string }): ReactNode {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {MARK_PATHS.map((d) => (
        <path key={d} d={d} fill={color} />
      ))}
    </svg>
  );
}

export function Wordmark({ size = 26, className = "" }: { size?: number; className?: string }): ReactNode {
  return (
    <span className={`brand ${className}`} style={{ fontSize: Math.round(size * 0.74) }}>
      <Mark size={size} />
      <span className="brand-word">Veltrin</span>
    </span>
  );
}

export type LogoName = "usdc" | "base" | "stellar" | "xlm" | "circle" | "ethereum" | "polygon" | "blend" | "reflector" | "redstone";

const LOGOS: Record<LogoName, { light: string; dark: string; alt: string }> = {
  usdc: { light: "usdc.svg", dark: "usdc.svg", alt: "USDC" },
  base: { light: "base-blue.svg", dark: "base-blue.svg", alt: "Base" },
  stellar: { light: "stellar-black.png", dark: "stellar-white.png", alt: "Stellar" },
  xlm: { light: "stellar-black.png", dark: "stellar-white.png", alt: "XLM" },
  circle: { light: "circle.svg", dark: "circle.svg", alt: "Circle" },
  ethereum: { light: "ethereum.svg", dark: "ethereum.svg", alt: "Ethereum" },
  polygon: { light: "polygon-purple.svg", dark: "polygon-white.svg", alt: "Polygon" },
  blend: { light: "blend.png", dark: "blend.png", alt: "Blend" },
  reflector: { light: "reflector-light.svg", dark: "reflector-dark.svg", alt: "Reflector" },
  redstone: { light: "redstone.svg", dark: "redstone.svg", alt: "RedStone" },
};

/** Full logos, shown at their own proportions where a brand is named on its own card. */
const WORDMARKS = {
  blend: { light: "blend-light.png", dark: "blend-dark.png", alt: "Blend", ratio: 1200 / 360 },
  soroswap: { light: "soroswap-light.svg", dark: "soroswap-dark.svg", alt: "Soroswap", ratio: 162 / 56 },
  redstone: { light: "redstone-light.svg", dark: "redstone-dark.svg", alt: "RedStone", ratio: 128 / 24 },
} as const;

export function BrandWordmark({ name, height }: { name: keyof typeof WORDMARKS; height: number }): ReactNode {
  const theme = useTheme();
  const entry = WORDMARKS[name];
  return <img className="logo" src={`/logos/${entry[theme]}`} height={height} width={Math.round(height * entry.ratio)} alt={entry.alt} loading="lazy" decoding="async" />;
}

/** Official logos from each brand kit. Licence notes are in the README. */
export function Logo({ name, size = 20, decorative = false, className = "" }: { name: LogoName; size?: number; decorative?: boolean; className?: string }): ReactNode {
  const theme = useTheme();
  const entry = LOGOS[name];
  return (
    <img className={`logo ${className}`} src={`/logos/${entry[theme]}`} width={size} height={size} alt={decorative ? "" : entry.alt} loading="lazy" decoding="async" />
  );
}

/** Base's square never appears without the word, so it can't be mistaken for a placeholder. */
export function BaseTag({ label = "Base" }: { label?: string }): ReactNode {
  return (
    <span className="chain">
      <Logo name="base" size={12} decorative />
      {label}
    </span>
  );
}

/** Chains whose official logo the app ships. Any other chain shows its name alone. */
const CHAIN_LOGOS: Partial<Record<string, LogoName>> = { "base-sepolia": "base", "ethereum-sepolia": "ethereum", "polygon-amoy": "polygon" };

export const chainLogo = (chain: string): LogoName | undefined => CHAIN_LOGOS[chain];

export function ChainTag({ chain, label }: { chain: string; label: string }): ReactNode {
  const logo = chainLogo(chain);
  return (
    <span className="chain">
      {logo && <Logo name={logo} size={12} decorative />}
      {label}
    </span>
  );
}

export function StellarTag({ label = "Stellar" }: { label?: string }): ReactNode {
  return (
    <span className="chain">
      <Logo name="stellar" size={12} decorative />
      {label}
    </span>
  );
}

export function Usdc({ size = 16 }: { size?: number }): ReactNode {
  return (
    <span className="unit-usdc">
      <Logo name="usdc" size={size} decorative />
      USDC
    </span>
  );
}
