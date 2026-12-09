import { describe, expect, it } from "vitest";
import { fillVsOraclePct, formatLeg } from "@/lib/formatLeg";
import { mainnetLegFigures } from "@/lib/mainnet/legFigures";

describe("shared leg formatter", () => {
  it("fill above oracle (Sepolia run 2, NVDA, from the LegFilled event)", () => {
    expect(formatLeg({ ticker: "NVDA", units: 0.6876535, fill: 131.59889114, oracle: 130.8798676 })).toBe(
      "NVDA 0.687654 · fill $131.60 · oracle $130.88 (+0.55%)",
    );
  });
  it("fill below oracle", () => {
    expect(formatLeg({ ticker: "MSFT", units: 0.18993977, fill: 472.9, oracle: 473.8344 })).toBe("MSFT 0.189940 · fill $472.90 · oracle $473.83 (-0.20%)");
  });
  it("missing fill shows a dash and never substitutes the oracle price", () => {
    const s = formatLeg({ ticker: "NVDA", units: 0.6876535, fill: undefined, oracle: 130.8798676 });
    expect(s).toBe("NVDA 0.687654 · fill — · oracle $130.88");
    expect(fillVsOraclePct(undefined, 130.88)).toBeNull();
    expect(formatLeg({ ticker: "X" })).toBe("X — · fill — · oracle —");
  });
  it("mainnet leg: fill from USDC paid / tokens received, oracle not recorded", () => {
    // Dec 8 run, NVDA leg: 0.18 USDC -> 136626 units (8 decimals)
    expect(formatLeg(mainnetLegFigures({ ticker: "NVDA", received: "136626", usdcPaid: "180000" }))).toBe("NVDA 0.001366 · fill $131.75 · oracle —");
    expect(formatLeg(mainnetLegFigures({ ticker: "NVDA", received: null, usdcPaid: null }))).toBe("NVDA — · fill — · oracle —");
  });
});
