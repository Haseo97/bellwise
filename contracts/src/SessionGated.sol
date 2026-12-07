// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MarketSessionGate} from "./MarketSessionGate.sol";

/// @title SessionGated — inherit to restrict functions to live US market sessions.
/// @notice
/// ```solidity
/// contract MyVault is SessionGated {
///     constructor(MarketSessionGate g) SessionGated(g) {}
///     function rebalance(address token) external onlyDuringSession(token) { /* ... */ }
/// }
/// ```
abstract contract SessionGated {
    MarketSessionGate public immutable gate;

    error ZeroGate();

    constructor(MarketSessionGate gate_) {
        if (address(gate_) == address(0)) revert ZeroGate();
        gate = gate_;
    }

    /// @dev Reverts with the gate's custom error (NoSession, FeedStale, CorporateActionPending, ...) unless live.
    modifier onlyDuringSession(address token) {
        gate.requireSessionLive(token);
        _;
    }
}
