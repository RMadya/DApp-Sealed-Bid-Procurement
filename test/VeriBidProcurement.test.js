const { expect } = require("chai");
const { ethers } = require("hardhat");
const {
  time,
  loadFixture,
  setCode,
} = require("@nomicfoundation/hardhat-network-helpers");

describe("VeriBidProcurement — Comprehensive Security & Lifecycle Suite", function () {
  // Constants matching VeriBidProcurement.sol enums
  const Phase = {
    Commit: 0n,
    Reveal: 1n,
    AwaitingFinalization: 2n,
    Finalized: 3n,
    Cancelled: 4n,
  };

  const BondStatus = {
    None: 0n,
    Escrowed: 1n,
    Refunded: 2n,
    Slashed: 3n,
  };

  // Standard test parameters
  const TITLE = "Pengadaan 50 Unit Enterprise Rack Server & Redundant UPS";
  const RKS_CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
  const PROPOSAL_CID_A = "bafybeihkoviema7g3gxyt6la7vd5ho32ictqbilu3wnlo3rs7ewhnp7lly";
  const PROPOSAL_CID_B = "bafybeif2ewg3n3725a7k2o2x5s43m25z5s3j6v3l2l3n5l5m5p6q7r8s9t";
  const PROPOSAL_CID_C = "bafybeiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

  const MAX_BUDGET = ethers.parseEther("100");
  const BID_BOND = ethers.parseEther("2");
  const COMMIT_DURATION = 3600; // 1 hour
  const REVEAL_DURATION = 1800; // 30 minutes

  const COMMITMENT_TYPEHASH = ethers.id(
    "VeriBidCommitment(uint256 version,uint256 chainId,address contractAddress,uint256 tenderId,address vendor,uint256 amount,bytes32 salt)"
  );

  async function makeCommitment(veriBid, tenderId, bidAmount, secretSalt, vendorAddress) {
    const network = await veriBid.runner.provider.getNetwork();
    return ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        [
          "bytes32",
          "uint256",
          "uint256",
          "address",
          "uint256",
          "address",
          "uint256",
          "bytes32",
        ],
        [
          COMMITMENT_TYPEHASH,
          1n,
          network.chainId,
          await veriBid.getAddress(),
          tenderId,
          vendorAddress,
          bidAmount,
          secretSalt,
        ]
      )
    );
  }

  /**
   * Base deployment fixture with 1 Admin/Buyer, 1 Secondary Buyer, 3 Registered Vendors,
   * and a separate KYB registrar plus an unregistered attacker.
   */
  async function deployVeriBidFixture() {
    const [adminBuyer, secondBuyer, vendorA, vendorB, vendorC, auditor, outsider] =
      await ethers.getSigners();

    const VeriBidFactory = await ethers.getContractFactory("VeriBidProcurement");
    const veriBid = await VeriBidFactory.deploy(auditor.address);
    await veriBid.waitForDeployment();

    // Register 3 KYB-verified vendors
    await veriBid
      .connect(auditor)
      .batchRegisterVendors(
        [vendorA.address, vendorB.address, vendorC.address],
        [
          "PT Nusantara Cloud Solutions",
          "CV Prima Infrastruktur Digital",
          "PT Sentosa Data Nusantara",
        ]
      );

    return {
      veriBid,
      adminBuyer,
      secondBuyer,
      vendorA,
      vendorB,
      vendorC,
      auditor,
      outsider,
    };
  }

  /**
   * Fixture with Tender #1 already created in Commit phase.
   */
  async function deployWithActiveTenderFixture() {
    const base = await deployVeriBidFixture();
    const { veriBid, adminBuyer } = base;

    const tx = await veriBid
      .connect(adminBuyer)
      .createTender(
        TITLE,
        RKS_CID,
        MAX_BUDGET,
        BID_BOND,
        COMMIT_DURATION,
        REVEAL_DURATION
      );
    const receipt = await tx.wait();
    const createdAt = BigInt((await ethers.provider.getBlock(receipt.blockNumber)).timestamp);
    const commitDeadline = createdAt + BigInt(COMMIT_DURATION);
    const revealDeadline = commitDeadline + BigInt(REVEAL_DURATION);

    return {
      ...base,
      tenderId: 1n,
      createdAt,
      commitDeadline,
      revealDeadline,
    };
  }

  // ===========================================================================
  // 1. DEPLOYMENT & ACCESS CONTROL (RBAC)
  // ===========================================================================
  describe("1. Deployment & Role-Based Access Control (RBAC)", function () {
    it("Should assign DEFAULT_ADMIN_ROLE and BUYER_ROLE to deployer", async function () {
      const { veriBid, adminBuyer, vendorA, auditor } = await loadFixture(
        deployVeriBidFixture
      );

      expect(await veriBid.getRoleStatus(adminBuyer.address)).to.deep.equal([
        true,
        true,
        false,
      ]);
      expect(await veriBid.getRoleStatus(vendorA.address)).to.deep.equal([
        false,
        false,
        true,
      ]);
      expect(await veriBid.getRoleStatus(auditor.address)).to.deep.equal([
        false,
        false,
        false,
      ]);
      expect(
        await veriBid.hasRole(await veriBid.VENDOR_REGISTRAR_ROLE(), auditor.address)
      ).to.equal(true);
      expect(await veriBid.vendorCompanyNames(vendorA.address)).to.equal(
        "PT Nusantara Cloud Solutions"
      );
    });

    it("Should allow admin to grant and revoke BUYER_ROLE with events", async function () {
      const { veriBid, adminBuyer, secondBuyer } = await loadFixture(
        deployVeriBidFixture
      );

      await expect(veriBid.connect(adminBuyer).grantBuyerRole(secondBuyer.address))
        .to.emit(veriBid, "BuyerAuthorized")
        .withArgs(secondBuyer.address, adminBuyer.address, await time.latest() + 1);

      expect((await veriBid.getRoleStatus(secondBuyer.address))[1]).to.equal(true);

      await expect(veriBid.connect(adminBuyer).revokeBuyerRole(secondBuyer.address))
        .to.emit(veriBid, "BuyerRevoked");

      expect((await veriBid.getRoleStatus(secondBuyer.address))[1]).to.equal(false);
    });

    it("Should reject non-admin attempting to grant/revoke BUYER_ROLE or zero address", async function () {
      const { veriBid, adminBuyer, secondBuyer, vendorA, auditor } = await loadFixture(
        deployVeriBidFixture
      );
      const DEFAULT_ADMIN_ROLE = await veriBid.DEFAULT_ADMIN_ROLE();

      await expect(
        veriBid.connect(auditor).grantBuyerRole(secondBuyer.address)
      )
        .to.be.revertedWithCustomError(veriBid, "AccessControlUnauthorizedAccount")
        .withArgs(auditor.address, DEFAULT_ADMIN_ROLE);

      await expect(
        veriBid.connect(adminBuyer).grantBuyerRole(ethers.ZeroAddress)
      ).to.be.revertedWithCustomError(veriBid, "ZeroAddress");

      await expect(veriBid.connect(adminBuyer).grantBuyerRole(vendorA.address))
        .to.be.revertedWithCustomError(veriBid, "ConflictingRoles")
        .withArgs(vendorA.address);
      await expect(veriBid.connect(adminBuyer).grantBuyerRole(auditor.address))
        .to.be.revertedWithCustomError(veriBid, "ConflictingRoles")
        .withArgs(auditor.address);

      await expect(
        veriBid.connect(adminBuyer).revokeBuyerRole(ethers.ZeroAddress)
      ).to.be.revertedWithCustomError(veriBid, "ZeroAddress");
    });

    it("Should validate vendor registration inputs and reject unauthorized callers", async function () {
      const { veriBid, adminBuyer, secondBuyer, vendorA, auditor, outsider } =
        await loadFixture(deployVeriBidFixture);
      const VENDOR_REGISTRAR_ROLE = await veriBid.VENDOR_REGISTRAR_ROLE();
      const VENDOR_ROLE = await veriBid.VENDOR_ROLE();

      await expect(
        veriBid.connect(adminBuyer).grantRole(VENDOR_REGISTRAR_ROLE, outsider.address)
      )
        .to.be.revertedWithCustomError(veriBid, "UseVendorRegistryFunctions");

      await expect(veriBid.connect(auditor).grantRole(VENDOR_ROLE, outsider.address))
        .to.be.revertedWithCustomError(veriBid, "UseVendorRegistryFunctions");
      await expect(veriBid.connect(auditor).revokeRole(VENDOR_ROLE, vendorA.address))
        .to.be.revertedWithCustomError(veriBid, "UseVendorRegistryFunctions");
      await expect(veriBid.connect(auditor).renounceRole(VENDOR_REGISTRAR_ROLE, auditor.address))
        .to.be.revertedWithCustomError(veriBid, "UseVendorRegistryFunctions");
      await expect(veriBid.connect(auditor).grantRole(VENDOR_REGISTRAR_ROLE, vendorA.address))
        .to.be.revertedWithCustomError(veriBid, "UseVendorRegistryFunctions");
      await expect(veriBid.connect(adminBuyer).grantRole(await veriBid.BUYER_ROLE(), vendorA.address))
        .to.be.revertedWithCustomError(veriBid, "ConflictingRoles")
        .withArgs(vendorA.address);

      await expect(
        veriBid.connect(outsider).registerVendor(outsider.address, "PT Ilegal")
      )
        .to.be.revertedWithCustomError(veriBid, "AccessControlUnauthorizedAccount")
        .withArgs(outsider.address, VENDOR_REGISTRAR_ROLE);

      await expect(
        veriBid.connect(auditor).registerVendor(ethers.ZeroAddress, "PT Kosong")
      ).to.be.revertedWithCustomError(veriBid, "ZeroAddress");

      await expect(
        veriBid.connect(auditor).registerVendor(outsider.address, "")
      ).to.be.revertedWithCustomError(veriBid, "EmptyCompanyName");

      await expect(
        veriBid.connect(adminBuyer).registerVendor(outsider.address, "PT Buyer Bypass")
      )
        .to.be.revertedWithCustomError(veriBid, "AccessControlUnauthorizedAccount")
        .withArgs(adminBuyer.address, VENDOR_REGISTRAR_ROLE);

      await veriBid.connect(adminBuyer).grantBuyerRole(secondBuyer.address);
      await expect(
        veriBid.connect(secondBuyer).registerVendor(outsider.address, "PT Buyer Proxy")
      )
        .to.be.revertedWithCustomError(veriBid, "AccessControlUnauthorizedAccount")
        .withArgs(secondBuyer.address, VENDOR_REGISTRAR_ROLE);

      await expect(
        veriBid.connect(auditor).registerVendor(adminBuyer.address, "PT Buyer")
      )
        .to.be.revertedWithCustomError(veriBid, "ConflictingRoles")
        .withArgs(adminBuyer.address);

      await expect(
        veriBid
          .connect(auditor)
          .batchRegisterVendors([outsider.address], ["PT Satu", "PT Dua"])
      ).to.be.revertedWithCustomError(veriBid, "ArrayLengthMismatch");
    });

    it("Should rotate the independent vendor registrar without allowing buyer takeover", async function () {
      const { veriBid, adminBuyer, auditor, outsider } = await loadFixture(
        deployVeriBidFixture
      );
      const registrarRole = await veriBid.VENDOR_REGISTRAR_ROLE();

      await expect(veriBid.connect(adminBuyer).rotateVendorRegistrar(adminBuyer.address))
        .to.be.revertedWithCustomError(veriBid, "ConflictingRoles")
        .withArgs(adminBuyer.address);

      await expect(veriBid.connect(auditor).rotateVendorRegistrar(outsider.address))
        .to.be.revertedWithCustomError(veriBid, "AccessControlUnauthorizedAccount")
        .withArgs(auditor.address, await veriBid.DEFAULT_ADMIN_ROLE());

      await expect(veriBid.connect(adminBuyer).rotateVendorRegistrar(outsider.address))
        .to.emit(veriBid, "VendorRegistrarUpdated")
        .withArgs(auditor.address, outsider.address, adminBuyer.address);

      expect(await veriBid.vendorRegistrar()).to.equal(outsider.address);
      expect(await veriBid.hasRole(registrarRole, auditor.address)).to.equal(false);
      expect(await veriBid.hasRole(registrarRole, outsider.address)).to.equal(true);
    });

    it("Should allow registrar to revoke vendor without censoring already-committed bids", async function () {
      const { veriBid, adminBuyer, auditor, vendorA, tenderId, commitDeadline, revealDeadline } =
        await loadFixture(deployWithActiveTenderFixture);

      const bidAmount = ethers.parseEther("80");
      const salt = ethers.id("anti-censorship-salt");
      const hash = await makeCommitment(veriBid, tenderId, bidAmount, salt, vendorA.address);

      await veriBid
        .connect(vendorA)
        .commitBid(tenderId, hash, PROPOSAL_CID_A, { value: BID_BOND });

      // The independent KYB registrar revokes Vendor A after commit
      await expect(veriBid.connect(auditor).revokeVendor(vendorA.address))
        .to.emit(veriBid, "VendorRevoked");

      // Vendor A cannot commit to new bids/tenders, but CAN reveal & withdraw existing bid
      await time.increaseTo(commitDeadline + 1n);
      await expect(
        veriBid.connect(vendorA).revealBid(tenderId, bidAmount, salt)
      ).to.emit(veriBid, "BidRevealed");

      await time.increaseTo(revealDeadline + 1n);
      await expect(
        veriBid.connect(vendorA).withdrawBidBond(tenderId)
      ).to.changeEtherBalances([vendorA, veriBid], [BID_BOND, -BID_BOND]);
    });
  });

  // ===========================================================================
  // 2. PHASE 1: TENDER CREATION & INPUT VALIDATION
  // ===========================================================================
  describe("2. Phase 1: Tender Creation & Validation", function () {
    it("Should create a tender with accurate deadlines and emit TenderCreated", async function () {
      const { veriBid, adminBuyer } = await loadFixture(deployVeriBidFixture);

      const tx = await veriBid
        .connect(adminBuyer)
        .createTender(
          TITLE,
          RKS_CID,
          MAX_BUDGET,
          BID_BOND,
          COMMIT_DURATION,
          REVEAL_DURATION
        );
      const receipt = await tx.wait();
      const ts = BigInt((await ethers.provider.getBlock(receipt.blockNumber)).timestamp);
      const expectedCommit = ts + BigInt(COMMIT_DURATION);
      const expectedReveal = expectedCommit + BigInt(REVEAL_DURATION);

      await expect(tx)
        .to.emit(veriBid, "TenderCreated")
        .withArgs(
          1n,
          adminBuyer.address,
          TITLE,
          RKS_CID,
          MAX_BUDGET,
          BID_BOND,
          expectedCommit,
          expectedReveal
        );

      const tender = await veriBid.getTender(1n);
      expect(tender.id).to.equal(1n);
      expect(tender.buyer).to.equal(adminBuyer.address);
      expect(tender.title).to.equal(TITLE);
      expect(tender.rksIpfsCid).to.equal(RKS_CID);
      expect(tender.maxBudget).to.equal(MAX_BUDGET);
      expect(tender.bidBond).to.equal(BID_BOND);
      expect(tender.currentPhase).to.equal(Phase.Commit);
      expect(await veriBid.tenderCount()).to.equal(1n);
    });

    it("Should reject createTender from non-buyer or with invalid parameters", async function () {
      const { veriBid, adminBuyer, vendorA } = await loadFixture(
        deployVeriBidFixture
      );
      const BUYER_ROLE = await veriBid.BUYER_ROLE();

      await expect(
        veriBid
          .connect(vendorA)
          .createTender(TITLE, RKS_CID, MAX_BUDGET, BID_BOND, 60, 60)
      )
        .to.be.revertedWithCustomError(veriBid, "AccessControlUnauthorizedAccount")
        .withArgs(vendorA.address, BUYER_ROLE);

      await expect(
        veriBid
          .connect(adminBuyer)
          .createTender("", RKS_CID, MAX_BUDGET, BID_BOND, 60, 60)
      ).to.be.revertedWithCustomError(veriBid, "EmptyTitle");

      await expect(
        veriBid
          .connect(adminBuyer)
          .createTender(TITLE, "", MAX_BUDGET, BID_BOND, 60, 60)
      ).to.be.revertedWithCustomError(veriBid, "EmptyIpfsCid");

      await expect(
        veriBid
          .connect(adminBuyer)
          .createTender(TITLE, RKS_CID, 0n, BID_BOND, 60, 60)
      ).to.be.revertedWithCustomError(veriBid, "ZeroMaxBudget");

      await expect(
        veriBid
          .connect(adminBuyer)
          .createTender(TITLE, RKS_CID, MAX_BUDGET, 0n, 60, 60)
      ).to.be.revertedWithCustomError(veriBid, "ZeroBidBond");

      await expect(
        veriBid
          .connect(adminBuyer)
          .createTender(TITLE, RKS_CID, MAX_BUDGET, BID_BOND, 0, 60)
      ).to.be.revertedWithCustomError(veriBid, "InvalidDuration");

      await expect(
        veriBid
          .connect(adminBuyer)
          .createTender(TITLE, RKS_CID, MAX_BUDGET, BID_BOND, 60, 0)
      ).to.be.revertedWithCustomError(veriBid, "InvalidDuration");
    });

    it("Should revert with TenderNotFound for invalid tender IDs (0 or out of bounds)", async function () {
      const { veriBid } = await loadFixture(deployWithActiveTenderFixture);

      await expect(veriBid.getTender(0n))
        .to.be.revertedWithCustomError(veriBid, "TenderNotFound")
        .withArgs(0n);

      await expect(veriBid.getTender(99n))
        .to.be.revertedWithCustomError(veriBid, "TenderNotFound")
        .withArgs(99n);
    });
  });

  // ===========================================================================
  // 3. HAPPY PATH: COMPLETE 4-PHASE LIFECYCLE
  // ===========================================================================
  describe("3. Happy Path: Full 4-Phase Sealed-Bid Procurement Lifecycle", function () {
    it("Should run Create -> Sealed Commit -> Reveal -> Finalize -> Refund & Slash cleanly", async function () {
      const {
        veriBid,
        adminBuyer,
        vendorA,
        vendorB,
        vendorC,
        tenderId,
        commitDeadline,
        revealDeadline,
      } = await loadFixture(deployWithActiveTenderFixture);

      // Prepare sealed bids off-chain
      const bidAmountA = ethers.parseEther("84.5");
      const saltA = ethers.id("secret-salt-vendor-a");
      const commitA = await makeCommitment(veriBid, tenderId, bidAmountA, saltA, vendorA.address);

      const bidAmountB = ethers.parseEther("91.0");
      const saltB = ethers.id("secret-salt-vendor-b");
      const commitB = await makeCommitment(veriBid, tenderId, bidAmountB, saltB, vendorB.address);

      // Vendor C commits 75 ETH but will intentionally ghost (fail to reveal)
      const bidAmountC = ethers.parseEther("75.0");
      const saltC = ethers.id("secret-salt-vendor-c");
      const commitC = await makeCommitment(veriBid, tenderId, bidAmountC, saltC, vendorC.address);

      // Verify on-chain pure helper matches off-chain ethers.solidityPackedKeccak256
      expect(
        await veriBid.computeCommitmentHash(tenderId, bidAmountA, saltA, vendorA.address)
      ).to.equal(commitA);

      // Phase 2: Sealed Commits
      await expect(
        veriBid
          .connect(vendorA)
          .commitBid(tenderId, commitA, PROPOSAL_CID_A, { value: BID_BOND })
      )
        .to.emit(veriBid, "BidCommitted")
        .withArgs(
          tenderId,
          vendorA.address,
          commitA,
          PROPOSAL_CID_A,
          BID_BOND,
          1n,
          (ts) => ts > 0n
        );

      await veriBid
        .connect(vendorB)
        .commitBid(tenderId, commitB, PROPOSAL_CID_B, { value: BID_BOND });

      await veriBid
        .connect(vendorC)
        .commitBid(tenderId, commitC, PROPOSAL_CID_C, { value: BID_BOND });

      expect(await ethers.provider.getBalance(await veriBid.getAddress())).to.equal(
        BID_BOND * 3n
      );
      expect(await veriBid.getTenderBidders(tenderId)).to.deep.equal([
        vendorA.address,
        vendorB.address,
        vendorC.address,
      ]);

      // Verify plaintext price is NOT exposed on-chain during Commit phase
      const storedBidA = await veriBid.getBid(tenderId, vendorA.address);
      expect(storedBidA.revealedAmount).to.equal(0n);
      expect(storedBidA.revealed).to.equal(false);
      expect(storedBidA.commitmentHash).to.equal(commitA);

      // Phase 3: Advance block.timestamp into Reveal phase
      await time.increaseTo(commitDeadline + 1n);
      expect(await veriBid.getTenderPhase(tenderId)).to.equal(Phase.Reveal);

      // Vendor B reveals first (91 ETH -> current lowest)
      await expect(veriBid.connect(vendorB).revealBid(tenderId, bidAmountB, saltB))
        .to.emit(veriBid, "BidRevealed")
        .withArgs(tenderId, vendorB.address, bidAmountB, true, (ts) => ts > 0n);

      // Vendor A reveals second (84.5 ETH -> new lowest)
      await expect(veriBid.connect(vendorA).revealBid(tenderId, bidAmountA, saltA))
        .to.emit(veriBid, "BidRevealed")
        .withArgs(tenderId, vendorA.address, bidAmountA, true, (ts) => ts > 0n);

      // Vendor C intentionally skips revealing!

      // Phase 4: Advance past revealDeadline
      await time.increaseTo(revealDeadline + 1n);
      expect(await veriBid.getTenderPhase(tenderId)).to.equal(
        Phase.AwaitingFinalization
      );

      // Buyer finalizes tender
      await expect(veriBid.connect(adminBuyer).finalizeTender(tenderId))
        .to.emit(veriBid, "TenderFinalized")
        .withArgs(
          tenderId,
          vendorA.address,
          bidAmountA,
          2n,
          3n,
          (ts) => ts > 0n
        );

      const finalTender = await veriBid.getTender(tenderId);
      expect(finalTender.currentPhase).to.equal(Phase.Finalized);
      expect(finalTender.winningVendor).to.equal(vendorA.address);
      expect(finalTender.lowestValidBid).to.equal(bidAmountA);

      // Honest vendors withdraw Bid Bonds (Pull-over-Push)
      const withdrawTxA = await veriBid.connect(vendorA).withdrawBidBond(tenderId);
      await expect(withdrawTxA)
        .to.emit(veriBid, "BidBondRefunded")
        .withArgs(tenderId, vendorA.address, BID_BOND, (ts) => ts > 0n);
      await expect(withdrawTxA).to.changeEtherBalances(
        [vendorA, veriBid],
        [BID_BOND, -BID_BOND]
      );

      await expect(
        veriBid.connect(vendorB).withdrawBidBond(tenderId)
      ).to.changeEtherBalances([vendorB, veriBid], [BID_BOND, -BID_BOND]);

      expect((await veriBid.getBid(tenderId, vendorA.address)).bondStatus).to.equal(
        BondStatus.Refunded
      );

      // Buyer slashes non-revealing Vendor C
      const slashTxC = await veriBid
        .connect(adminBuyer)
        .slashBidBond(tenderId, vendorC.address);
      await expect(slashTxC)
        .to.emit(veriBid, "BidBondSlashed")
        .withArgs(
          tenderId,
          vendorC.address,
          adminBuyer.address,
          BID_BOND,
          (ts) => ts > 0n
        );
      await expect(slashTxC).to.changeEtherBalances(
        [adminBuyer, veriBid],
        [BID_BOND, -BID_BOND]
      );

      expect((await veriBid.getBid(tenderId, vendorC.address)).bondStatus).to.equal(
        BondStatus.Slashed
      );

      // Escrow accounting must cleanly drain to 0
      expect((await veriBid.getTender(tenderId)).totalBondEscrowed).to.equal(0n);
      expect(await ethers.provider.getBalance(await veriBid.getAddress())).to.equal(
        0n
      );
    });
  });

  // ===========================================================================
  // 4. NEGATIVE SECURITY TESTS: CHEATING, FRONT-RUNNING & ILLEGAL ACCESS
  // ===========================================================================
  describe("4. Negative Security Tests (Fraud, Time Manipulation & Access Control)", function () {
    it("Should REJECT reveal if bidAmount is altered after commit (price tampering)", async function () {
      const { veriBid, vendorA, tenderId, commitDeadline } = await loadFixture(
        deployWithActiveTenderFixture
      );

      const originalAmount = ethers.parseEther("85");
      const tamperedAmount = ethers.parseEther("70"); // Attacker tries lowering price
      const salt = ethers.id("salt-price-tamper");
      const commitHash = await makeCommitment(veriBid, tenderId, originalAmount, salt, vendorA.address);

      await veriBid
        .connect(vendorA)
        .commitBid(tenderId, commitHash, PROPOSAL_CID_A, { value: BID_BOND });

      await time.increaseTo(commitDeadline + 1n);

      const expectedTamperedHash = await makeCommitment(
        veriBid,
        tenderId,
        tamperedAmount,
        salt,
        vendorA.address
      );
      await expect(
        veriBid.connect(vendorA).revealBid(tenderId, tamperedAmount, salt)
      )
        .to.be.revertedWithCustomError(veriBid, "CommitmentMismatch")
        .withArgs(commitHash, expectedTamperedHash);
    });

    it("Should REJECT reveal if secretSalt is wrong", async function () {
      const { veriBid, vendorA, tenderId, commitDeadline } = await loadFixture(
        deployWithActiveTenderFixture
      );

      const bidAmount = ethers.parseEther("85");
      const trueSalt = ethers.id("true-salt");
      const wrongSalt = ethers.id("wrong-salt");
      const commitHash = await makeCommitment(veriBid, tenderId, bidAmount, trueSalt, vendorA.address);

      await veriBid
        .connect(vendorA)
        .commitBid(tenderId, commitHash, PROPOSAL_CID_A, { value: BID_BOND });

      await time.increaseTo(commitDeadline + 1n);

      await expect(
        veriBid.connect(vendorA).revealBid(tenderId, bidAmount, wrongSalt)
      ).to.be.revertedWithCustomError(veriBid, "CommitmentMismatch");
    });

    it("Should PREVENT front-running / commitment-copying attack across vendors", async function () {
      const { veriBid, vendorA, vendorB, tenderId, commitDeadline } =
        await loadFixture(deployWithActiveTenderFixture);

      const bidAmountA = ethers.parseEther("82");
      const saltA = ethers.id("vendor-a-secret");
      const commitHashA = await makeCommitment(veriBid, tenderId, bidAmountA, saltA, vendorA.address);

      // Vendor A submits valid commitment
      await veriBid
        .connect(vendorA)
        .commitBid(tenderId, commitHashA, PROPOSAL_CID_A, { value: BID_BOND });

      // Attacker Vendor B copies Vendor A's exact commitmentHash from mempool!
      await veriBid
        .connect(vendorB)
        .commitBid(tenderId, commitHashA, PROPOSAL_CID_B, { value: BID_BOND });

      await time.increaseTo(commitDeadline + 1n);

      // Even if Vendor B discovers bidAmountA & saltA, reveal FAILS because msg.sender != vendorA
      const hashBoundToB = await makeCommitment(veriBid, tenderId, bidAmountA, saltA, vendorB.address);
      await expect(
        veriBid.connect(vendorB).revealBid(tenderId, bidAmountA, saltA)
      )
        .to.be.revertedWithCustomError(veriBid, "CommitmentMismatch")
        .withArgs(commitHashA, hashBoundToB);
    });

    it("Should reject replaying a commitment in another tender", async function () {
      const { veriBid, adminBuyer, vendorA, tenderId } = await loadFixture(
        deployWithActiveTenderFixture
      );
      await veriBid
        .connect(adminBuyer)
        .createTender(TITLE, RKS_CID, MAX_BUDGET, BID_BOND, COMMIT_DURATION, REVEAL_DURATION);

      const secondTenderId = 2n;
      const amount = ethers.parseEther("82");
      const salt = ethers.id("cross-tender-replay");
      const firstTenderHash = await makeCommitment(
        veriBid,
        tenderId,
        amount,
        salt,
        vendorA.address
      );
      const secondTenderHash = await makeCommitment(
        veriBid,
        secondTenderId,
        amount,
        salt,
        vendorA.address
      );

      await veriBid
        .connect(vendorA)
        .commitBid(secondTenderId, firstTenderHash, PROPOSAL_CID_A, { value: BID_BOND });
      const secondTender = await veriBid.getTender(secondTenderId);
      await time.increaseTo(secondTender.commitDeadline + 1n);

      await expect(
        veriBid.connect(vendorA).revealBid(secondTenderId, amount, salt)
      )
        .to.be.revertedWithCustomError(veriBid, "CommitmentMismatch")
        .withArgs(firstTenderHash, secondTenderHash);
    });

    it("Should domain-separate commitments across contract deployments", async function () {
      const { veriBid, vendorA, auditor, tenderId } = await loadFixture(
        deployWithActiveTenderFixture
      );
      const VeriBidFactory = await ethers.getContractFactory("VeriBidProcurement");
      const otherContract = await VeriBidFactory.deploy(auditor.address);
      await otherContract.waitForDeployment();

      const amount = ethers.parseEther("82");
      const salt = ethers.id("cross-deployment-replay");
      const firstDomainHash = await veriBid.computeCommitmentHash(
        tenderId,
        amount,
        salt,
        vendorA.address
      );
      const otherDomainHash = await otherContract.computeCommitmentHash(
        tenderId,
        amount,
        salt,
        vendorA.address
      );

      expect(otherDomainHash).not.to.equal(firstDomainHash);
    });

    it("Should reject buyer-role accounts from bidding on other buyers' tenders", async function () {
      const { veriBid, adminBuyer, secondBuyer, tenderId } = await loadFixture(
        deployWithActiveTenderFixture
      );
      await veriBid.connect(adminBuyer).grantBuyerRole(secondBuyer.address);
      const hash = await makeCommitment(
        veriBid,
        tenderId,
        ethers.parseEther("82"),
        ethers.id("buyer-proxy"),
        secondBuyer.address
      );

      await expect(
        veriBid
          .connect(secondBuyer)
          .commitBid(tenderId, hash, PROPOSAL_CID_A, { value: BID_BOND })
      )
        .to.be.revertedWithCustomError(veriBid, "BuyerCannotBid")
        .withArgs(tenderId, secondBuyer.address);
    });

    it("Should REJECT bid exceeding maxBudget or equal to zero at reveal", async function () {
      const { veriBid, vendorA, vendorB, tenderId, commitDeadline } =
        await loadFixture(deployWithActiveTenderFixture);

      const overBudget = ethers.parseEther("100.01");
      const zeroBid = 0n;
      const saltA = ethers.id("over-budget");
      const saltB = ethers.id("zero-bid");

      await veriBid
        .connect(vendorA)
        .commitBid(
          tenderId,
          await makeCommitment(veriBid, tenderId, overBudget, saltA, vendorA.address),
          PROPOSAL_CID_A,
          { value: BID_BOND }
        );
      await veriBid
        .connect(vendorB)
        .commitBid(
          tenderId,
          await makeCommitment(veriBid, tenderId, zeroBid, saltB, vendorB.address),
          PROPOSAL_CID_B,
          { value: BID_BOND }
        );

      await time.increaseTo(commitDeadline + 1n);

      await expect(veriBid.connect(vendorA).revealBid(tenderId, overBudget, saltA))
        .to.be.revertedWithCustomError(veriBid, "BidExceedsMaxBudget")
        .withArgs(overBudget, MAX_BUDGET);

      await expect(
        veriBid.connect(vendorB).revealBid(tenderId, zeroBid, saltB)
      ).to.be.revertedWithCustomError(veriBid, "ZeroBidAmount");
    });

    it("Should ENFORCE strict phase time boundaries (anti-time-manipulation)", async function () {
      const { veriBid, adminBuyer, vendorA, tenderId, commitDeadline, revealDeadline } =
        await loadFixture(deployWithActiveTenderFixture);

      const bidAmount = ethers.parseEther("80");
      const salt = ethers.id("phase-test");
      const commitHash = await makeCommitment(veriBid, tenderId, bidAmount, salt, vendorA.address);

      // Exact commitDeadline is still valid for commitBid (inclusive boundary)
      await time.setNextBlockTimestamp(commitDeadline);
      await veriBid
        .connect(vendorA)
        .commitBid(tenderId, commitHash, PROPOSAL_CID_A, { value: BID_BOND });

      // Cannot reveal before commitDeadline passes (currently at commitDeadline; next block is +1, wait test at commitDeadline via reveal attempt first in separate flow)
      // Already past commitDeadline after next block -> let's test late commit rejection
      await expect(
        veriBid
          .connect(vendorA)
          .commitBid(tenderId, commitHash, PROPOSAL_CID_A, { value: BID_BOND })
      )
        .to.be.revertedWithCustomError(veriBid, "InvalidTenderPhase")
        .withArgs(tenderId, Phase.Commit, Phase.Reveal);

      // Cannot finalize or withdraw during Reveal phase
      await expect(veriBid.connect(adminBuyer).finalizeTender(tenderId))
        .to.be.revertedWithCustomError(veriBid, "InvalidTenderPhase")
        .withArgs(tenderId, Phase.AwaitingFinalization, Phase.Reveal);

      await expect(veriBid.connect(vendorA).withdrawBidBond(tenderId))
        .to.be.revertedWithCustomError(veriBid, "InvalidTenderPhase")
        .withArgs(tenderId, Phase.AwaitingFinalization, Phase.Reveal);

      // Cannot reveal after revealDeadline expires
      await time.increaseTo(revealDeadline + 1n);
      await expect(veriBid.connect(vendorA).revealBid(tenderId, bidAmount, salt))
        .to.be.revertedWithCustomError(veriBid, "InvalidTenderPhase")
        .withArgs(tenderId, Phase.Reveal, Phase.AwaitingFinalization);
    });

    it("Should REJECT premature reveal before commitDeadline", async function () {
      const { veriBid, vendorA, tenderId } = await loadFixture(
        deployWithActiveTenderFixture
      );

      const bidAmount = ethers.parseEther("80");
      const salt = ethers.id("early-reveal");
      const commitHash = await makeCommitment(veriBid, tenderId, bidAmount, salt, vendorA.address);

      await veriBid
        .connect(vendorA)
        .commitBid(tenderId, commitHash, PROPOSAL_CID_A, { value: BID_BOND });

      await expect(veriBid.connect(vendorA).revealBid(tenderId, bidAmount, salt))
        .to.be.revertedWithCustomError(veriBid, "InvalidTenderPhase")
        .withArgs(tenderId, Phase.Reveal, Phase.Commit);
    });

    it("Should REJECT illegal non-buyer access on onlyBuyer functions (including another authorized buyer)", async function () {
      const {
        veriBid,
        adminBuyer,
        secondBuyer,
        vendorA,
        auditor,
        tenderId,
        revealDeadline,
      } = await loadFixture(deployWithActiveTenderFixture);

      // Grant BUYER_ROLE to secondBuyer — they STILL cannot tamper with adminBuyer's tender
      await veriBid.connect(adminBuyer).grantBuyerRole(secondBuyer.address);

      await expect(
        veriBid.connect(secondBuyer).cancelTender(tenderId, "Pembatalan tidak sah")
      )
        .to.be.revertedWithCustomError(veriBid, "UnauthorizedBuyer")
        .withArgs(tenderId, secondBuyer.address);

      await time.increaseTo(revealDeadline + 1n);

      await expect(veriBid.connect(auditor).finalizeTender(tenderId))
        .to.be.revertedWithCustomError(veriBid, "UnauthorizedBuyer")
        .withArgs(tenderId, auditor.address);

      await expect(veriBid.connect(secondBuyer).finalizeTender(tenderId))
        .to.be.revertedWithCustomError(veriBid, "UnauthorizedBuyer")
        .withArgs(tenderId, secondBuyer.address);

      await expect(
        veriBid.connect(vendorA).slashBidBond(tenderId, vendorA.address)
      )
        .to.be.revertedWithCustomError(veriBid, "UnauthorizedBuyer")
        .withArgs(tenderId, vendorA.address);

      await expect(veriBid.connect(auditor).slashAllNonRevealed(tenderId))
        .to.be.revertedWithCustomError(veriBid, "UnauthorizedBuyer")
        .withArgs(tenderId, auditor.address);
    });

    it("Should REJECT buyers bidding or self-registering as vendors (anti-wash-bidding)", async function () {
      const { veriBid, adminBuyer, tenderId } = await loadFixture(
        deployWithActiveTenderFixture
      );

      await expect(
        veriBid.connect(adminBuyer).registerVendor(adminBuyer.address, "Self Entity")
      )
        .to.be.revertedWithCustomError(veriBid, "AccessControlUnauthorizedAccount")
        .withArgs(adminBuyer.address, await veriBid.VENDOR_REGISTRAR_ROLE());

      const hash = await makeCommitment(
        veriBid,
        tenderId,
        ethers.parseEther("50"),
        ethers.id("wash"),
        adminBuyer.address
      );

      await expect(
        veriBid
          .connect(adminBuyer)
          .commitBid(tenderId, hash, PROPOSAL_CID_A, { value: BID_BOND })
      )
        .to.be.revertedWithCustomError(veriBid, "BuyerCannotBid")
        .withArgs(tenderId, adminBuyer.address);
    });

    it("Should REJECT unregistered accounts, wrong Bid Bond, duplicate commits & invalid commit inputs", async function () {
      const { veriBid, vendorA, auditor, tenderId } = await loadFixture(
        deployWithActiveTenderFixture
      );

      const hash = await makeCommitment(
        veriBid,
        tenderId,
        ethers.parseEther("80"),
        ethers.id("s"),
        vendorA.address
      );

      await expect(
        veriBid
          .connect(auditor)
          .commitBid(tenderId, hash, PROPOSAL_CID_A, { value: BID_BOND })
      )
        .to.be.revertedWithCustomError(veriBid, "VendorNotRegistered")
        .withArgs(auditor.address);

      await expect(
        veriBid
          .connect(vendorA)
          .commitBid(tenderId, ethers.ZeroHash, PROPOSAL_CID_A, { value: BID_BOND })
      ).to.be.revertedWithCustomError(veriBid, "ZeroCommitmentHash");

      await expect(
        veriBid
          .connect(vendorA)
          .commitBid(tenderId, hash, "", { value: BID_BOND })
      ).to.be.revertedWithCustomError(veriBid, "EmptyIpfsCid");

      await expect(
        veriBid
          .connect(vendorA)
          .commitBid(tenderId, hash, PROPOSAL_CID_A, {
            value: ethers.parseEther("1"),
          })
      )
        .to.be.revertedWithCustomError(veriBid, "IncorrectBidBond")
        .withArgs(BID_BOND, ethers.parseEther("1"));

      // Valid commit followed by duplicate commit attempt
      await veriBid
        .connect(vendorA)
        .commitBid(tenderId, hash, PROPOSAL_CID_A, { value: BID_BOND });

      await expect(
        veriBid
          .connect(vendorA)
          .commitBid(tenderId, hash, PROPOSAL_CID_A, { value: BID_BOND })
      )
        .to.be.revertedWithCustomError(veriBid, "AlreadyCommitted")
        .withArgs(tenderId, vendorA.address);
    });

    it("Should PENALIZE non-revealing vendor and block refund / double-slash / slash of honest vendor", async function () {
      const {
        veriBid,
        adminBuyer,
        vendorA,
        vendorB,
        tenderId,
        commitDeadline,
        revealDeadline,
      } = await loadFixture(deployWithActiveTenderFixture);

      const amountA = ethers.parseEther("80");
      const saltA = ethers.id("honest");
      await veriBid
        .connect(vendorA)
        .commitBid(
          tenderId,
          await makeCommitment(veriBid, tenderId, amountA, saltA, vendorA.address),
          PROPOSAL_CID_A,
          { value: BID_BOND }
        );

      const amountB = ethers.parseEther("75");
      const saltB = ethers.id("cheater");
      await veriBid
        .connect(vendorB)
        .commitBid(
          tenderId,
          await makeCommitment(veriBid, tenderId, amountB, saltB, vendorB.address),
          PROPOSAL_CID_B,
          { value: BID_BOND }
        );

      await time.increaseTo(commitDeadline + 1n);
      await veriBid.connect(vendorA).revealBid(tenderId, amountA, saltA);

      // Double reveal attempt by honest vendor
      await expect(
        veriBid.connect(vendorA).revealBid(tenderId, amountA, saltA)
      )
        .to.be.revertedWithCustomError(veriBid, "BidAlreadyRevealed")
        .withArgs(tenderId, vendorA.address);

      await time.increaseTo(revealDeadline + 1n);

      // Non-revealing Vendor B CANNOT withdraw Bid Bond
      await expect(veriBid.connect(vendorB).withdrawBidBond(tenderId))
        .to.be.revertedWithCustomError(veriBid, "BidNotRevealed")
        .withArgs(tenderId, vendorB.address);

      // Buyer CANNOT slash honest Vendor A
      await expect(
        veriBid.connect(adminBuyer).slashBidBond(tenderId, vendorA.address)
      )
        .to.be.revertedWithCustomError(veriBid, "CannotSlashRevealedBid")
        .withArgs(tenderId, vendorA.address);

      // Buyer slashes Vendor B, second slash attempt MUST fail
      await veriBid.connect(adminBuyer).slashBidBond(tenderId, vendorB.address);
      await expect(
        veriBid.connect(adminBuyer).slashBidBond(tenderId, vendorB.address)
      )
        .to.be.revertedWithCustomError(veriBid, "BondAlreadyResolved")
        .withArgs(tenderId, vendorB.address);

      // Vendor A withdraws, second withdraw attempt MUST fail
      await veriBid.connect(vendorA).withdrawBidBond(tenderId);
      await expect(veriBid.connect(vendorA).withdrawBidBond(tenderId))
        .to.be.revertedWithCustomError(veriBid, "BondAlreadyResolved")
        .withArgs(tenderId, vendorA.address);
    });
  });

  // ===========================================================================
  // 5. EDGE CASES, TIE-BREAKING, CANCELLATION & GRIEFING PROTECTION
  // ===========================================================================
  describe("5. Edge Cases & Security Invariants", function () {
    it("Should resolve tied lowest bids deterministically by earliest commit order (not reveal order)", async function () {
      const {
        veriBid,
        adminBuyer,
        vendorA,
        vendorB,
        tenderId,
        commitDeadline,
        revealDeadline,
      } = await loadFixture(deployWithActiveTenderFixture);

      const tiedBid = ethers.parseEther("80");
      const saltA = ethers.id("tie-a");
      const saltB = ethers.id("tie-b");

      // Vendor A commits FIRST (bidOrder = 1)
      await veriBid
        .connect(vendorA)
        .commitBid(
          tenderId,
          await makeCommitment(veriBid, tenderId, tiedBid, saltA, vendorA.address),
          PROPOSAL_CID_A,
          { value: BID_BOND }
        );

      // Vendor B commits SECOND (bidOrder = 2)
      await veriBid
        .connect(vendorB)
        .commitBid(
          tenderId,
          await makeCommitment(veriBid, tenderId, tiedBid, saltB, vendorB.address),
          PROPOSAL_CID_B,
          { value: BID_BOND }
        );

      await time.increaseTo(commitDeadline + 1n);

      // Vendor B reveals FIRST -> temporarily lowest
      await expect(veriBid.connect(vendorB).revealBid(tenderId, tiedBid, saltB))
        .to.emit(veriBid, "BidRevealed")
        .withArgs(tenderId, vendorB.address, tiedBid, true, (ts) => ts > 0n);

      // Vendor A reveals SECOND with identical price -> MUST overtake Vendor B due to bidOrder 1 < 2
      await expect(veriBid.connect(vendorA).revealBid(tenderId, tiedBid, saltA))
        .to.emit(veriBid, "BidRevealed")
        .withArgs(tenderId, vendorA.address, tiedBid, true, (ts) => ts > 0n);

      await time.increaseTo(revealDeadline + 1n);
      await veriBid.connect(adminBuyer).finalizeTender(tenderId);

      const tender = await veriBid.getTender(tenderId);
      expect(tender.winningVendor).to.equal(vendorA.address);
      expect(tender.lowestValidBid).to.equal(tiedBid);
    });

    it("Should support batch slashing with slashAllNonRevealed and handle zero valid reveals", async function () {
      const {
        veriBid,
        adminBuyer,
        vendorA,
        vendorB,
        tenderId,
        revealDeadline,
      } = await loadFixture(deployWithActiveTenderFixture);

      await veriBid
        .connect(vendorA)
        .commitBid(
          tenderId,
          await makeCommitment(
            veriBid,
            tenderId,
            ethers.parseEther("80"),
            ethers.id("a"),
            vendorA.address
          ),
          PROPOSAL_CID_A,
          { value: BID_BOND }
        );
      await veriBid
        .connect(vendorB)
        .commitBid(
          tenderId,
          await makeCommitment(
            veriBid,
            tenderId,
            ethers.parseEther("85"),
            ethers.id("b"),
            vendorB.address
          ),
          PROPOSAL_CID_B,
          { value: BID_BOND }
        );

      // Neither vendor reveals
      await time.increaseTo(revealDeadline + 1n);

      await expect(veriBid.connect(adminBuyer).finalizeTender(tenderId))
        .to.emit(veriBid, "TenderFinalized")
        .withArgs(
          tenderId,
          ethers.ZeroAddress,
          0n,
          0n,
          2n,
          (ts) => ts > 0n
        );

      await expect(veriBid.connect(adminBuyer).slashAllNonRevealed(tenderId))
        .to.changeEtherBalances([adminBuyer, veriBid], [BID_BOND * 2n, -(BID_BOND * 2n)]);

      // Calling slashAllNonRevealed again with nothing remaining should revert
      await expect(
        veriBid.connect(adminBuyer).slashAllNonRevealed(tenderId)
      ).to.be.revertedWithCustomError(veriBid, "NothingToSlash");
    });

    it("Should allow honest vendors to withdraw Bid Bond even if Buyer never calls finalizeTender (anti-griefing)", async function () {
      const { veriBid, vendorA, tenderId, commitDeadline, revealDeadline } =
        await loadFixture(deployWithActiveTenderFixture);

      const bidAmount = ethers.parseEther("79");
      const salt = ethers.id("anti-grief");
      await veriBid
        .connect(vendorA)
        .commitBid(
          tenderId,
          await makeCommitment(veriBid, tenderId, bidAmount, salt, vendorA.address),
          PROPOSAL_CID_A,
          { value: BID_BOND }
        );

      await time.increaseTo(commitDeadline + 1n);
      await veriBid.connect(vendorA).revealBid(tenderId, bidAmount, salt);

      await time.increaseTo(revealDeadline + 1n);
      // Buyer intentionally disappears without calling finalizeTender
      await expect(
        veriBid.connect(vendorA).withdrawBidBond(tenderId)
      ).to.changeEtherBalances([vendorA, veriBid], [BID_BOND, -BID_BOND]);
    });

    it("Should allow tender cancellation ONLY in Commit phase and allow immediate vendor refund", async function () {
      const { veriBid, adminBuyer, vendorA, tenderId, commitDeadline } =
        await loadFixture(deployWithActiveTenderFixture);

      await veriBid
        .connect(vendorA)
        .commitBid(
          tenderId,
          await makeCommitment(
            veriBid,
            tenderId,
            ethers.parseEther("88"),
            ethers.id("c"),
            vendorA.address
          ),
          PROPOSAL_CID_A,
          { value: BID_BOND }
        );

      await expect(veriBid.connect(adminBuyer).cancelTender(tenderId, ""))
        .to.be.revertedWithCustomError(veriBid, "EmptyReason");

      await expect(
        veriBid
          .connect(adminBuyer)
          .cancelTender(tenderId, "Perubahan spesifikasi teknis mendesak")
      )
        .to.emit(veriBid, "TenderCancelled")
        .withArgs(
          tenderId,
          adminBuyer.address,
          "Perubahan spesifikasi teknis mendesak",
          (ts) => ts > 0n
        );

      expect(await veriBid.getTenderPhase(tenderId)).to.equal(Phase.Cancelled);

      // Immediate refund works without waiting for revealDeadline
      await expect(
        veriBid.connect(vendorA).withdrawBidBond(tenderId)
      ).to.changeEtherBalances([vendorA, veriBid], [BID_BOND, -BID_BOND]);

      // Subsequent actions on cancelled tender revert
      await expect(
        veriBid
          .connect(vendorA)
          .commitBid(
            tenderId,
            await makeCommitment(
              veriBid,
              tenderId,
              ethers.parseEther("88"),
              ethers.id("c2"),
              vendorA.address
            ),
            PROPOSAL_CID_A,
            { value: BID_BOND }
          )
      ).to.be.revertedWithCustomError(veriBid, "TenderAlreadyCancelled");

      // In a fresh tender, cancelTender MUST revert once Commit phase ends
      await veriBid
        .connect(adminBuyer)
        .createTender(TITLE, RKS_CID, MAX_BUDGET, BID_BOND, COMMIT_DURATION, REVEAL_DURATION);
      const t2 = await veriBid.getTender(2n);
      await time.increaseTo(t2.commitDeadline + 1n);

      await expect(
        veriBid.connect(adminBuyer).cancelTender(2n, "Terlambat batalkan")
      ).to.be.revertedWithCustomError(veriBid, "InvalidTenderPhase");
    });

    it("Should support paginated getTenders, reject direct coin transfers, and handle TransferFailed", async function () {
      const { veriBid, adminBuyer, vendorA, auditor } = await loadFixture(
        deployVeriBidFixture
      );

      // Create 3 tenders
      for (let i = 1; i <= 3; i++) {
        await veriBid
          .connect(adminBuyer)
          .createTender(
            `${TITLE} #${i}`,
            RKS_CID,
            MAX_BUDGET,
            BID_BOND,
            COMMIT_DURATION,
            REVEAL_DURATION
          );
      }

      const page1 = await veriBid.getTenders(0n, 2n);
      expect(page1.length).to.equal(2);
      expect(page1[0].id).to.equal(1n);
      expect(page1[1].id).to.equal(2n);

      const page2 = await veriBid.getTenders(2n, 5n);
      expect(page2.length).to.equal(1);
      expect(page2[0].id).to.equal(3n);

      const emptyPage = await veriBid.getTenders(10n, 5n);
      expect(emptyPage.length).to.equal(0);

      // Reject plain native coin transfer (receive) & invalid calldata (fallback)
      const contractAddr = await veriBid.getAddress();
      await expect(
        auditor.sendTransaction({ to: contractAddr, value: ethers.parseEther("1") })
      ).to.be.revertedWithCustomError(veriBid, "DirectTransferNotAllowed");

      await expect(
        auditor.sendTransaction({
          to: contractAddr,
          value: ethers.parseEther("1"),
          data: "0x12345678",
        })
      ).to.be.revertedWithCustomError(veriBid, "DirectTransferNotAllowed");

      // Test TransferFailed when a smart-contract vendor rejects incoming ETH refund
      const bidAmount = ethers.parseEther("75");
      const salt = ethers.id("revert-receiver");
      await veriBid
        .connect(vendorA)
        .commitBid(
          1n,
          await makeCommitment(veriBid, 1n, bidAmount, salt, vendorA.address),
          PROPOSAL_CID_A,
          { value: BID_BOND }
        );
      const t1 = await veriBid.getTender(1n);
      await time.increaseTo(t1.commitDeadline + 1n);
      await veriBid.connect(vendorA).revealBid(1n, bidAmount, salt);
      await time.increaseTo(t1.revealDeadline + 1n);

      // Replace vendorA code with bare EVM `PUSH1 0x00 PUSH1 0x00 REVERT` (0x60006000fd)
      // simulating a malicious/broken contract wallet failing on ETH receive
      await setCode(vendorA.address, "0x60006000fd");
      await expect(veriBid.connect(vendorA).withdrawBidBond(1n))
        .to.be.revertedWithCustomError(veriBid, "TransferFailed")
        .withArgs(vendorA.address, BID_BOND);
    });
  });
});
