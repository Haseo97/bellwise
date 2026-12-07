// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MarketSessionGate} from "./MarketSessionGate.sol";
import {SessionGated} from "./SessionGated.sol";

/// @title BasketScheduler — Bellwise recurring-buy paper ledger for tokenized-stock baskets
/// @notice TESTNET PAPER LEDGER. This contract holds NO funds and NO tokens. It records recurring-buy schedules
///         for themed baskets of Coinbase tokenized stocks (NVDAc, MSFTc, ...), and on each execution records
///         VIRTUAL holdings and emits events. Nothing is transferred, swapped or custodied.
/// @dev First integrator of `MarketSessionGate`. A run only executes if, for EVERY leg, the gate reports the token as
///      live (attested US session minus margins, feed fresh within heartbeat + grace and updated this session, not
///      paused, no pending corporate action) and the caller's execution quote is within `maxDeviationBps` of the
///      gate's oracle answer. Fills are recorded at the ORACLE price; the caller's quote only feeds the deviation
///      guard, so a permissionless caller cannot bias recorded fills.
///      Hard errors (bad input, not due, unknown schedule) revert. Soft pre-trade failures emit `ExecutionSkipped`
///      and return `false` without any state change when called by the keeper/owner; for any other caller they
///      revert with `PreTradeCheckFailed`, so the onchain skip trail cannot be spammed.
///      The only external calls are view calls to the gate (which itself uses gas-capped staticcalls), all made
///      before any state write, so no reentrancy guard is required.
contract BasketScheduler is SessionGated {
    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    enum Cadence {
        Daily,
        Weekly,
        Monthly
    }

    enum SkipReason {
        MarketClosed,
        StaleOracle,
        OraclePaused,
        Deviation,
        InvalidOracle,
        OffchainCheck,
        FrozenOracle,
        CorporateAction
    }

    struct Leg {
        address token; // tokenized stock (key in MarketSessionGate)
        uint16 weightBps;
    }

    struct Schedule {
        address owner;
        bytes32 themeId;
        uint128 amountUsd6; // USD notional per run, 6 decimals
        Cadence cadence;
        uint64 nextRunAt;
        uint16 maxDeviationBps;
        uint16 cashBufferBps;
        uint16 maxPerStockBps;
        bool active;
        uint32 runs;
        uint64 lastSkipReportAt;
    }

    // ---------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------

    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_LEGS = 10;
    uint256 public constant MAX_DEVIATION_CAP_BPS = 1_000;
    uint256 public constant SKIP_REPORT_COOLDOWN = 30 minutes;
    uint256 public constant NO_LEG = type(uint256).max;
    uint256 public constant MIN_AMOUNT_USD6 = 1e6; // $1 per run

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------

    address public owner;
    address public pendingOwner;
    address public keeper;

    uint256 private _scheduleCount;
    mapping(uint256 => Schedule) private _schedules;
    mapping(uint256 => Leg[]) private _legs;
    mapping(address => uint256[]) private _schedulesOf;

    /// @notice Virtual token units (8 decimals) per schedule per leg token.
    mapping(uint256 => mapping(address => uint256)) public holdings;
    /// @notice Cumulative USD (6 decimals) virtually invested per schedule.
    mapping(uint256 => uint256) public totalInvestedUsd6;
    /// @notice Cumulative USD (6 decimals) kept as cash buffer (incl. rounding dust) per schedule.
    mapping(uint256 => uint256) public cashReservedUsd6;

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event KeeperSet(address indexed keeper);
    event ScheduleCreated(
        uint256 indexed id,
        address indexed owner,
        bytes32 indexed themeId,
        uint128 amountUsd6,
        Cadence cadence,
        uint64 nextRunAt
    );
    event ScheduleCancelled(uint256 indexed id, address indexed owner);
    event ExecutionSkipped(uint256 indexed id, uint256 legIndex, SkipReason reason, string detail);
    event BasketExecuted(uint256 indexed id, uint32 run, uint128 investedUsd6, uint128 cashUsd6, uint64 nextRunAt);
    event LegFilled(uint256 indexed id, uint32 run, address token, uint256 quote8, uint256 oracle8, uint256 units8);

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    error NotOwner();
    error NotKeeper();
    error ZeroAddress();
    error NotPendingOwner();
    // createSchedule validation
    error NoLegs();
    error TooManyLegs(uint256 count);
    error ZeroToken(uint256 legIndex);
    error DuplicateToken(address token);
    error TokenNotRegistered(address token);
    error InvalidWeight(uint256 legIndex, uint16 weightBps);
    error InvalidMaxPerStock(uint16 maxPerStockBps);
    error WeightSumMismatch(uint256 totalBps);
    error AmountTooSmall(uint128 amountUsd6);
    error InvalidMaxDeviation(uint16 maxDeviationBps);
    // schedule lifecycle / execution
    error NotScheduleOwner();
    error ScheduleNotFound(uint256 id);
    error ScheduleInactive(uint256 id);
    error NotDue(uint64 nextRunAt);
    error QuoteLengthMismatch(uint256 expected, uint256 actual);
    error ZeroQuote(uint256 legIndex);
    error QuoteOutOfRange(uint256 legIndex);
    error SkipReportThrottled(uint64 nextAllowedAt);
    error PreTradeCheckFailed(uint256 legIndex, SkipReason reason);

    // ---------------------------------------------------------------------
    // Modifiers / admin
    // ---------------------------------------------------------------------

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyKeeperOrOwner() {
        if (msg.sender != keeper && msg.sender != owner) revert NotKeeper();
        _;
    }

    constructor(MarketSessionGate gate_) SessionGated(gate_) {
        owner = msg.sender;
        emit OwnershipTransferred(address(0), msg.sender);
    }

    /// @notice Start a two-step ownership transfer; `newOwner` must call `acceptOwnership`.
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

    /// @notice Set the keeper. Zero address disables the keeper role (owner keeper powers remain).
    function setKeeper(address keeper_) external onlyOwner {
        keeper = keeper_;
        emit KeeperSet(keeper_);
    }

    // ---------------------------------------------------------------------
    // Schedules
    // ---------------------------------------------------------------------

    function createSchedule(
        bytes32 themeId,
        Leg[] calldata legs,
        uint128 amountUsd6,
        Cadence cadence,
        uint64 firstRunAt,
        uint16 maxDeviationBps,
        uint16 cashBufferBps,
        uint16 maxPerStockBps
    ) external returns (uint256 id) {
        if (maxPerStockBps > BPS) revert InvalidMaxPerStock(maxPerStockBps);
        if (amountUsd6 < MIN_AMOUNT_USD6) revert AmountTooSmall(amountUsd6);
        if (maxDeviationBps == 0 || maxDeviationBps > MAX_DEVIATION_CAP_BPS) {
            revert InvalidMaxDeviation(maxDeviationBps);
        }
        _validateLegs(legs, cashBufferBps, maxPerStockBps);

        id = ++_scheduleCount;
        uint64 nextRunAt = firstRunAt == 0 ? uint64(block.timestamp) : firstRunAt;

        _schedules[id] = Schedule({
            owner: msg.sender,
            themeId: themeId,
            amountUsd6: amountUsd6,
            cadence: cadence,
            nextRunAt: nextRunAt,
            maxDeviationBps: maxDeviationBps,
            cashBufferBps: cashBufferBps,
            maxPerStockBps: maxPerStockBps,
            active: true,
            runs: 0,
            lastSkipReportAt: 0
        });
        Leg[] storage stored = _legs[id];
        for (uint256 i; i < legs.length; ++i) {
            stored.push(legs[i]);
        }
        _schedulesOf[msg.sender].push(id);

        emit ScheduleCreated(id, msg.sender, themeId, amountUsd6, cadence, nextRunAt);
    }

    function _validateLegs(Leg[] calldata legs, uint16 cashBufferBps, uint16 maxPerStockBps) private view {
        uint256 n = legs.length;
        if (n == 0) revert NoLegs();
        if (n > MAX_LEGS) revert TooManyLegs(n);
        uint256 total = cashBufferBps;
        for (uint256 i; i < n; ++i) {
            address token = legs[i].token;
            uint16 w = legs[i].weightBps;
            if (token == address(0)) revert ZeroToken(i);
            if (gate.feedOf(token).feed == address(0)) revert TokenNotRegistered(token);
            if (w == 0 || w > maxPerStockBps) revert InvalidWeight(i, w);
            for (uint256 j; j < i; ++j) {
                if (legs[j].token == token) revert DuplicateToken(token);
            }
            total += w;
        }
        if (total != BPS) revert WeightSumMismatch(total);
    }

    function cancelSchedule(uint256 id) external {
        Schedule storage s = _existing(id);
        if (msg.sender != s.owner) revert NotScheduleOwner();
        if (!s.active) revert ScheduleInactive(id);
        s.active = false;
        emit ScheduleCancelled(id, msg.sender);
    }

    // ---------------------------------------------------------------------
    // Execution
    // ---------------------------------------------------------------------

    /// @notice Execute a due run. Callable by anyone; fills are recorded at the oracle price.
    /// @param quotes8 Per-leg execution quote in USD with 8 decimals (same order as `getLegs(id)`), checked
    ///        against the gate's oracle answer with `maxDeviationBps`.
    /// @return executed True if the run was recorded, false if it was skipped (keeper/owner only; see
    ///         `ExecutionSkipped`). Other callers revert with `PreTradeCheckFailed` instead of skipping.
    function execute(uint256 id, uint256[] calldata quotes8) external returns (bool executed) {
        Schedule storage s = _existing(id);
        if (!s.active) revert ScheduleInactive(id);
        if (block.timestamp < s.nextRunAt) revert NotDue(s.nextRunAt);
        Leg[] storage legs = _legs[id];
        uint256 n = legs.length;
        if (quotes8.length != n) revert QuoteLengthMismatch(n, quotes8.length);
        for (uint256 i; i < n; ++i) {
            if (quotes8[i] == 0) revert ZeroQuote(i);
            if (quotes8[i] > type(uint128).max) revert QuoteOutOfRange(i);
        }

        // (1) MarketSessionGate for every leg, then (2) quote vs oracle. Reads only; no state written yet.
        uint256[] memory oracle8 = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            (bool ok, uint256 legIndex, SkipReason reason, string memory detail, uint256 answer) =
                _checkLeg(i, legs[i].token, quotes8[i], s.maxDeviationBps);
            if (!ok) {
                _skip(id, legIndex, reason, detail);
                return false;
            }
            oracle8[i] = answer;
        }

        // (3) Record virtual fills.
        uint32 run = s.runs + 1;
        uint256 amount = s.amountUsd6;
        uint256 invested;
        for (uint256 i; i < n; ++i) {
            invested += _fillLeg(id, run, legs[i], amount, quotes8[i], oracle8[i]);
        }
        uint256 cash = amount - invested;
        totalInvestedUsd6[id] += invested;
        cashReservedUsd6[id] += cash;
        s.runs = run;

        uint256 interval = _interval(s.cadence);
        uint256 next = uint256(s.nextRunAt) + interval;
        if (next <= block.timestamp) next = block.timestamp + interval; // missed runs: no catch-up burst
        s.nextRunAt = uint64(next);

        emit BasketExecuted(id, run, uint128(invested), uint128(cash), uint64(next));
        return true;
    }

    /// @notice Record an off-chain pre-trade check failure for a due schedule (throttled to once per 30 min).
    function reportSkip(uint256 id, string calldata detail) external onlyKeeperOrOwner {
        Schedule storage s = _existing(id);
        if (!s.active) revert ScheduleInactive(id);
        if (block.timestamp < s.nextRunAt) revert NotDue(s.nextRunAt);
        uint64 last = s.lastSkipReportAt;
        if (last != 0 && block.timestamp < uint256(last) + SKIP_REPORT_COOLDOWN) {
            revert SkipReportThrottled(uint64(uint256(last) + SKIP_REPORT_COOLDOWN));
        }
        s.lastSkipReportAt = uint64(block.timestamp);
        emit ExecutionSkipped(id, NO_LEG, SkipReason.OffchainCheck, detail);
    }

    /// @dev Soft skip: auditable event for the keeper/owner, hard revert for anyone else (no spam).
    function _skip(uint256 id, uint256 legIndex, SkipReason reason, string memory detail) private {
        if (msg.sender != keeper && msg.sender != owner) revert PreTradeCheckFailed(legIndex, reason);
        emit ExecutionSkipped(id, legIndex, reason, detail);
    }

    /// @dev Gate status for one leg, mapped to a skip reason; session-wide reasons report `NO_LEG`.
    function _checkLeg(uint256 i, address token, uint256 quote8, uint16 maxDeviationBps)
        private
        view
        returns (bool ok, uint256 legIndex, SkipReason reason, string memory detail, uint256 answer8)
    {
        (bool live, uint8 r) = gate.isSessionLive(token);
        if (!live) {
            MarketSessionGate.Reason gr = MarketSessionGate.Reason(r);
            if (gr == MarketSessionGate.Reason.NoSession) {
                return (false, NO_LEG, SkipReason.MarketClosed, "gate: no live US session", 0);
            }
            if (gr == MarketSessionGate.Reason.BeforeOpenMargin) {
                return (false, NO_LEG, SkipReason.MarketClosed, "gate: inside the opening margin", 0);
            }
            if (gr == MarketSessionGate.Reason.AfterCloseMargin) {
                return (false, NO_LEG, SkipReason.MarketClosed, "gate: inside the closing margin", 0);
            }
            if (gr == MarketSessionGate.Reason.FeedStale) {
                return (false, i, SkipReason.StaleOracle, "gate: oracle older than heartbeat + grace", 0);
            }
            if (gr == MarketSessionGate.Reason.FeedNotThisSession) {
                return (false, i, SkipReason.FrozenOracle, "gate: no oracle update since the session opened", 0);
            }
            if (gr == MarketSessionGate.Reason.Paused) return (false, i, SkipReason.OraclePaused, "gate: oracle paused", 0);
            if (gr == MarketSessionGate.Reason.CorporateActionPending) {
                return (false, i, SkipReason.CorporateAction, "gate: corporate action pending", 0);
            }
            return (false, i, SkipReason.InvalidOracle, "gate: token not registered", 0);
        }
        (answer8,) = gate.latestAnswer(token);
        uint256 diff = quote8 > answer8 ? quote8 - answer8 : answer8 - quote8;
        if (diff * BPS > uint256(maxDeviationBps) * answer8) {
            return (false, i, SkipReason.Deviation, "quote deviates from NAV", answer8);
        }
        return (true, i, SkipReason.MarketClosed, "", answer8);
    }

    /// @dev Records the virtual fill of one leg at the oracle price; returns the USD (6 decimals) allocated.
    function _fillLeg(uint256 id, uint32 run, Leg storage leg, uint256 amountUsd6, uint256 quote8, uint256 oracle8)
        private
        returns (uint256 legUsd6)
    {
        address token = leg.token;
        legUsd6 = amountUsd6 * leg.weightBps / BPS;
        // tokens = usd / price: usd6 * 1e2 -> usd8, then * 1e8 for 8-decimal token units.
        uint256 units8 = legUsd6 * 1e10 / oracle8;
        holdings[id][token] += units8;
        emit LegFilled(id, run, token, quote8, oracle8, units8);
    }

    function _interval(Cadence c) private pure returns (uint256) {
        if (c == Cadence.Daily) return 1 days;
        if (c == Cadence.Weekly) return 7 days;
        return 30 days;
    }

    function _existing(uint256 id) private view returns (Schedule storage s) {
        s = _schedules[id];
        if (s.owner == address(0)) revert ScheduleNotFound(id);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function getSchedule(uint256 id) external view returns (Schedule memory) {
        return _existing(id);
    }

    function getLegs(uint256 id) external view returns (Leg[] memory) {
        _existing(id);
        return _legs[id];
    }

    function scheduleCount() external view returns (uint256) {
        return _scheduleCount;
    }

    function holdingsOf(uint256 id) external view returns (address[] memory tokens, uint256[] memory units8) {
        _existing(id);
        Leg[] storage legs = _legs[id];
        uint256 n = legs.length;
        tokens = new address[](n);
        units8 = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            tokens[i] = legs[i].token;
            units8[i] = holdings[id][tokens[i]];
        }
    }

    function schedulesOf(address account) external view returns (uint256[] memory) {
        return _schedulesOf[account];
    }

    function isDue(uint256 id) external view returns (bool) {
        Schedule storage s = _schedules[id];
        return s.owner != address(0) && s.active && block.timestamp >= s.nextRunAt;
    }
}
