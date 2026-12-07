/**
 * B20 / ERC-8056 multiplier helpers. One token != one share: the multiplier
 * (WAD, 1e18) is the number of underlying shares one token is redeemable for.
 * Mirrors the onchain toUIAmount / fromUIAmount (integer division rounds down).
 */
export const WAD = 10n ** 18n;

/** raw token units -> UI units (underlying-share units, same decimals). */
export function toUIAmount(raw: bigint, multiplierWad: bigint): bigint {
  return (raw * multiplierWad) / WAD;
}

/** UI units -> raw token units. */
export function fromUIAmount(ui: bigint, multiplierWad: bigint): bigint {
  if (multiplierWad === 0n) throw new Error("multiplier is zero");
  return (ui * WAD) / multiplierWad;
}

export function wadToNumber(wad: bigint): number {
  return Number(wad / 10n ** 9n) / 1e9;
}

/** Token reference price = underlying price x multiplier. */
export function tokenReferencePrice(underlyingPrice: number, multiplier: number): number {
  return underlyingPrice * multiplier;
}

/** Implied underlying price from a token-level NAV / feed value. */
export function impliedUnderlyingPrice(tokenPrice: number, multiplier: number): number {
  if (multiplier <= 0) throw new Error("multiplier must be > 0");
  return tokenPrice / multiplier;
}

/** Chainlink 8-decimal answer -> float USD. */
export function feedToUsd(answer: bigint, decimals = 8): number {
  const s = 10n ** BigInt(decimals);
  return Number(answer / s) + Number(answer % s) / Number(s);
}
