import { Attribution } from "ox/erc8021";
import type { Hex } from "viem";

/**
 * ERC-8021 Builder Code attribution suffix, appended to every transaction's calldata.
 * Set NEXT_PUBLIC_BUILDER_CODE (from Base Dashboard > Settings > Builder Code).
 * https://docs.base.org/build-on-base/assign-user-attributes
 */
const CODE = process.env.NEXT_PUBLIC_BUILDER_CODE?.trim();

export const DATA_SUFFIX: Hex | undefined = CODE ? Attribution.toDataSuffix({ codes: [CODE] }) : undefined;
