// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {MarketSessionGate} from "../src/MarketSessionGate.sol";
import {SessionGated} from "../src/SessionGated.sol";
import {MockNavFeed} from "../src/MockNavFeed.sol";

/// @dev Settable 8-decimal AggregatorV3 + paused() feed.
contract TestFeed {
    int256 public answer = 100e8;
    uint256 public updatedAt;
    bool public paused;
    bool public reverting;
    uint8 public decimals = 8;

    function set(int256 a, uint256 u) external {
        answer = a;
        updatedAt = u;
    }

    function setPaused(bool p) external {
        paused = p;
    }

    function setReverting(bool r) external {
        reverting = r;
    }

    function setDecimals(uint8 d) external {
        decimals = d;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!reverting, "boom");
        return (1, answer, updatedAt, updatedAt, 1);
    }
}

/// @dev Stand-in for a B20 token exposing its scheduled multiplier change time.
contract MockB20 {
    uint256 public effectiveAt;

    function setEffectiveAt(uint256 t) external {
        effectiveAt = t;
    }
}

/// @dev The integration snippet from the README / gate page.
contract MyVault is SessionGated {
    uint256 public rebalances;

    constructor(MarketSessionGate g) SessionGated(g) {}

    function rebalance(address token) external onlyDuringSession(token) {
        rebalances++;
    }
}

contract MarketSessionGateTest is Test {
    MarketSessionGate internal gate;
    TestFeed internal feed;
    address internal attester = makeAddr("attester");
    address internal alice = makeAddr("alice");
    address internal constant NVDA = 0xb20000000000000000000078ee7ce2fE4908108C; // mainnet NVDAc (no code here)

    // Mon 2026-12-07 (EST): regular session 09:30-16:00 ET = 14:30-21:00 UTC.
    uint32 internal constant DAY = 20_794;
    uint64 internal constant MIDNIGHT = uint64(DAY) * 1 days;
    uint64 internal constant OPEN = MIDNIGHT + 14 hours + 30 minutes;
    uint64 internal constant CLOSE = MIDNIGHT + 21 hours;
    uint64 internal constant DATE = 20_261_207;

    function setUp() public {
        vm.warp(OPEN + 2 hours);
        gate = new MarketSessionGate();
        gate.setAttester(attester, true);
        feed = new TestFeed();
        feed.set(100e8, OPEN + 1 hours);
        gate.registerFeed(NVDA, address(feed), 1 days);
        vm.prank(attester);
        gate.attestSession(DATE, OPEN, CLOSE);
    }

    function _reason(address token) internal view returns (MarketSessionGate.Reason) {
        (bool live, uint8 r) = gate.isSessionLive(token);
        assertEq(live, r == 0);
        return MarketSessionGate.Reason(r);
    }

    function _expectReason(MarketSessionGate.Reason want) internal view {
        assertEq(uint8(_reason(NVDA)), uint8(want));
    }

    // ------------------------------------------------------------------ attestations

    function test_Live() public {
        _expectReason(MarketSessionGate.Reason.Live);
        gate.requireSessionLive(NVDA);
        MarketSessionGate.Session memory s = gate.sessionAt(block.timestamp);
        assertEq(s.sessionDate, DATE);
        assertEq(s.openTs, OPEN);
        assertEq(s.closeTs, CLOSE);
        (uint256 a, uint256 u) = gate.latestAnswer(NVDA);
        assertEq(a, 100e8);
        assertEq(u, OPEN + 1 hours);
    }

    function test_AttestEmitsAndOverwrites() public {
        vm.expectEmit(true, true, false, true, address(gate));
        emit MarketSessionGate.SessionAttested(DATE, OPEN, CLOSE - 3 hours, attester);
        vm.prank(attester);
        gate.attestSession(DATE, OPEN, CLOSE - 3 hours); // correction: early close
        assertEq(gate.sessionAt(OPEN).closeTs, CLOSE - 3 hours);
    }

    function test_RevertWhen_NonAttesterAttests() public {
        vm.prank(alice);
        vm.expectRevert(MarketSessionGate.NotAttester.selector);
        gate.attestSession(DATE, OPEN, CLOSE);
        vm.expectRevert(MarketSessionGate.NotAttester.selector);
        gate.attestSession(DATE, OPEN, CLOSE); // owner is not an attester either
        vm.prank(alice);
        vm.expectRevert(MarketSessionGate.NotAttester.selector);
        gate.revokeSession(DAY);
        vm.prank(alice);
        vm.expectRevert(MarketSessionGate.NotAttester.selector);
        gate.attestCorporateAction(NVDA, 1);
    }

    function test_RevertWhen_InvalidSession() public {
        vm.startPrank(attester);
        _expectInvalid(DATE, 0, CLOSE);
        _expectInvalid(DATE, OPEN, OPEN); // close == open
        _expectInvalid(DATE, OPEN, OPEN - 1); // close < open
        _expectInvalid(DATE, OPEN, OPEN + 8 hours + 1); // too long
        _expectInvalid(DATE, MIDNIGHT + 23 hours, MIDNIGHT + 1 days + 1 hours); // crosses UTC midnight
        _expectInvalid(1_234, OPEN, CLOSE); // not a YYYYMMDD date
        _expectInvalid(100_000_000, OPEN, CLOSE);
        gate.attestSession(DATE, MIDNIGHT + 16 hours, MIDNIGHT + 1 days); // ends exactly at midnight: ok
        vm.stopPrank();
    }

    function _expectInvalid(uint64 d, uint64 o, uint64 c) internal {
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.InvalidSession.selector, d, o, c));
        gate.attestSession(d, o, c);
    }

    function test_AttestSessionsBatch() public {
        uint64[] memory d = new uint64[](2);
        uint64[] memory o = new uint64[](2);
        uint64[] memory c = new uint64[](2);
        (d[0], o[0], c[0]) = (20_261_208, OPEN + 1 days, CLOSE + 1 days);
        (d[1], o[1], c[1]) = (20_261_209, OPEN + 2 days, CLOSE + 2 days);
        vm.prank(attester);
        gate.attestSessions(d, o, c);
        assertEq(gate.sessionAt(OPEN + 2 days).sessionDate, 20_261_209);

        uint64[] memory short_ = new uint64[](1);
        vm.prank(attester);
        vm.expectRevert(MarketSessionGate.LengthMismatch.selector);
        gate.attestSessions(d, short_, c);
        vm.prank(attester);
        vm.expectRevert(MarketSessionGate.LengthMismatch.selector);
        gate.attestSessions(d, o, short_);
    }

    function test_RevokeSession() public {
        vm.expectEmit(true, true, false, false, address(gate));
        emit MarketSessionGate.SessionRevoked(DAY, attester);
        vm.prank(attester);
        gate.revokeSession(DAY);
        _expectReason(MarketSessionGate.Reason.NoSession);
    }

    // ------------------------------------------------------------------ session windows

    function test_NoSession_HolidayNotAttested() public {
        vm.warp(OPEN + 1 days + 2 hours); // next day, never attested (e.g. a holiday)
        feed.set(100e8, block.timestamp - 60);
        _expectReason(MarketSessionGate.Reason.NoSession);
        vm.expectRevert(MarketSessionGate.NoSession.selector);
        gate.requireSessionLive(NVDA);
    }

    function test_NoSession_BeforeOpenAndAtClose() public {
        vm.warp(OPEN - 1);
        _expectReason(MarketSessionGate.Reason.NoSession);
        vm.warp(CLOSE);
        _expectReason(MarketSessionGate.Reason.NoSession);
    }

    function test_OpeningMargin() public {
        feed.set(100e8, OPEN);
        vm.warp(OPEN);
        _expectReason(MarketSessionGate.Reason.BeforeOpenMargin);
        vm.warp(OPEN + 5 minutes - 1);
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.BeforeOpenMargin.selector, OPEN + 5 minutes));
        gate.requireSessionLive(NVDA);
        vm.warp(OPEN + 5 minutes);
        _expectReason(MarketSessionGate.Reason.Live);
    }

    function test_ClosingMargin() public {
        vm.warp(CLOSE - 5 minutes - 1);
        _expectReason(MarketSessionGate.Reason.Live);
        vm.warp(CLOSE - 5 minutes);
        _expectReason(MarketSessionGate.Reason.AfterCloseMargin);
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.AfterCloseMargin.selector, CLOSE - 5 minutes));
        gate.requireSessionLive(NVDA);
    }

    function test_EarlyClose() public {
        uint64 early = MIDNIGHT + 18 hours; // 13:00 ET
        vm.prank(attester);
        gate.attestSession(DATE, OPEN, early);
        vm.warp(early - 5 minutes - 1);
        _expectReason(MarketSessionGate.Reason.Live);
        vm.warp(early - 4 minutes);
        _expectReason(MarketSessionGate.Reason.AfterCloseMargin);
        vm.warp(early);
        _expectReason(MarketSessionGate.Reason.NoSession);
    }

    function test_DstSummerVsWinter() public {
        // Tue 2026-07-07 (EDT): open 13:30 UTC. Same 14:00 UTC wall time is live in July, closed in December.
        uint64 julMidnight = uint64(20_641) * 1 days;
        vm.prank(attester);
        gate.attestSession(20_260_707, julMidnight + 13 hours + 30 minutes, julMidnight + 20 hours);
        vm.warp(julMidnight + 14 hours);
        feed.set(100e8, julMidnight + 13 hours + 45 minutes);
        _expectReason(MarketSessionGate.Reason.Live);

        vm.warp(MIDNIGHT + 14 hours); // 09:00 EST: before the 14:30 UTC open
        _expectReason(MarketSessionGate.Reason.NoSession);
    }

    // ------------------------------------------------------------------ feed checks

    function test_FeedNotRegistered() public {
        address other = makeAddr("other");
        assertEq(uint8(_reason(other)), uint8(MarketSessionGate.Reason.FeedNotRegistered));
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.FeedNotRegistered.selector, other));
        gate.requireSessionLive(other);
        (uint256 a,) = gate.latestAnswer(other);
        assertEq(a, 0);
    }

    function test_Paused() public {
        feed.setPaused(true);
        _expectReason(MarketSessionGate.Reason.Paused);
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.FeedPaused.selector, NVDA));
        gate.requireSessionLive(NVDA);
    }

    function test_FeedStale_HeartbeatPlusGrace() public {
        gate.registerFeed(NVDA, address(feed), 1 hours); // short heartbeat to test inside one session
        feed.set(100e8, OPEN + 10 minutes);
        vm.warp(OPEN + 10 minutes + 1 hours + 30 minutes); // exactly heartbeat + grace
        _expectReason(MarketSessionGate.Reason.Live);
        vm.warp(block.timestamp + 1);
        _expectReason(MarketSessionGate.Reason.FeedStale);
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.FeedStale.selector, NVDA, uint256(OPEN + 10 minutes)));
        gate.requireSessionLive(NVDA);
    }

    function test_FeedStale_Updated25hAgo() public {
        vm.warp(OPEN + 1 days + 2 hours);
        vm.prank(attester);
        gate.attestSession(20_261_208, OPEN + 1 days, CLOSE + 1 days);
        feed.set(100e8, block.timestamp - 25 hours);
        _expectReason(MarketSessionGate.Reason.FeedStale);
    }

    function test_FeedStale_InvalidRounds() public {
        feed.set(0, OPEN + 1 hours);
        _expectReason(MarketSessionGate.Reason.FeedStale);
        feed.set(-1, OPEN + 1 hours);
        _expectReason(MarketSessionGate.Reason.FeedStale);
        feed.set(100e8, 0);
        _expectReason(MarketSessionGate.Reason.FeedStale);
        feed.set(100e8, block.timestamp + 1);
        _expectReason(MarketSessionGate.Reason.FeedStale);
        feed.set(type(int256).max, OPEN + 1 hours);
        _expectReason(MarketSessionGate.Reason.FeedStale);
        feed.set(100e8, OPEN + 1 hours);
        feed.setReverting(true);
        _expectReason(MarketSessionGate.Reason.FeedStale);
    }

    function test_FeedNotThisSession_QuietStockFrozenSinceYesterday() public {
        feed.set(100e8, OPEN - 2 hours); // yesterday's value, within heartbeat
        _expectReason(MarketSessionGate.Reason.FeedNotThisSession);
        vm.expectRevert(
            abi.encodeWithSelector(MarketSessionGate.FeedNotThisSession.selector, NVDA, uint256(OPEN - 2 hours), OPEN)
        );
        gate.requireSessionLive(NVDA);
        feed.set(100e8, OPEN); // first round exactly at the open counts
        _expectReason(MarketSessionGate.Reason.Live);
    }

    function test_QuietStockUpdated3hAgoInSessionIsLive() public {
        vm.warp(OPEN + 4 hours);
        feed.set(100e8, OPEN + 1 hours);
        _expectReason(MarketSessionGate.Reason.Live);
    }

    function test_WorksWithMockNavFeedMirror() public {
        MockNavFeed m = new MockNavFeed("NVDAc mirror", address(this));
        m.setRound(130e8, OPEN + 30 minutes);
        gate.registerFeed(NVDA, address(m), 1 days);
        _expectReason(MarketSessionGate.Reason.Live);
        m.setPaused(true);
        _expectReason(MarketSessionGate.Reason.Paused);
    }

    // ------------------------------------------------------------------ corporate actions

    function test_CorporateAction_KeeperAttested() public {
        vm.expectEmit(true, true, false, true, address(gate));
        emit MarketSessionGate.CorporateActionAttested(NVDA, uint64(block.timestamp + 1 hours), attester);
        vm.prank(attester);
        gate.attestCorporateAction(NVDA, uint64(block.timestamp + 1 hours));
        _expectReason(MarketSessionGate.Reason.CorporateActionPending);
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.CorporateActionPending.selector, NVDA));
        gate.requireSessionLive(NVDA);
        vm.warp(block.timestamp + 1 hours);
        _expectReason(MarketSessionGate.Reason.Live);
    }

    function test_CorporateAction_OnchainMultiplierSchedule() public {
        MockB20 tok = new MockB20();
        gate.registerFeed(address(tok), address(feed), 1 days);
        tok.setEffectiveAt(block.timestamp + 23 hours); // within the 24 h lookahead
        assertEq(uint8(_reason(address(tok))), uint8(MarketSessionGate.Reason.CorporateActionPending));
        tok.setEffectiveAt(block.timestamp + 1 days + 1); // beyond the lookahead
        assertEq(uint8(_reason(address(tok))), uint8(MarketSessionGate.Reason.Live));
        tok.setEffectiveAt(block.timestamp - 1); // already applied
        assertEq(uint8(_reason(address(tok))), uint8(MarketSessionGate.Reason.Live));
    }

    // ------------------------------------------------------------------ admin

    function test_RegisterFeed_Validation() public {
        vm.prank(alice);
        vm.expectRevert(MarketSessionGate.NotOwner.selector);
        gate.registerFeed(NVDA, address(feed), 1 days);

        vm.expectRevert(MarketSessionGate.ZeroAddress.selector);
        gate.registerFeed(address(0), address(feed), 1 days);
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.InvalidFeed.selector, address(0xBEEF)));
        gate.registerFeed(NVDA, address(0xBEEF), 1 days); // no code
        TestFeed d18 = new TestFeed();
        d18.setDecimals(18);
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.InvalidFeed.selector, address(d18)));
        gate.registerFeed(NVDA, address(d18), 1 days);
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.InvalidHeartbeat.selector, uint32(0)));
        gate.registerFeed(NVDA, address(feed), 0);
        vm.expectRevert(abi.encodeWithSelector(MarketSessionGate.InvalidHeartbeat.selector, uint32(7 days + 1)));
        gate.registerFeed(NVDA, address(feed), 7 days + 1);

        vm.expectEmit(true, true, false, true, address(gate));
        emit MarketSessionGate.FeedRegistered(NVDA, address(feed), 2 days);
        gate.registerFeed(NVDA, address(feed), 2 days);
        assertEq(gate.feedOf(NVDA).heartbeat, 2 days);

        gate.unregisterFeed(NVDA);
        assertEq(gate.feedOf(NVDA).feed, address(0));
        _expectReason(MarketSessionGate.Reason.FeedNotRegistered);
        vm.prank(alice);
        vm.expectRevert(MarketSessionGate.NotOwner.selector);
        gate.unregisterFeed(NVDA);
    }

    function test_SetParams() public {
        vm.prank(alice);
        vm.expectRevert(MarketSessionGate.NotOwner.selector);
        gate.setParams(0, 0, 0, 0);
        vm.expectRevert(MarketSessionGate.InvalidParams.selector);
        gate.setParams(1 hours + 1, 0, 0, 0);
        vm.expectRevert(MarketSessionGate.InvalidParams.selector);
        gate.setParams(0, 1 hours + 1, 0, 0);
        vm.expectRevert(MarketSessionGate.InvalidParams.selector);
        gate.setParams(0, 0, 6 hours + 1, 0);
        vm.expectRevert(MarketSessionGate.InvalidParams.selector);
        gate.setParams(0, 0, 0, 7 days + 1);
        gate.setParams(0, 0, 0, 0);
        assertEq(gate.openMargin(), 0);
        vm.warp(OPEN); // margin 0: live from the first second
        feed.set(100e8, OPEN);
        _expectReason(MarketSessionGate.Reason.Live);
    }

    function test_Attesters() public {
        vm.prank(alice);
        vm.expectRevert(MarketSessionGate.NotOwner.selector);
        gate.setAttester(alice, true);
        vm.expectRevert(MarketSessionGate.ZeroAddress.selector);
        gate.setAttester(address(0), true);
        gate.setAttester(attester, false);
        vm.prank(attester);
        vm.expectRevert(MarketSessionGate.NotAttester.selector);
        gate.attestSession(DATE, OPEN, CLOSE);
    }

    function test_TwoStepOwnership() public {
        vm.expectRevert(MarketSessionGate.ZeroAddress.selector);
        gate.transferOwnership(address(0));
        gate.transferOwnership(alice);
        assertEq(gate.owner(), address(this));
        vm.expectRevert(MarketSessionGate.NotPendingOwner.selector);
        gate.acceptOwnership();
        vm.prank(alice);
        gate.acceptOwnership();
        assertEq(gate.owner(), alice);
        assertEq(gate.pendingOwner(), address(0));
        vm.expectRevert(MarketSessionGate.NotOwner.selector);
        gate.transferOwnership(alice);
    }

    // ------------------------------------------------------------------ SessionGated

    function test_SessionGatedModifier() public {
        MyVault v = new MyVault(gate);
        v.rebalance(NVDA);
        assertEq(v.rebalances(), 1);
        vm.warp(CLOSE + 1);
        vm.expectRevert(MarketSessionGate.NoSession.selector);
        v.rebalance(NVDA);
        assertEq(address(v.gate()), address(gate));
    }

    function test_RevertWhen_ZeroGate() public {
        vm.expectRevert(SessionGated.ZeroGate.selector);
        new MyVault(MarketSessionGate(address(0)));
    }
}
