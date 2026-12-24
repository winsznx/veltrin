import type { ReactNode } from "react";
import { BrandWordmark, Logo } from "../../ui/brand.tsx";
import { builtOn, type BuiltOnMark } from "./content.ts";

function MarkName({ mark }: { mark: BuiltOnMark }): ReactNode {
  if (mark.logo === "soroswap") return <BrandWordmark name="soroswap" height={26} />;
  return (
    <span className="lp-mark-name">
      {mark.logo && <Logo name={mark.logo} size={20} decorative />}
      {mark.name}
    </span>
  );
}

/** The networks and protocols the money runs through, each with the one job it does. */
export function BuiltOn(): ReactNode {
  return (
    <section className="lp-strip" aria-labelledby="built-on">
      <h2 id="built-on" className="lp-strip-title">
        {builtOn.title}
      </h2>
      <ul className="lp-marks">
        {builtOn.marks.map((mark) => (
          <li key={mark.name}>
            <MarkName mark={mark} />
            <small>{mark.role}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}
