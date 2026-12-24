import { useId, type ReactNode } from "react";

function fnv(text: string): number {
  let hash = 0x811c9dc5;
  for (const char of text.toLowerCase()) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** Each scheme stays inside one or two neighbouring hues of the product palette, so no blend turns muddy. */
const SCHEMES = [
  ["#1C4DC0", "#8EB0FF", "#DCE6FF"],
  ["#0E6A42", "#6BD6A0", "#DDF5E8"],
  ["#C8125E", "#F2A6C4", "#FCE8F0"],
  ["#3D4454", "#9FB0D0", "#E4E8F0"],
  ["#934600", "#F3B36B", "#FBEDDB"],
  ["#0F5E73", "#6CC7D9", "#DDF3F7"],
  ["#C8125E", "#F3B36B", "#FDE9DF"],
  ["#1C4DC0", "#6CC7D9", "#E0F0FA"],
] as const;

/** A soft gradient disc generated from an address, so a recipient is never a bare hex string. */
export function Avatar({ address, size = 32 }: { address: string; size?: number }): ReactNode {
  const id = useId().replace(/:/g, "");
  const seed = fnv(address);
  const [deep, mid, light] = SCHEMES[seed % SCHEMES.length]!;
  const at = (shift: number) => (6 + (((seed >>> shift) & 0xff) / 255) * 20) / 32;
  return (
    <svg className="avatar" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <radialGradient id={`${id}a`} cx={at(3)} cy={at(11)} r="0.75">
          <stop offset="0" stopColor={mid} />
          <stop offset="1" stopColor={mid} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}b`} cx={at(19)} cy={at(25)} r="0.5">
          <stop offset="0" stopColor={light} />
          <stop offset="1" stopColor={light} stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="16" cy="16" r="16" fill={deep} />
      <circle cx="16" cy="16" r="16" fill={`url(#${id}a)`} />
      <circle cx="16" cy="16" r="16" fill={`url(#${id}b)`} />
      <circle cx="16" cy="16" r="15.5" fill="none" stroke="#000" strokeOpacity="0.08" />
    </svg>
  );
}
