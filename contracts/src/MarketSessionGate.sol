// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AggregatorV3Interface, INavFeed} from "./interfaces/INavFeed.sol";

/// @title MarketSessionGate — "is the reference price for this tokenized stock live right now?"
/// @notice Reusable market-session primitive for Base protocols that act on tokenized stocks. A token is "live" only if:
///         1. `block.timestamp` is inside an attested regular US session, minus open/close safety margins;
///         2. its registered NAV feed (Chainlink `AggregatorV3Interface`) is not paused, its last round is within
///            `heartbeat + grace`, and the round was published at/after the current session's open;
///         3. no corporate action (multiplier change) is pending within `corporateActionLookahead`.
///         Integrators call `isSessionLive` / `requireSessionLive`, or inherit `SessionGated` and use
///         `onlyDuringSession(token)`.
/// @dev Trust model (see README "MarketSessionGate"):
///      - Attesters (the keeper) publish the session calendar (holidays = no attestation, early closes = earlier
///        `closeTs`) and keeper-attested corporate actions. The NYSE calendar itself is computed off-chain; this is
///        not trustless. A malicious attester can open or close the gate but cannot move funds (the gate holds none).
///      - The owner (two-step transfer) can: add/remove attesters, register/unregister token -> feed mappings and
///        heartbeats, and change margins, grace and the corporate-action lookahead within hard caps.
///      Reads of feeds and tokens are gas-capped staticcalls; malformed responses fail closed.
contract MarketSessionGate {
    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    enum Reason {
        Live,
        NoSession,
        BeforeOpenMargin,
        AfterCloseMargin,
        FeedStale,
        FeedNotThisSession,
        Paused,
        CorporateActionPending,
        FeedNotRegistered
    }

    struct Session {
        uint64 sessionDate; // New York calendar date as YYYYMMDD, e.g. 20261208
        uint64 openTs; // regular-session open (09:30 ET), unix seconds
        uint64 closeTs; // regular-session close (16:00 ET, or 13:00 ET on early-close days), unix seconds
    }

    struct FeedConfig {
        address feed;
        uint32 heartbeat; // seconds
    }

    // ---------------------------------------------------------------------
    // Constants / config
    // ---------------------------------------------------------------------

    uint256 public constant MAX_MARGIN = 1 hours;
    uint256 public constant MAX_GRACE = 6 hours;
    uint256 public constant MAX_HEARTBEAT = 7 days;
    uint256 public constant MAX_LOOKAHEAD = 7 days;
    uint256 public constant MAX_SESSION_LENGTH = 8 hours;
    uint256 private constant CALL_GAS = 100_000;
    uint256 private constant SMALL_CALL_GAS = 30_000;

    address public owner;
    address public pendingOwner;
    mapping(address => bool) public isAttester;

    uint32 public openMargin = 5 minutes;
    uint32 public closeMargin = 5 minutes;
    uint32 public grace = 30 minutes;
    uint32 public corporateActionLookahead = 1 days;

    /// @dev Keyed by the UTC day of `openTs` (a US regular session always lies inside one UTC day).
    mapping(uint32 => Session) private _sessions;
    mapping(address => FeedConfig) private _feeds;
    /// @notice Keeper-attested corporate action: token is not live until this timestamp (0 = none).
    mapping(address => uint64) public corporateActionUntil;

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event AttesterSet(address indexed attester, bool allowed);
    event SessionAttested(uint64 indexed sessionDate, uint64 openTs, uint64 closeTs, address indexed attester);
    event SessionRevoked(uint32 indexed utcDay, address indexed attester);
    event FeedRegistered(address indexed token, address indexed feed, uint32 heartbeat);
    event FeedUnregistered(address indexed token);
    event CorporateActionAttested(address indexed token, uint64 until, address indexed attester);
    event ParamsSet(uint32 openMargin, uint32 closeMargin, uint32 grace, uint32 corporateActionLookahead);

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    error NotOwner();
    error NotPendingOwner();
    error NotAttester();
    error ZeroAddress();
    error InvalidSession(uint64 sessionDate, uint64 openTs, uint64 closeTs);
    error InvalidFeed(address feed);
    error InvalidHeartbeat(uint32 heartbeat);
    error InvalidParams();
    error LengthMismatch();
    // requireSessionLive: one error per non-live reason
    error NoSession();
    error BeforeOpenMargin(uint64 executableFrom);
    error AfterCloseMargin(uint64 executableUntil);
    error FeedStale(address token, uint256 updatedAt);
    error FeedNotThisSession(address token, uint256 updatedAt, uint64 sessionOpen);
    error FeedPaused(address token);
    error CorporateActionPending(address token);
    error FeedNotRegistered(address token);

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAttester() {
        if (!isAttester[msg.sender]) revert NotAttester();
        _;
    }

    constructor() {
        owner = msg.sender;
        emit OwnershipTransferred(address(0), msg.sender);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
        pendingOwner = address(0);
    }

    function setAttester(address attester, bool allowed) external onlyOwner {
        if (attester == address(0)) revert ZeroAddress();
        isAttester[attester] = allowed;
        emit AttesterSet(attester, allowed);
    }

    /// @notice Map a token to its 8-decimal NAV feed and heartbeat (Chainlink tokenized-stock feeds: 24 h).
    function registerFeed(address token, address feed, uint32 heartbeat) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
        if (_decimals(feed) != 8) revert InvalidFeed(feed);
        if (heartbeat == 0 || heartbeat > MAX_HEARTBEAT) revert InvalidHeartbeat(heartbeat);
        _feeds[token] = FeedConfig({feed: feed, heartbeat: heartbeat});
        emit FeedRegistered(token, feed, heartbeat);
    }

    function unregisterFeed(address token) external onlyOwner {
        delete _feeds[token];
        emit FeedUnregistered(token);
    }

    function setParams(uint32 openMargin_, uint32 closeMargin_, uint32 grace_, uint32 lookahead_) external onlyOwner {
        if (openMargin_ > MAX_MARGIN || closeMargin_ > MAX_MARGIN || grace_ > MAX_GRACE || lookahead_ > MAX_LOOKAHEAD) {
            revert InvalidParams();
        }
        (openMargin, closeMargin, grace, corporateActionLookahead) = (openMargin_, closeMargin_, grace_, lookahead_);
        emit ParamsSet(openMargin_, closeMargin_, grace_, lookahead_);
    }

    // ---------------------------------------------------------------------
    // Attestations
    // ---------------------------------------------------------------------

    /// @notice Record a regular session. Holidays are simply never attested; early closes use an earlier `closeTs`.
    ///         Re-attesting the same day overwrites it (corrections).
    function attestSession(uint64 sessionDate, uint64 openTs, uint64 closeTs) public onlyAttester {
        if (
            openTs == 0 || closeTs <= openTs || closeTs - openTs > MAX_SESSION_LENGTH
                || openTs / 1 days != (closeTs - 1) / 1 days || sessionDate < 19_700_101 || sessionDate > 99_991_231
        ) revert InvalidSession(sessionDate, openTs, closeTs);
        _sessions[uint32(openTs / 1 days)] = Session({sessionDate: sessionDate, openTs: openTs, closeTs: closeTs});
        emit SessionAttested(sessionDate, openTs, closeTs, msg.sender);
    }

    function attestSessions(uint64[] calldata dates, uint64[] calldata opens, uint64[] calldata closes) external {
        uint256 n = dates.length;
        if (opens.length != n || closes.length != n) revert LengthMismatch();
        for (uint256 i; i < n; ++i) {
            attestSession(dates[i], opens[i], closes[i]);
        }
    }

    /// @notice Remove a wrongly attested session (e.g. an unscheduled market closure).
    function revokeSession(uint32 utcDay) external onlyAttester {
        delete _sessions[utcDay];
        emit SessionRevoked(utcDay, msg.sender);
    }

    /// @notice Keeper-attested corporate action (for tokens whose multiplier schedule is not readable onchain, or an
    ///         active issuer announcement). The token is not live until `until`; 0 clears it.
    function attestCorporateAction(address token, uint64 until) external onlyAttester {
        corporateActionUntil[token] = until;
        emit CorporateActionAttested(token, until, msg.sender);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function sessionAt(uint256 ts) public view returns (Session memory) {
        return _sessions[uint32(ts / 1 days)];
    }

    function feedOf(address token) external view returns (FeedConfig memory) {
        return _feeds[token];
    }

    /// @notice Is `token`'s reference price live right now? `reason` is a `Reason` value (0 = Live).
    function isSessionLive(address token) public view returns (bool live, uint8 reason) {
        (Reason r,,) = _status(token);
        return (r == Reason.Live, uint8(r));
    }

    /// @notice Reverts with the custom error matching the first failing condition.
    function requireSessionLive(address token) public view {
        (Reason r, uint256 updatedAt, Session memory s) = _status(token);
        if (r == Reason.Live) return;
        if (r == Reason.NoSession) revert NoSession();
        if (r == Reason.BeforeOpenMargin) revert BeforeOpenMargin(s.openTs + openMargin);
        if (r == Reason.AfterCloseMargin) revert AfterCloseMargin(s.closeTs - closeMargin);
        if (r == Reason.FeedNotRegistered) revert FeedNotRegistered(token);
        if (r == Reason.Paused) revert FeedPaused(token);
        if (r == Reason.FeedStale) revert FeedStale(token, updatedAt);
        if (r == Reason.FeedNotThisSession) revert FeedNotThisSession(token, updatedAt, s.openTs);
        revert CorporateActionPending(token);
    }

    /// @notice Latest valid oracle answer (8 decimals) for a registered token; 0 if unreadable or invalid.
    function latestAnswer(address token) external view returns (uint256 answer8, uint256 updatedAt) {
        (bool ok, int256 a, uint256 u) = _readFeed(_feeds[token].feed);
        if (!ok) return (0, 0);
        return (uint256(a), u);
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    function _status(address token) private view returns (Reason r, uint256 updatedAt, Session memory s) {
        uint256 t = block.timestamp;
        s = _sessions[uint32(t / 1 days)];
        if (s.openTs == 0 || t < s.openTs || t >= s.closeTs) return (Reason.NoSession, 0, s);
        if (t < uint256(s.openTs) + openMargin) return (Reason.BeforeOpenMargin, 0, s);
        if (t + closeMargin >= s.closeTs) return (Reason.AfterCloseMargin, 0, s);

        FeedConfig memory f = _feeds[token];
        if (f.feed == address(0)) return (Reason.FeedNotRegistered, 0, s);
        if (_flag(f.feed, INavFeed.paused.selector)) return (Reason.Paused, 0, s);
        (bool ok,, uint256 u) = _readFeed(f.feed);
        if (!ok || t - u > uint256(f.heartbeat) + grace) return (Reason.FeedStale, u, s);
        if (u < s.openTs) return (Reason.FeedNotThisSession, u, s);

        if (_corporateActionPending(token, t)) return (Reason.CorporateActionPending, u, s);
        return (Reason.Live, u, s);
    }

    /// @dev Keeper-attested flag, or a B20 scheduled multiplier change (`effectiveAt()`) within the lookahead.
    function _corporateActionPending(address token, uint256 t) private view returns (bool) {
        if (corporateActionUntil[token] > t) return true;
        (bool hasValue, uint256 effectiveAt) = _uint(token, B20_EFFECTIVE_AT);
        return hasValue && effectiveAt > t && effectiveAt - t <= corporateActionLookahead;
    }

    bytes4 private constant B20_EFFECTIVE_AT = bytes4(keccak256("effectiveAt()"));

    function _readFeed(address feed) private view returns (bool ok, int256 answer, uint256 updatedAt) {
        if (feed == address(0)) return (false, 0, 0);
        (bool success, bytes memory ret) =
            feed.staticcall{gas: CALL_GAS}(abi.encodeCall(AggregatorV3Interface.latestRoundData, ()));
        if (!success || ret.length < 160) return (false, 0, 0);
        (, answer,, updatedAt,) = abi.decode(ret, (uint80, int256, uint256, uint256, uint80));
        ok = answer > 0 && answer <= int256(uint256(type(uint128).max)) && updatedAt != 0
            && updatedAt <= block.timestamp;
    }

    /// @dev Bool view with a gas cap and a 32-byte copy (no return bomb). Missing function => false.
    function _flag(address target, bytes4 sel) private view returns (bool value) {
        (bool has, uint256 v) = _uint(target, sel);
        value = has && v != 0;
    }

    /// @dev No `code.length` check on purpose: B20 tokens are precompiles without bytecode but answer calls.
    ///      An address with no code and no precompile returns empty data, which reads as "no value".
    function _uint(address target, bytes4 sel) private view returns (bool has, uint256 value) {
        uint256 gasCap = SMALL_CALL_GAS;
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, sel)
            let ok := staticcall(gasCap, target, ptr, 4, ptr, 32)
            if and(ok, iszero(lt(returndatasize(), 32))) {
                has := 1
                value := mload(ptr)
            }
        }
    }

    function _decimals(address feed) private view returns (uint256) {
        (bool has, uint256 d) = _uint(feed, AggregatorV3Interface.decimals.selector);
        return has ? d : 0;
    }
}
