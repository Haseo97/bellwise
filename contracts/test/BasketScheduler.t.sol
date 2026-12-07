// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BasketScheduler} from "../src/BasketScheduler.sol";
import {MarketSessionGate} from "../src/MarketSessionGate.sol";
import {SessionGated} from "../src/SessionGated.sol";
import {MockNavFeed} from "../src/MockNavFeed.sol";

contract BasketSchedulerTest is Test {
    MarketSessionGate internal gate;
    BasketScheduler internal sched;
    MockNavFeed internal nvda;
    MockNavFeed internal msft;
    MockNavFeed internal goog;

    // Gate keys are the (mainnet) token addresses; here plain labels.
    address internal tN = makeAddr("NVDAc");
    address internal tM = makeAddr("MSFTc");
    address internal tG = makeAddr("GOOGLc");

    address internal keeper = makeAddr("keeper");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    bytes32 internal constant THEME = keccak256("ai-compute");

    // Mon 2026-12-07 (UTC day 20794). Regular session 09:30-16:00 ET = 14:30-21:00 UTC (EST).
    uint32 internal constant DAY = 20_794;
    uint256 internal constant MIDNIGHT = uint256(DAY) * 1 days;
    uint64 internal constant OPEN = uint64(MIDNIGHT) + 14 hours + 30 minutes;
    uint64 internal constant CLOSE = uint64(MIDNIGHT) + 21 hours;
    uint256 internal constant T = MIDNIGHT + 15 hours; // in session (after the 5 min margin)

    int256 internal constant P_NVDA = 180e8;
    int256 internal constant P_MSFT = 500e8;
    int256 internal constant P_GOOG = 300e8;

    uint128 internal constant AMOUNT = 100e6; // $100
    uint16 internal constant DEV = 200; // 2%
    uint16 internal constant CASH = 1000;
    uint16 internal constant MAXPER = 5000;
    uint256 internal constant NO_LEG = type(uint256).max;

    function setUp() public {
        vm.warp(T);
        gate = new MarketSessionGate();
        gate.setAttester(keeper, true);
        sched = new BasketScheduler(gate);
        sched.setKeeper(keeper);

        nvda = new MockNavFeed("NVDAc mirror", keeper);
        msft = new MockNavFeed("MSFTc mirror", keeper);
        goog = new MockNavFeed("GOOGLc mirror", keeper);
        _refreshFeeds(T - 60);
        gate.registerFeed(tN, address(nvda), 1 days);
        gate.registerFeed(tM, address(msft), 1 days);
        gate.registerFeed(tG, address(goog), 1 days);
        _attest(0);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _refreshFeeds(uint256 updatedAt) internal {
        nvda.setRound(P_NVDA, updatedAt);
        msft.setRound(P_MSFT, updatedAt);
        goog.setRound(P_GOOG, updatedAt);
    }

    /// @dev Attest the regular session `dayOffset` days after Mon 2026-12-07.
    function _attest(uint256 dayOffset) internal {
        vm.prank(keeper);
        gate.attestSession(
            uint64(20_261_207 + dayOffset), uint64(OPEN + dayOffset * 1 days), uint64(CLOSE + dayOffset * 1 days)
        );
    }

    function _legs() internal view returns (BasketScheduler.Leg[] memory legs) {
        legs = new BasketScheduler.Leg[](3);
        legs[0] = BasketScheduler.Leg(tN, 4000);
        legs[1] = BasketScheduler.Leg(tM, 3000);
        legs[2] = BasketScheduler.Leg(tG, 2000);
    }

    function _create() internal returns (uint256) {
        return _createWith(_legs(), BasketScheduler.Cadence.Daily, 0);
    }

    function _createWith(BasketScheduler.Leg[] memory legs, BasketScheduler.Cadence cadence, uint64 firstRunAt)
        internal
        returns (uint256 id)
    {
        vm.prank(alice);
        id = sched.createSchedule(THEME, legs, AMOUNT, cadence, firstRunAt, DEV, CASH, MAXPER);
    }

    function _createRaw(BasketScheduler.Leg[] memory legs, uint128 amount, uint16 dev, uint16 cash, uint16 maxPer)
        internal
    {
        sched.createSchedule(THEME, legs, amount, BasketScheduler.Cadence.Daily, 0, dev, cash, maxPer);
    }

    function _quotes() internal pure returns (uint256[] memory q) {
        q = new uint256[](3);
        q[0] = uint256(P_NVDA);
        q[1] = uint256(P_MSFT);
        q[2] = uint256(P_GOOG);
    }

    function _expectSkip(uint256 id, uint256 legIndex, BasketScheduler.SkipReason reason, string memory detail)
        internal
    {
        vm.expectEmit(true, false, false, true, address(sched));
        emit BasketScheduler.ExecutionSkipped(id, legIndex, reason, detail);
    }

    function _assertUntouched(uint256 id, uint64 nextRunAt) internal view {
        BasketScheduler.Schedule memory s = sched.getSchedule(id);
        assertEq(s.runs, 0);
        assertEq(s.nextRunAt, nextRunAt);
        assertEq(sched.totalInvestedUsd6(id), 0);
        assertEq(sched.cashReservedUsd6(id), 0);
        assertEq(sched.holdings(id, tN), 0);
    }

    function _skipRun(uint256 id, uint256[] memory q) internal {
        assertFalse(sched.execute(id, q));
        _assertUntouched(id, uint64(T));
    }

    // ------------------------------------------------------------------
    // Admin
    // ------------------------------------------------------------------

    function test_InitialState() public view {
        assertEq(sched.owner(), address(this));
        assertEq(sched.keeper(), keeper);
        assertEq(address(sched.gate()), address(gate));
        assertEq(sched.scheduleCount(), 0);
    }

    function test_RevertWhen_ZeroGate() public {
        vm.expectRevert(SessionGated.ZeroGate.selector);
        new BasketScheduler(MarketSessionGate(address(0)));
    }

    function test_SetKeeper() public {
        vm.prank(alice);
        vm.expectRevert(BasketScheduler.NotOwner.selector);
        sched.setKeeper(alice);
        vm.expectEmit(true, false, false, false, address(sched));
        emit BasketScheduler.KeeperSet(bob);
        sched.setKeeper(bob);
        assertEq(sched.keeper(), bob);
    }

    function test_TransferOwnership() public {
        vm.prank(alice);
        vm.expectRevert(BasketScheduler.NotOwner.selector);
        sched.transferOwnership(alice);
        vm.expectRevert(BasketScheduler.ZeroAddress.selector);
        sched.transferOwnership(address(0));
        sched.transferOwnership(bob);
        assertEq(sched.owner(), address(this));
        assertEq(sched.pendingOwner(), bob);
        vm.prank(alice);
        vm.expectRevert(BasketScheduler.NotPendingOwner.selector);
        sched.acceptOwnership();
        vm.prank(bob);
        sched.acceptOwnership();
        assertEq(sched.owner(), bob);
        assertEq(sched.pendingOwner(), address(0));
    }

    // ------------------------------------------------------------------
    // createSchedule
    // ------------------------------------------------------------------

    function test_CreateSchedule() public {
        vm.expectEmit(true, true, true, true, address(sched));
        emit BasketScheduler.ScheduleCreated(1, alice, THEME, AMOUNT, BasketScheduler.Cadence.Daily, uint64(T));
        uint256 id = _create();
        assertEq(id, 1);
        BasketScheduler.Schedule memory s = sched.getSchedule(id);
        assertEq(s.owner, alice);
        assertEq(s.themeId, THEME);
        assertEq(s.amountUsd6, AMOUNT);
        assertEq(s.nextRunAt, T);
        assertEq(s.maxDeviationBps, DEV);
        assertEq(s.cashBufferBps, CASH);
        assertEq(s.maxPerStockBps, MAXPER);
        assertTrue(s.active);
        BasketScheduler.Leg[] memory legs = sched.getLegs(id);
        assertEq(legs.length, 3);
        assertEq(legs[1].token, tM);
        assertEq(legs[1].weightBps, 3000);

        uint256 id2 = _createWith(_legs(), BasketScheduler.Cadence.Weekly, uint64(T + 1 days));
        assertEq(sched.getSchedule(id2).nextRunAt, T + 1 days);
        uint256[] memory ids = sched.schedulesOf(alice);
        assertEq(ids.length, 2);
        assertEq(sched.schedulesOf(bob).length, 0);
        assertTrue(sched.isDue(1));
        assertFalse(sched.isDue(2));
        assertFalse(sched.isDue(3));
    }

    function test_CreateSchedule_SingleLegNoCash() public {
        BasketScheduler.Leg[] memory legs = new BasketScheduler.Leg[](1);
        legs[0] = BasketScheduler.Leg(tN, 10_000);
        assertEq(sched.createSchedule(THEME, legs, AMOUNT, BasketScheduler.Cadence.Monthly, 0, 1000, 0, 10_000), 1);
    }

    function test_RevertWhen_CreateNoLegs() public {
        vm.expectRevert(BasketScheduler.NoLegs.selector);
        _createRaw(new BasketScheduler.Leg[](0), AMOUNT, DEV, CASH, MAXPER);
    }

    function test_RevertWhen_CreateTooManyLegs() public {
        BasketScheduler.Leg[] memory legs = new BasketScheduler.Leg[](11);
        for (uint256 i; i < 11; ++i) {
            legs[i] = BasketScheduler.Leg(address(uint160(0x1000 + i)), 900);
        }
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.TooManyLegs.selector, 11));
        _createRaw(legs, AMOUNT, DEV, 100, MAXPER);
    }

    function test_CreateTenLegsOk() public {
        BasketScheduler.Leg[] memory legs = new BasketScheduler.Leg[](10);
        for (uint256 i; i < 10; ++i) {
            address tok = address(uint160(0x1000 + i));
            gate.registerFeed(tok, address(nvda), 1 days);
            legs[i] = BasketScheduler.Leg(tok, 1000);
        }
        _createRaw(legs, AMOUNT, DEV, 0, 1000);
        assertEq(sched.getLegs(1).length, 10);
    }

    function test_RevertWhen_CreateZeroToken() public {
        BasketScheduler.Leg[] memory legs = _legs();
        legs[1].token = address(0);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ZeroToken.selector, 1));
        _createRaw(legs, AMOUNT, DEV, CASH, MAXPER);
    }

    function test_RevertWhen_CreateDuplicateToken() public {
        BasketScheduler.Leg[] memory legs = _legs();
        legs[2].token = tN;
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.DuplicateToken.selector, tN));
        _createRaw(legs, AMOUNT, DEV, CASH, MAXPER);
    }

    function test_RevertWhen_CreateTokenNotRegistered() public {
        address rogue = makeAddr("rogue");
        BasketScheduler.Leg[] memory legs = _legs();
        legs[2].token = rogue;
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.TokenNotRegistered.selector, rogue));
        _createRaw(legs, AMOUNT, DEV, CASH, MAXPER);
    }

    function test_RevertWhen_CreateInvalidWeights() public {
        BasketScheduler.Leg[] memory legs = _legs();
        legs[0].weightBps = 0;
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.InvalidWeight.selector, 0, uint16(0)));
        _createRaw(legs, AMOUNT, DEV, 5000, MAXPER);
        legs = _legs();
        legs[0].weightBps = 5001;
        legs[1].weightBps = 1999;
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.InvalidWeight.selector, 0, uint16(5001)));
        _createRaw(legs, AMOUNT, DEV, CASH, MAXPER);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.InvalidMaxPerStock.selector, uint16(10_001)));
        _createRaw(_legs(), AMOUNT, DEV, CASH, 10_001);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.WeightSumMismatch.selector, 9999));
        _createRaw(_legs(), AMOUNT, DEV, 999, MAXPER);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.WeightSumMismatch.selector, 10_001));
        _createRaw(_legs(), AMOUNT, DEV, 1001, MAXPER);
    }

    function test_RevertWhen_CreateAmountOrDeviationInvalid() public {
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.AmountTooSmall.selector, uint128(999_999)));
        _createRaw(_legs(), 999_999, DEV, CASH, MAXPER);
        _createRaw(_legs(), 1e6, DEV, CASH, MAXPER); // $1 minimum ok
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.InvalidMaxDeviation.selector, uint16(0)));
        _createRaw(_legs(), AMOUNT, 0, CASH, MAXPER);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.InvalidMaxDeviation.selector, uint16(1001)));
        _createRaw(_legs(), AMOUNT, 1001, CASH, MAXPER);
    }

    // ------------------------------------------------------------------
    // cancelSchedule
    // ------------------------------------------------------------------

    function test_CancelSchedule() public {
        uint256 id = _create();
        vm.prank(bob);
        vm.expectRevert(BasketScheduler.NotScheduleOwner.selector);
        sched.cancelSchedule(id);
        vm.expectEmit(true, true, false, false, address(sched));
        emit BasketScheduler.ScheduleCancelled(id, alice);
        vm.prank(alice);
        sched.cancelSchedule(id);
        assertFalse(sched.getSchedule(id).active);
        assertFalse(sched.isDue(id));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ScheduleInactive.selector, id));
        sched.cancelSchedule(id);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ScheduleNotFound.selector, 7));
        sched.cancelSchedule(7);
    }

    // ------------------------------------------------------------------
    // execute: hard reverts
    // ------------------------------------------------------------------

    function test_RevertWhen_ExecuteBadInput() public {
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ScheduleNotFound.selector, 1));
        sched.execute(1, _quotes());
        uint256 id = _create();
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.QuoteLengthMismatch.selector, 3, 2));
        sched.execute(id, new uint256[](2));
        uint256[] memory q = _quotes();
        q[2] = 0;
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ZeroQuote.selector, 2));
        sched.execute(id, q);
        q = _quotes();
        q[1] = type(uint256).max;
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.QuoteOutOfRange.selector, 1));
        sched.execute(id, q);
        vm.prank(alice);
        sched.cancelSchedule(id);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ScheduleInactive.selector, id));
        sched.execute(id, _quotes());
    }

    function test_RevertWhen_ExecuteNotDue() public {
        uint256 id = _createWith(_legs(), BasketScheduler.Cadence.Daily, uint64(T + 1));
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.NotDue.selector, uint64(T + 1)));
        sched.execute(id, _quotes());
    }

    function test_RevertWhen_NonKeeperHitsSoftSkip() public {
        uint256 id = _create();
        uint256[] memory q = _quotes();
        q[1] = 1;
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(
                BasketScheduler.PreTradeCheckFailed.selector, 1, BasketScheduler.SkipReason.Deviation
            )
        );
        sched.execute(id, q);

        vm.warp(CLOSE + 1);
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(
                BasketScheduler.PreTradeCheckFailed.selector, NO_LEG, BasketScheduler.SkipReason.MarketClosed
            )
        );
        sched.execute(id, _quotes());

        _expectSkip(id, NO_LEG, BasketScheduler.SkipReason.MarketClosed, "gate: no live US session");
        vm.prank(keeper);
        assertFalse(sched.execute(id, _quotes()));
    }

    // ------------------------------------------------------------------
    // execute: soft skips via MarketSessionGate
    // ------------------------------------------------------------------

    function test_Skip_NoSession_HolidayNotAttested() public {
        uint256 id = _create();
        vm.prank(keeper);
        gate.revokeSession(DAY);
        _expectSkip(id, NO_LEG, BasketScheduler.SkipReason.MarketClosed, "gate: no live US session");
        _skipRun(id, _quotes());
    }

    function test_Skip_Weekend() public {
        uint256 id = _create();
        vm.warp(T + 5 days); // Saturday, nothing attested
        _expectSkip(id, NO_LEG, BasketScheduler.SkipReason.MarketClosed, "gate: no live US session");
        assertFalse(sched.execute(id, _quotes()));
    }

    function test_Skip_OpeningAndClosingMargin() public {
        uint256 id = _createWith(_legs(), BasketScheduler.Cadence.Daily, OPEN);
        vm.warp(OPEN + 2 minutes);
        _expectSkip(id, NO_LEG, BasketScheduler.SkipReason.MarketClosed, "gate: inside the opening margin");
        assertFalse(sched.execute(id, _quotes()));
        vm.warp(CLOSE - 2 minutes);
        _refreshFeeds(CLOSE - 3 minutes);
        _expectSkip(id, NO_LEG, BasketScheduler.SkipReason.MarketClosed, "gate: inside the closing margin");
        assertFalse(sched.execute(id, _quotes()));
    }

    function test_Skip_StaleOracle_SecondLeg() public {
        gate.registerFeed(tM, address(msft), 1 hours); // short heartbeat
        vm.warp(T + 2 hours);
        nvda.setRound(P_NVDA, T + 2 hours);
        goog.setRound(P_GOOG, T + 2 hours); // msft stays at T-60: older than 1 h + 30 min grace
        uint256 id = _create();
        _expectSkip(id, 1, BasketScheduler.SkipReason.StaleOracle, "gate: oracle older than heartbeat + grace");
        assertFalse(sched.execute(id, _quotes()));
    }

    function test_Skip_FrozenSincePreviousSession() public {
        nvda = new MockNavFeed("NVDAc mirror", keeper);
        nvda.setRound(P_NVDA, OPEN - 3 hours); // yesterday's held value, within the 24 h heartbeat
        gate.registerFeed(tN, address(nvda), 1 days);
        uint256 id = _create();
        _expectSkip(id, 0, BasketScheduler.SkipReason.FrozenOracle, "gate: no oracle update since the session opened");
        _skipRun(id, _quotes());
    }

    function test_Fresh_QuietStockUpdated3hAgoInSession() public {
        uint256 id = _create();
        vm.warp(MIDNIGHT + 18 hours);
        _refreshFeeds(MIDNIGHT + 15 hours);
        assertTrue(sched.execute(id, _quotes()));
    }

    function test_Skip_OraclePaused() public {
        uint256 id = _create();
        vm.prank(keeper);
        goog.setPaused(true);
        _expectSkip(id, 2, BasketScheduler.SkipReason.OraclePaused, "gate: oracle paused");
        _skipRun(id, _quotes());
    }

    function test_Skip_CorporateAction() public {
        uint256 id = _create();
        vm.prank(keeper);
        gate.attestCorporateAction(tM, uint64(T + 1 hours));
        _expectSkip(id, 1, BasketScheduler.SkipReason.CorporateAction, "gate: corporate action pending");
        _skipRun(id, _quotes());
    }

    function test_Skip_TokenUnregisteredAfterCreate() public {
        uint256 id = _create();
        gate.unregisterFeed(tG);
        _expectSkip(id, 2, BasketScheduler.SkipReason.InvalidOracle, "gate: token not registered");
        _skipRun(id, _quotes());
    }

    function test_Skip_MarketCheckBeforeOracleChecks() public {
        uint256 id = _create();
        vm.prank(keeper);
        nvda.setPaused(true);
        vm.prank(keeper);
        gate.revokeSession(DAY);
        _expectSkip(id, NO_LEG, BasketScheduler.SkipReason.MarketClosed, "gate: no live US session");
        assertFalse(sched.execute(id, _quotes()));
    }

    function test_Skip_Deviation() public {
        uint256 id = _create();
        uint256[] memory q = _quotes();
        q[1] = uint256(P_MSFT) * 10_201 / 10_000; // +2.01%
        _expectSkip(id, 1, BasketScheduler.SkipReason.Deviation, "quote deviates from NAV");
        _skipRun(id, q);
        q = _quotes();
        q[0] = uint256(P_NVDA) * 9799 / 10_000; // -2.01%
        _expectSkip(id, 0, BasketScheduler.SkipReason.Deviation, "quote deviates from NAV");
        _skipRun(id, q);
    }

    function test_Deviation_BoundaryOk() public {
        uint256 id = _create();
        uint256[] memory q = _quotes();
        q[0] = uint256(P_NVDA) * 10_200 / 10_000;
        q[1] = uint256(P_MSFT) * 9800 / 10_000;
        assertTrue(sched.execute(id, q));
    }

    // ------------------------------------------------------------------
    // execute: happy path
    // ------------------------------------------------------------------

    function test_Execute_HappyPath() public {
        uint256 id = _create();
        uint256[] memory q = _quotes();
        q[0] = 181e8; // within 2% of 180e8

        uint256 u0 = uint256(40e6) * 1e10 / uint256(P_NVDA);
        uint256 u1 = 6_000_000;
        uint256 u2 = 6_666_666;
        assertEq(u0, 22_222_222);

        vm.expectEmit(true, false, false, true, address(sched));
        emit BasketScheduler.LegFilled(id, 1, tN, 181e8, uint256(P_NVDA), u0);
        vm.expectEmit(true, false, false, true, address(sched));
        emit BasketScheduler.LegFilled(id, 1, tM, uint256(P_MSFT), uint256(P_MSFT), u1);
        vm.expectEmit(true, false, false, true, address(sched));
        emit BasketScheduler.LegFilled(id, 1, tG, uint256(P_GOOG), uint256(P_GOOG), u2);
        vm.expectEmit(true, false, false, true, address(sched));
        emit BasketScheduler.BasketExecuted(id, 1, 90e6, 10e6, uint64(T + 1 days));

        vm.prank(bob); // anyone can execute
        assertTrue(sched.execute(id, q));

        assertEq(sched.holdings(id, tN), u0);
        assertEq(sched.holdings(id, tM), u1);
        assertEq(sched.totalInvestedUsd6(id), 90e6);
        assertEq(sched.cashReservedUsd6(id), 10e6);
        (address[] memory tokens, uint256[] memory units) = sched.holdingsOf(id);
        assertEq(tokens[0], tN);
        assertEq(units[2], u2);
        assertEq(sched.getSchedule(id).runs, 1);
        assertFalse(sched.isDue(id));
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.NotDue.selector, uint64(T + 1 days)));
        sched.execute(id, q);
    }

    function test_Execute_SecondRunAdvancesFromSchedule() public {
        uint256 id = _create();
        sched.execute(id, _quotes());
        uint256 t2 = T + 1 days + 10 minutes;
        _attest(1);
        vm.warp(t2);
        _refreshFeeds(t2 - 30);
        vm.expectEmit(true, false, false, true, address(sched));
        emit BasketScheduler.BasketExecuted(id, 2, 90e6, 10e6, uint64(T + 2 days));
        assertTrue(sched.execute(id, _quotes()));
        assertEq(sched.holdings(id, tM), 12_000_000);
        assertEq(sched.totalInvestedUsd6(id), 180e6);
    }

    function test_Execute_MissedRunsResetWithoutCatchUp() public {
        uint256 id = _create();
        sched.execute(id, _quotes());
        uint256 t2 = T + 3 days + 1 hours;
        _attest(3);
        vm.warp(t2);
        _refreshFeeds(t2);
        assertTrue(sched.execute(id, _quotes()));
        assertEq(sched.getSchedule(id).nextRunAt, t2 + 1 days);
    }

    function test_Execute_WeeklyAndMonthlyIntervals() public {
        uint256 w = _createWith(_legs(), BasketScheduler.Cadence.Weekly, 0);
        uint256 m = _createWith(_legs(), BasketScheduler.Cadence.Monthly, 0);
        sched.execute(w, _quotes());
        sched.execute(m, _quotes());
        assertEq(sched.getSchedule(w).nextRunAt, T + 7 days);
        assertEq(sched.getSchedule(m).nextRunAt, T + 30 days);
    }

    function testFuzz_UnitMath(uint128 amount, uint64 price, uint16 w0) public {
        amount = uint128(bound(amount, 1e6, 1e15));
        uint256 p = bound(price, 1, 1e14);
        w0 = uint16(bound(w0, 1, 10_000));
        vm.warp(T + 1);
        nvda.setRound(int256(p), T + 1);
        BasketScheduler.Leg[] memory legs = new BasketScheduler.Leg[](1);
        legs[0] = BasketScheduler.Leg(tN, w0);
        uint256 id = sched.createSchedule(
            THEME, legs, amount, BasketScheduler.Cadence.Daily, 0, DEV, uint16(10_000 - w0), 10_000
        );
        uint256[] memory q = new uint256[](1);
        q[0] = p;
        assertTrue(sched.execute(id, q));
        uint256 legUsd6 = uint256(amount) * w0 / 10_000;
        uint256 units = sched.holdings(id, tN);
        assertEq(units, legUsd6 * 1e10 / p);
        assertLe(units * p, legUsd6 * 1e10);
        assertGt((units + 1) * p, legUsd6 * 1e10);
        assertEq(sched.totalInvestedUsd6(id) + sched.cashReservedUsd6(id), amount);
    }

    // ------------------------------------------------------------------
    // reportSkip
    // ------------------------------------------------------------------

    function test_ReportSkip_AndThrottle() public {
        uint256 id = _create();
        _expectSkip(id, NO_LEG, BasketScheduler.SkipReason.OffchainCheck, "open-gap hold");
        vm.prank(keeper);
        sched.reportSkip(id, "open-gap hold");
        assertEq(sched.getSchedule(id).lastSkipReportAt, T);
        vm.warp(T + 30 minutes - 1);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.SkipReportThrottled.selector, uint64(T + 30 minutes)));
        sched.reportSkip(id, "again");
        vm.warp(T + 30 minutes);
        sched.reportSkip(id, "owner allowed");
        assertEq(sched.getSchedule(id).lastSkipReportAt, T + 30 minutes);
    }

    function test_RevertWhen_ReportSkipInvalid() public {
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ScheduleNotFound.selector, 1));
        sched.reportSkip(1, "x");
        uint256 id = _create();
        vm.prank(alice);
        vm.expectRevert(BasketScheduler.NotKeeper.selector);
        sched.reportSkip(id, "x");
        uint256 later = _createWith(_legs(), BasketScheduler.Cadence.Daily, uint64(T + 1 hours));
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.NotDue.selector, uint64(T + 1 hours)));
        sched.reportSkip(later, "x");
        vm.prank(alice);
        sched.cancelSchedule(id);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ScheduleInactive.selector, id));
        sched.reportSkip(id, "x");
    }

    function test_RevertWhen_ViewsUnknown() public {
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ScheduleNotFound.selector, 9));
        sched.getSchedule(9);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ScheduleNotFound.selector, 9));
        sched.getLegs(9);
        vm.expectRevert(abi.encodeWithSelector(BasketScheduler.ScheduleNotFound.selector, 9));
        sched.holdingsOf(9);
    }
}
