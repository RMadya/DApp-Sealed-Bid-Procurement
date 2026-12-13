const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

/**
 * Deploys VeriBidProcurement to the selected Hardhat network (CointMU Devnet,
 * Hardhat Localhost, or Custom RPC) and exports the contract address + ABI to
 * `frontend/abi/VeriBidProcurement.json`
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
  const vendorRegistrarAddress = (process.env.KYB_REGISTRAR_ADDRESS || "").trim();
  if (!ethers.isAddress(vendorRegistrarAddress)) {
    throw new Error("KYB_REGISTRAR_ADDRESS harus berisi alamat wallet registrar KYB yang valid.");
  }
  if (vendorRegistrarAddress.toLowerCase() === deployer.address.toLowerCase()) {
    throw new Error("KYB registrar harus berbeda dari akun deployer/buyer.");
  }

  const networkInfo = await ethers.provider.getNetwork();
  const chainId = Number(networkInfo.chainId);
  const balanceWei = await ethers.provider.getBalance(deployer.address);

  console.log("=================================================================");
  console.log("  VeriBid — Enterprise Sealed-Bid Procurement Deployment");
  console.log("=================================================================");
  console.log(`Network Name     : ${network.name}`);
  console.log(`Chain ID         : ${chainId}`);
  console.log(`Deployer (Admin/Buyer) : ${deployer.address}`);
  console.log(`KYB Registrar          : ${vendorRegistrarAddress}`);
  console.log(`Deployer Balance : ${ethers.formatEther(balanceWei)} Native Coin`);
  console.log("-----------------------------------------------------------------");

  if (balanceWei === 0n) {
    throw new Error(
      `Saldo akun deployer (${deployer.address}) adalah 0. Mohon isi faucet / akun pre-funded terlebih dahulu.`
    );
  }

  console.log("[1/2] Deploying VeriBidProcurement...");
  const VeriBidFactory = await ethers.getContractFactory("VeriBidProcurement", deployer);
  const veriBid = await VeriBidFactory.deploy(vendorRegistrarAddress);
  await veriBid.waitForDeployment();

  const contractAddress = await veriBid.getAddress();
  const deployTx = veriBid.deploymentTransaction();

  console.log(`Contract Address : ${contractAddress}`);
  console.log(`Deploy Tx Hash   : ${deployTx ? deployTx.hash : "N/A"}`);

  // Export ABI + metadata for Frontend DApp and audit archive
  console.log("[2/2] Exporting ABI & deployment metadata...");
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
