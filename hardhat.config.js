require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

const DEPLOYER_PRIVATE_KEY = process.env.DEPLOYER_PRIVATE_KEY || "";
const COINTMU_RPC_URL = process.env.COINTMU_RPC_URL || "http://127.0.0.1:8585";
const COINTMU_CHAIN_ID = Number(process.env.COINTMU_CHAIN_ID || 1912);
const CUSTOM_RPC_URL = process.env.CUSTOM_RPC_URL || "http://127.0.0.1:8545";
const CUSTOM_CHAIN_ID = Number(process.env.CUSTOM_CHAIN_ID || 31337);

/**
 * Helper to normalize private key format so both `0x...` and raw 64-hex keys work seamlessly.
 * Returns an empty array if no key is provided so `npx hardhat compile` and `npx hardhat test`
 * never crash when `.env` is not yet configured.
 */
function resolveAccounts() {
  const trimmed = DEPLOYER_PRIVATE_KEY.trim();
  if (!trimmed) return [];
  return [trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`];
}

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.20",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      // Paris EVM target ensures 100% opcode compatibility across local campus EVMs
      // (including nodes that may not enable Shanghai's PUSH0 opcode).
      evmVersion: "paris",
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      chainId: 31337,
    },
    cointmuLocal: {
      url: COINTMU_RPC_URL,
      chainId: COINTMU_CHAIN_ID,
      accounts: resolveAccounts(),
      timeout: 60000,
    },
    customRpc: {
      url: CUSTOM_RPC_URL,
      chainId: CUSTOM_CHAIN_ID,
      accounts: resolveAccounts(),
      timeout: 60000,
    },
  },
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    currency: "USD",
    coinmarketcap: process.env.COINMARKETCAP_API_KEY || undefined,
    noColors: false,
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};
