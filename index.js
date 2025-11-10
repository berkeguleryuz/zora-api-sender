require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { Wallet, ethers } = require("ethers");

const {
  createWalletClient,
  createPublicClient,
  http,
  formatEther,
} = require("viem");
const { base } = require("viem/chains");
const { privateKeyToAccount } = require("viem/accounts");

const app = express();
app.use(cors());
app.use(express.json());

// ---------- CONFIG ----------
const RPC_URL = process.env.RPC_URL;
const PRIVATE_KEY = process.env.PRIVATE_KEY;
const CHAIN_ID = Number(process.env.CHAIN_ID);
const COIN_FACTORY_ADDRESS = process.env.COIN_FACTORY_ADDRESS;
const ZORA_API_KEY = process.env.ZORA_API_KEY;

// ---------- PROVIDER & WALLET ----------
const provider = new ethers.JsonRpcProvider(RPC_URL);
const wallet = new Wallet(PRIVATE_KEY, provider);

// ---------- ZORA COIN FACTORY ABI ----------
const FACTORY_ABI = [
  {
    inputs: [
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "initialSupply", type: "uint256" },
      { name: "recipient", type: "address" },
      { name: "metadataURI", type: "string" },
      { name: "salt", type: "bytes32" },
      { name: "signature", type: "bytes" },
    ],
    name: "createCoin",
    outputs: [{ name: "", type: "address" }],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { name: "payoutRecipient", type: "address" },
      { name: "owners", type: "address[]" },
      { name: "uri", type: "string" },
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "poolConfig", type: "bytes" },
      { name: "platformReferrer", type: "address" },
      { name: "postDeployHook", type: "address" },
      { name: "postDeployHookData", type: "bytes" },
      { name: "coinSalt", type: "bytes32" },
    ],
    name: "deploy",
    outputs: [{ name: "", type: "address" }],
    stateMutability: "nonpayable",
    type: "function",
  },
];

const factory = new ethers.Contract(COIN_FACTORY_ADDRESS, FACTORY_ABI, wallet);

// ---------- API ENDPOINTS ----------
app.get("/", (req, res) => {
  res.send("Zora Coin Factory API is running.");
});

app.get("/api/pool-config", async (req, res) => {
  try {
    const { type = "creator", currencyType = "ETH" } = req.query;

    let url;
    if (type === "creator") {
      url = "https://api-sdk.zora.engineering/creatorCoinPoolConfig";
    } else {
      url = `https://api-sdk.zora.engineering/contentCoinPoolConfig?currencyType=${currencyType}`;
    }

    const response = await fetch(url, {
      headers: {
        "api-key": ZORA_API_KEY,
      },
    });
    const config = await response.json();

    res.json(config);
  } catch (error) {
    console.error("Error fetching pool config:", error);
    res.status(500).json({ error: "Failed to fetch pool config" });
  }
});

app.post("/api/deploy-coin", async (req, res) => {
  try {
    const { name, symbol, uri, currencyType = "ETH" } = req.body;

    if (!name || !symbol || !uri) {
      return res.status(400).json({
        error: "Missing required fields",
        required: ["name", "symbol", "uri"],
      });
    }

    const poolConfigUrl = `https://api-sdk.zora.engineering/contentCoinPoolConfig?currencyType=${currencyType}`;
    const poolConfigResponse = await fetch(poolConfigUrl, {
      headers: {
        "api-key": ZORA_API_KEY,
      },
    });
    const poolConfigData = await poolConfigResponse.json();

    console.log("Pool config received:", poolConfigData);

    const poolConfig = poolConfigData.contentCoinPoolConfig;

    if (!poolConfig || !poolConfig.encodedConfig) {
      throw new Error("Invalid pool config response");
    }

    const payoutRecipient = wallet.address;
    const owners = [wallet.address];
    const platformReferrer = ethers.ZeroAddress;
    const postDeployHook = ethers.ZeroAddress;
    const postDeployHookData = "0x";
    const coinSalt = ethers.hexlify(ethers.randomBytes(32));

    console.log("Deploying coin with params:", {
      name,
      symbol,
      uri,
      payoutRecipient,
      owners,
      currency: poolConfig.currency,
      encodedConfigLength: poolConfig.encodedConfig.length,
    });

    const tx = await factory.deploy(
      payoutRecipient,
      owners,
      uri,
      name,
      symbol,
      poolConfig.encodedConfig,
      platformReferrer,
      postDeployHook,
      postDeployHookData,
      coinSalt
    );

    console.log("Transaction sent:", tx.hash);

    const receipt = await tx.wait();

    console.log("Transaction confirmed!");

    let coinAddress = null;
    for (const log of receipt.logs) {
      try {
        const parsed = factory.interface.parseLog(log);
        if (parsed && parsed.name === "NewCoin") {
          coinAddress = parsed.args[0];
          break;
        }
      } catch (e) {}
    }

    res.json({
      success: true,
      transactionHash: tx.hash,
      coinAddress: coinAddress,
      zoraUrl: coinAddress ? `https://zora.co/coin/base:${coinAddress}` : null,
      basescanUrl: coinAddress
        ? `https://basescan.org/address/${coinAddress}`
        : null,
      receipt: {
        blockNumber: receipt.blockNumber.toString(),
        gasUsed: receipt.gasUsed.toString(),
        status: receipt.status,
      },
    });
  } catch (error) {
    console.error("Error deploying coin:", error);
    res.status(500).json({
      error: "Failed to deploy coin",
      message: error.message,
    });
  }
});

app.get("/api/balance", async (req, res) => {
  try {
    const account = privateKeyToAccount(PRIVATE_KEY);
    const publicClient = createPublicClient({
      chain: base,
      transport: http(),
    });

    const balance = await publicClient.getBalance({
      address: account.address,
    });

    res.json({
      address: account.address,
      balance: formatEther(balance),
      balanceWei: balance.toString(),
      chain: "Base Mainnet",
      chainId: base.id,
    });
  } catch (error) {
    console.error("Error checking balance:", error);
    res.status(500).json({ error: "Failed to check balance" });
  }
});

// ---------- START ----------
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`API ready → http://localhost:${PORT}`));
