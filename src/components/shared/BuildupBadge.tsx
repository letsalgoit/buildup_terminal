import type { BuildupCode } from "../../lib/api/types";
import type { BuildupSide } from "../../lib/buildup/direction";
import { useBuildupColors } from "../../lib/settings/useBuildupColors";
import { resolveBuildupColor, type BuildupColorMap } from "../../lib/settings/buildupColors";

const LABELS: Record<BuildupCode, string> = {
  SLB: "Strong Long Buildup",
  LB: "Long Buildup",
  NB: "No Buildup",
  SB: "Short Buildup",
  SSB: "Strong Short Buildup",
  LU: "Long Unwinding",
  SC: "Short Covering",
};

export function BuildupBadge({
  code,
  side = "futures",
  bgOverride,
  colors: colorsProp,
}: {
  code: BuildupCode | null;
  side?: BuildupSide;
  bgOverride?: { bg: string; fg: string } | null;
  /** Optional per-window color map override — when passed, wins over the global store. */
  colors?: BuildupColorMap;
}) {
  const globalColors = useBuildupColors();
  const c = code ?? "NB";
  const style = bgOverride ?? resolveBuildupColor(colorsProp ?? globalColors, c, side);
  return (
    <span
      className="oc-label-badge"
      style={style ? { background: style.bg, color: style.fg } : undefined}
      title={LABELS[c]}
    >
      {c}
    </span>
  );
}
