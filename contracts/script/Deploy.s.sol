// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {BasketScheduler} from "../src/BasketScheduler.sol";
import {MarketSessionGate} from "../src/MarketSessionGate.sol";
import {MockNavFeed} from "../src/MockNavFeed.sol";

/// @notice Deploys on Base Sepolia: MarketSessionGate, one MockNavFeed per Coinbase tokenized stock (mirroring its
///         Base-mainnet Chainlink NAV feed, registered in the gate under the MAINNET token address with a 24 h
///         heartbeat), and the BasketScheduler paper ledger as the gate's first integrator.
/// @dev The signer comes from the forge CLI (`--account <keystore>` / `--private-key`); nothing secret is read
///      or written here. Optional env: KEEPER_ADDRESS (defaults to the deployer).
contract Deploy is Script {
    struct Token {
        string symbol;
        address mainnetToken;
        address mainnetNavFeed;
    }

    function tokens() public pure returns (Token[10] memory t) {
        // Source: https://api.coinbase.com/v1/tokenized-stocks/nav-feeds (Base mainnet).
        t[0] = Token("NVDAc", 0xb20000000000000000000078ee7ce2fE4908108C, 0x04689a41629776563E6822F76f2e57D148d28513);
        t[1] = Token("MSFTc", 0xB200000000000000000000Ab99cFa739E253872B, 0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c);
        t[2] = Token("GOOGLc", 0xb2000000000000000000002D0BA3164cc74f58B7, 0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2);
        t[3] = Token("METAc", 0xb2000000000000000000008bC8786B856E61707C, 0x6526aE6797A76123638b863AeE4dD27Ba4E4b27D);
        t[4] = Token("SNDKc", 0xb200000000000000000000397293Cb8cda9a10c5, 0x388b0dC46C0Fb05A74BeE0994fa5b02c6Fcca2eA);
        t[5] = Token("TSLAc", 0xb2000000000000000000001e800a7f5189430cD0, 0xFaf869185383a24F8cb00e27BdA6b63B9905DCb4);
        t[6] = Token("SPCXc", 0xb2000000000000000000007b9fcbd005511aCBd5, 0x6A634B235903C4ad6376892180d6fF8612e3Fa68);
        t[7] = Token("MSTRc", 0xb2000000000000000000004884b426556b92883d, 0xB3cE282CD188b35DA0E38D8Bc7d58e33173D202a);
        t[8] = Token("AAPLc", 0xb200000000000000000000C2e324d24d7eEcd1fb, 0x787f13dEa48Db0897CbCDD985de77809D837F988);
        t[9] = Token("AMZNc", 0xb200000000000000000000d9192b6B456483C2E8, 0x06A8E4b3aBB3B7543d8396FB2B763d22820cB295);
    }

    function run() external returns (MarketSessionGate gate, BasketScheduler scheduler, MockNavFeed[10] memory feeds) {
        address keeper = vm.envOr("KEEPER_ADDRESS", msg.sender);
        Token[10] memory t = tokens();

        vm.startBroadcast();
        gate = new MarketSessionGate();
        gate.setAttester(keeper, true);
        scheduler = new BasketScheduler(gate);
        scheduler.setKeeper(keeper);
        for (uint256 i; i < t.length; ++i) {
            string memory desc = string.concat(
                "Mirror of Coinbase ", t[i].symbol, " NAV feed (Base mainnet ", vm.toString(t[i].mainnetNavFeed), ")"
            );
            feeds[i] = new MockNavFeed(desc, keeper);
            gate.registerFeed(t[i].mainnetToken, address(feeds[i]), 1 days);
        }
        vm.stopBroadcast();

        console2.log("{");
        console2.log(string.concat('  "chainId": ', vm.toString(block.chainid), ","));
        console2.log(string.concat('  "marketSessionGate": "', vm.toString(address(gate)), '",'));
        console2.log(string.concat('  "basketScheduler": "', vm.toString(address(scheduler)), '",'));
        console2.log(string.concat('  "keeper": "', vm.toString(keeper), '",'));
        console2.log('  "feeds": {');
        for (uint256 i; i < t.length; ++i) {
            console2.log(
                string.concat(
                    '    "',
                    t[i].symbol,
                    '": { "sepoliaFeed": "',
                    vm.toString(address(feeds[i])),
                    '", "mainnetToken": "',
                    vm.toString(t[i].mainnetToken),
                    '", "mainnetNavFeed": "',
                    vm.toString(t[i].mainnetNavFeed),
                    i + 1 == t.length ? '" }' : '" },'
                )
            );
        }
        console2.log("  }");
        console2.log("}");
    }
}
