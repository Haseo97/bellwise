// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {INavFeed} from "./interfaces/INavFeed.sol";

/// @title MockNavFeed
/// @notice Testnet mirror of a Coinbase tokenized-stock Chainlink NAV feed (Base mainnet).
/// @dev An off-chain keeper (the `updater`) reads the mainnet feed and copies each round here, preserving
///      the mainnet `answer` (8 decimals, token reference price = underlying x multiplier) and `updatedAt`.
///      Before the first round is published, `latestRoundData()` returns all zeros (consumers must treat
///      `updatedAt == 0` as invalid), mirroring Chainlink's behaviour for an uninitialised aggregator.
contract MockNavFeed is INavFeed {
    struct Round {
        int256 answer;
        uint64 updatedAt;
    }

    uint8 private constant DECIMALS = 8;
    uint256 private constant VERSION = 1;

    address public owner;
    address public pendingOwner;
    address public updater;
    bool public paused;
    uint80 public latestRound;
    string private _description;

    mapping(uint80 => Round) private _rounds;

    event RoundUpdated(uint80 indexed roundId, int256 answer, uint256 updatedAt);
    event PausedSet(bool paused);
    event UpdaterSet(address indexed updater);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);

    error NotOwner();
    error NotPendingOwner();
    error NotAuthorized();
    error ZeroAddress();
    error NonPositiveAnswer(int256 answer);
    error FutureTimestamp(uint256 updatedAt, uint256 nowTs);
    error OutOfOrderTimestamp(uint256 updatedAt, uint256 previousUpdatedAt);
    error UnknownRound(uint80 roundId);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyUpdaterOrOwner() {
        if (msg.sender != updater && msg.sender != owner) revert NotAuthorized();
        _;
    }

    constructor(string memory description_, address updater_) {
        owner = msg.sender;
        updater = updater_;
        _description = description_;
        emit OwnershipTransferred(address(0), msg.sender);
        emit UpdaterSet(updater_);
    }

    // ---------------------------------------------------------------------
    // AggregatorV3Interface
    // ---------------------------------------------------------------------

    function decimals() external pure returns (uint8) {
        return DECIMALS;
    }

    function description() external view returns (string memory) {
        return _description;
    }

    function version() external pure returns (uint256) {
        return VERSION;
    }

    function getRoundData(uint80 roundId)
        external
        view
        returns (uint80 roundId_, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)
    {
        if (roundId == 0 || roundId > latestRound) revert UnknownRound(roundId);
        Round memory r = _rounds[roundId];
        return (roundId, r.answer, r.updatedAt, r.updatedAt, roundId);
    }

    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)
    {
        uint80 id = latestRound;
        Round memory r = _rounds[id];
        return (id, r.answer, r.updatedAt, r.updatedAt, id);
    }

    // ---------------------------------------------------------------------
    // Keeper / admin
    // ---------------------------------------------------------------------

    /// @notice Publish a new round mirrored from mainnet.
    /// @param answer Price with 8 decimals; must be > 0.
    /// @param updatedAt Mainnet `updatedAt`; must be <= block.timestamp and >= the previous round's updatedAt.
    function setRound(int256 answer, uint256 updatedAt) external onlyUpdaterOrOwner returns (uint80 roundId) {
        if (answer <= 0) revert NonPositiveAnswer(answer);
        if (updatedAt > block.timestamp) revert FutureTimestamp(updatedAt, block.timestamp);
        uint80 prev = latestRound;
        uint256 prevUpdatedAt = _rounds[prev].updatedAt;
        if (updatedAt < prevUpdatedAt) revert OutOfOrderTimestamp(updatedAt, prevUpdatedAt);

        roundId = prev + 1;
        _rounds[roundId] = Round({answer: answer, updatedAt: uint64(updatedAt)});
        latestRound = roundId;
        emit RoundUpdated(roundId, answer, updatedAt);
    }

    function setPaused(bool paused_) external onlyUpdaterOrOwner {
        paused = paused_;
        emit PausedSet(paused_);
    }

    function setUpdater(address updater_) external onlyOwner {
        updater = updater_;
        emit UpdaterSet(updater_);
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
}
