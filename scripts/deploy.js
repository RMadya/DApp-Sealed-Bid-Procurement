const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

/**
 * Deploys VeriBidProcurement to the selected Hardhat network (CointMU Devnet,
 * Hardhat Localhost, or Custom RPC), optionally whitelists demo vendors from .env,
 * and exports the contract address + ABI directly to `frontend/abi/VeriBidProcurement.json`
 * and `deployments/<network>.json`.
 */
async function main() {
  const { ethers, network, artifacts } = hre;

  const signers = await ethers.getSigners();
  if (signers.length === 0) {
    throw new Error(
      "Tidak ada signer yang tersedia. Pastikan DEPLOYER_PRIVATE_KEY sudah diisi di file .env untuk jaringan Custom RPC."
    );
  }

  const deployer = signers[0];
  const networkInfo = await ethers.provider.getNetwork();
  const chainId = Number(networkInfo.chainId);
  const balanceWei = await ethers.provider.getBalance(deployer.address);

  console.log("=================================================================");
  console.log("  VeriBid — Enterprise Sealed-Bid Procurement Deployment");
  console.log("=================================================================");
  console.log(`Network Name     : ${network.name}`);
  console.log(`Chain ID         : ${chainId}`);
  console.log(`Deployer (Buyer) : ${deployer.address}`);
  console.log(`Deployer Balance : ${ethers.formatEther(balanceWei)} Native Coin`);
  console.log("-----------------------------------------------------------------");

  if (balanceWei === 0n) {
    throw new Error(
      `Saldo akun deployer (${deployer.address}) adalah 0. Mohon isi faucet / akun pre-funded terlebih dahulu.`
    );
  }

  console.log("[1/3] Deploying VeriBidProcurement...");
  const VeriBidFactory = await ethers.getContractFactory("VeriBidProcurement", deployer);
  const veriBid = await VeriBidFactory.deploy();
  await veriBid.waitForDeployment();

  const contractAddress = await veriBid.getAddress();
  const deployTx = veriBid.deploymentTransaction();

  console.log(`Contract Address : ${contractAddress}`);
  console.log(`Deploy Tx Hash   : ${deployTx ? deployTx.hash : "N/A"}`);

  // Optional: Auto-whitelist demo vendors configured in .env
  console.log("[2/3] Checking optional demo vendors from .env...");
  const demoVendors = [
    {
      address: (process.env.DEMO_VENDOR_A_ADDRESS || "").trim(),
      name: (process.env.DEMO_VENDOR_A_NAME || "PT Nusantara Cloud Solutions").trim(),
    },
    {
      address: (process.env.DEMO_VENDOR_B_ADDRESS || "").trim(),
      name: (process.env.DEMO_VENDOR_B_NAME || "CV Prima Infrastruktur Digital").trim(),
    },
  ].filter((v) => v.address.length > 0);

  const validAddresses = [];
  const validNames = [];
  for (const vendor of demoVendors) {
    if (!ethers.isAddress(vendor.address)) {
      console.warn(`  [WARN] Melewati alamat vendor tidak valid: ${vendor.address}`);
      continue;
    }
    validAddresses.push(vendor.address);
    validNames.push(vendor.name || "Registered Demo Vendor");
  }

  if (validAddresses.length > 0) {
    const regTx = await veriBid.batchRegisterVendors(validAddresses, validNames);
    await regTx.wait();
    for (let i = 0; i < validAddresses.length; i++) {
      console.log(`  Registered Vendor: ${validNames[i]} (${validAddresses[i]})`);
    }
  } else {
    console.log("  Tidak ada DEMO_VENDOR_* di .env. Vendor dapat didaftarkan melalui Dashboard Buyer.");
  }

  // Export ABI + metadata for Frontend DApp and audit archive
  console.log("[3/3] Exporting ABI & deployment metadata...");
  const contractArtifact = await artifacts.readArtifact("VeriBidProcurement");

  const deploymentPayload = {
    contractName: "VeriBidProcurement",
    address: contractAddress,
    chainId,
    networkName: network.name,
    deployer: deployer.address,
    deploymentTxHash: deployTx ? deployTx.hash : null,
    deployedAt: new Date().toISOString(),
    abi: contractArtifact.abi,
  };

  const frontendAbiDir = path.join(__dirname, "..", "frontend", "abi");
  fs.mkdirSync(frontendAbiDir, { recursive: true });
  const frontendAbiPath = path.join(frontendAbiDir, "VeriBidProcurement.json");
  fs.writeFileSync(frontendAbiPath, JSON.stringify(deploymentPayload, null, 2), "utf8");

  const deploymentsDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(deploymentsDir, { recursive: true });
  const deploymentArchivePath = path.join(deploymentsDir, `${network.name}.json`);
  fs.writeFileSync(deploymentArchivePath, JSON.stringify(deploymentPayload, null, 2), "utf8");

  console.log(`  Frontend ABI     : ${frontendAbiPath}`);
  console.log(`  Deployment Log   : ${deploymentArchivePath}`);
  console.log("=================================================================");
  console.log("  Deployment Selesai! Siap dilanjutkan ke Frontend & Testing.");
  console.log("=================================================================");
}

main().catch((error) => {
  console.error("\n[DEPLOYMENT ERROR]", error);
  process.exitCode = 1;
});
