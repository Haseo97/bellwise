// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {MockNavFeed} from "../src/MockNavFeed.sol";

contract MockNavFeedTest is Test {
    MockNavFeed internal feed;
    address internal updater = makeAddr("updater");
    address internal stranger = makeAddr("stranger");
    uint256 internal constant T0 = 1_796_650_200; // Mon 2026-12-07 13:30 UTC

    function setUp() public {
        vm.warp(T0);
        feed = new MockNavFeed("Mirror of Coinbase NVDAc NAV feed (Base mainnet 0x0468...)", updater);
    }

    function test_Metadata() public view {
        assertEq(feed.decimals(), 8);
        assertEq(feed.version(), 1);
        assertEq(feed.description(), "Mirror of Coinbase NVDAc NAV feed (Base mainnet 0x0468...)");
        assertEq(feed.owner(), address(this));
        assertEq(feed.updater(), updater);
        assertFalse(feed.paused());
    }

    function test_LatestRoundData_EmptyReturnsZeros() public view {
        (uint80 id, int256 a, uint256 s, uint256 u, uint80 air) = feed.latestRoundData();
        assertEq(id, 0);
        assertEq(a, 0);
        assertEq(s, 0);
        assertEq(u, 0);
        assertEq(air, 0);
    }

    function test_SetRound_ByUpdater_StoresHistory() public {
        vm.expectEmit(true, false, false, true, address(feed));
        emit MockNavFeed.RoundUpdated(1, 180e8, T0 - 100);
        vm.prank(updater);
        assertEq(feed.setRound(180e8, T0 - 100), 1);

        vm.prank(updater);
        feed.setRound(181e8, T0 - 100); // equal timestamp allowed
        feed.setRound(182e8, T0); // owner allowed

        (uint80 id, int256 a, uint256 s, uint256 u, uint80 air) = feed.latestRoundData();
        assertEq(id, 3);
        assertEq(a, 182e8);
        assertEq(s, T0);
        assertEq(u, T0);
        assertEq(air, 3);

        (id, a,, u,) = feed.getRoundData(1);
        assertEq(id, 1);
        assertEq(a, 180e8);
        assertEq(u, T0 - 100);
        (, a,,,) = feed.getRoundData(2);
        assertEq(a, 181e8);
        assertEq(feed.latestRound(), 3);
    }

    function test_RevertWhen_SetRoundUnauthorized() public {
        vm.prank(stranger);
        vm.expectRevert(MockNavFeed.NotAuthorized.selector);
        feed.setRound(1e8, T0);
    }

    function test_RevertWhen_SetRoundNonPositive() public {
        vm.startPrank(updater);
        vm.expectRevert(abi.encodeWithSelector(MockNavFeed.NonPositiveAnswer.selector, int256(0)));
        feed.setRound(0, T0);
        vm.expectRevert(abi.encodeWithSelector(MockNavFeed.NonPositiveAnswer.selector, int256(-1)));
        feed.setRound(-1, T0);
        vm.stopPrank();
    }

    function test_RevertWhen_SetRoundFuture() public {
        vm.prank(updater);
        vm.expectRevert(abi.encodeWithSelector(MockNavFeed.FutureTimestamp.selector, T0 + 1, T0));
        feed.setRound(1e8, T0 + 1);
    }

    function test_RevertWhen_SetRoundOutOfOrder() public {
        vm.startPrank(updater);
        feed.setRound(1e8, T0 - 10);
        vm.expectRevert(abi.encodeWithSelector(MockNavFeed.OutOfOrderTimestamp.selector, T0 - 11, T0 - 10));
        feed.setRound(1e8, T0 - 11);
        vm.stopPrank();
    }

    function test_RevertWhen_UnknownRound() public {
        vm.expectRevert(abi.encodeWithSelector(MockNavFeed.UnknownRound.selector, uint80(0)));
        feed.getRoundData(0);
        feed.setRound(1e8, T0);
        vm.expectRevert(abi.encodeWithSelector(MockNavFeed.UnknownRound.selector, uint80(2)));
        feed.getRoundData(2);
    }

    function test_SetPaused() public {
        vm.expectEmit(false, false, false, true, address(feed));
        emit MockNavFeed.PausedSet(true);
        vm.prank(updater);
        feed.setPaused(true);
        assertTrue(feed.paused());
        feed.setPaused(false); // owner
        assertFalse(feed.paused());
    }

    function test_RevertWhen_SetPausedUnauthorized() public {
        vm.prank(stranger);
        vm.expectRevert(MockNavFeed.NotAuthorized.selector);
        feed.setPaused(true);
    }

    function test_SetUpdater_OnlyOwner() public {
        vm.prank(updater);
        vm.expectRevert(MockNavFeed.NotOwner.selector);
        feed.setUpdater(stranger);

        feed.setUpdater(stranger);
        assertEq(feed.updater(), stranger);
        vm.prank(updater);
        vm.expectRevert(MockNavFeed.NotAuthorized.selector);
        feed.setRound(1e8, T0);
        vm.prank(stranger);
        feed.setRound(1e8, T0);
    }

    function test_TransferOwnership() public {
        vm.prank(stranger);
        vm.expectRevert(MockNavFeed.NotOwner.selector);
        feed.transferOwnership(stranger);

        vm.expectRevert(MockNavFeed.ZeroAddress.selector);
        feed.transferOwnership(address(0));

        feed.transferOwnership(stranger);
        assertEq(feed.owner(), address(this)); // two-step
        assertEq(feed.pendingOwner(), stranger);
        vm.expectRevert(MockNavFeed.NotPendingOwner.selector);
        feed.acceptOwnership();
        vm.prank(stranger);
        feed.acceptOwnership();
        assertEq(feed.owner(), stranger);
        assertEq(feed.pendingOwner(), address(0));
        vm.expectRevert(MockNavFeed.NotOwner.selector);
        feed.setUpdater(address(this));
    }
}
