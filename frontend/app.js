/**
 * VeriBid — Enterprise Sealed-Bid B2B Procurement DApp Frontend
 * Ethers.js v6 + MetaMask + Pinata IPFS REST API + Real-Time Event Audit Trail
 */

(function () {
  "use strict";

  // =========================================================================
  // CONSTANTS & NETWORK PROFILES
  // =========================================================================
  const NETWORK_PRESETS = {
    cointmu: {
      key: "cointmu",
      chainId: 1912,
      chainIdHex: "0x778",
      chainName: "CointMU Devnet (Local)",
      rpcUrls: ["http://127.0.0.1:8585"],
      nativeCurrency: { name: "CointMU", symbol: "CMU", decimals: 18 },
    },
    localhost: {
      key: "localhost",
      chainId: 31337,
      chainIdHex: "0x7a69",
      chainName: "Hardhat Localhost",
      rpcUrls: ["http://127.0.0.1:8545"],
      nativeCurrency: { name: "Hardhat ETH", symbol: "ETH", decimals: 18 },
    },
  };

  const PHASE_LABELS = [
    "Commit (Sealed)",
    "Reveal",
    "Awaiting Finalization",
    "Finalized",
    "Cancelled",
  ];

  const PHASE_CLASSES = [
    "phase-commit",
    "phase-reveal",
    "phase-awaiting",
    "phase-finalized",
    "phase-cancelled",
  ];

  const BOND_STATUS_LABELS = ["None", "Escrowed", "Refunded", "Slashed"];

  const PINATA_API_URL = "https://api.pinata.cloud/pinning/pinFileToIPFS";
  const IPFS_GATEWAY = "https://gateway.pinata.cloud/ipfs/";

  const STORAGE_KEYS = {
    CONTRACT_ADDRESS: "veribid_contract_address",
    TARGET_NETWORK: "veribid_target_network",
    PINATA_JWT: "veribid_pinata_jwt",
    OFFLINE_IPFS: "veribid_offline_ipfs",
    SECRET_PREFIX: "veribid_secret_v1",
  };

  // =========================================================================
  // APPLICATION STATE
  // =========================================================================
  const state = {
    provider: null,
    readProvider: null,
    signer: null,
    account: null,
    chainId: null,
    targetNetworkKey:
      localStorage.getItem(STORAGE_KEYS.TARGET_NETWORK) || "cointmu",
    contractAddress:
      localStorage.getItem(STORAGE_KEYS.CONTRACT_ADDRESS) || "",
    abi: null,
    contractRead: null,
    contractWrite: null,
    roles: {
      isAdmin: false,
      isBuyer: false,
      isVendor: false,
      isVendorRegistrar: false,
    },
    vendorCompanyName: "",
    tenders: [],
    selectedTenderId: null,
    selectedBidders: [],
    auditLogs: [],
    chainTimeOffset: 0,
    lastBlockTimestamp: 0,
    lastRenderedPhases: {},
    countdownTimerId: null,
    isRefreshing: false,
  };

  // =========================================================================
  // DOM ELEMENT CACHE
  // =========================================================================
  const el = {};

  function cacheDom() {
    const ids = [
      "toast-container",
      "network-badge",
      "network-dot",
      "network-label",
      "btn-switch-network",
      "role-badge",
      "btn-toggle-settings",
      "btn-connect-wallet",
      "wallet-connected-dot",
      "btn-connect-label",
      "wrong-network-banner",
      "current-chain-text",
      "target-chain-text",
      "btn-banner-switch",
      "settings-panel",
      "btn-close-settings",
      "select-target-network",
      "input-contract-address",
      "btn-save-config",
      "input-pinata-jwt",
      "chk-offline-ipfs",
      "kpi-wallet-address",
      "kpi-wallet-balance",
      "kpi-role-title",
      "kpi-role-subtitle",
      "kpi-total-tenders",
      "kpi-active-tenders",
      "kpi-escrow-balance",
      "panel-buyer",
      "panel-vendor",
      "vendor-company-banner",
      "vendor-selected-tender-title",
      "vendor-selected-tender-phase",
      "form-create-tender",
      "tender-title",
      "rks-file-input",
      "btn-upload-rks",
      "tender-rks-cid",
      "tender-max-budget",
      "tender-bid-bond",
      "tender-commit-duration",
      "tender-reveal-duration",
      "form-register-vendor",
      "vendor-reg-address",
      "vendor-reg-name",
      "form-commit-bid",
      "commit-tender-id",
      "commit-bid-amount",
      "commit-secret-salt",
      "btn-generate-salt",
      "preview-salt-bytes32",
      "preview-commitment-hash",
      "proposal-file-input",
      "btn-upload-proposal",
      "commit-proposal-cid",
      "chk-autosave-secret",
      "form-reveal-bid",
      "btn-load-saved-secret",
      "saved-secret-status",
      "chk-fraud-mode",
      "btn-tamper-price",
      "reveal-tender-id",
      "reveal-bid-amount",
      "reveal-secret-salt",
      "btn-withdraw-bond",
      "audit-calc-amount",
      "audit-calc-vendor",
      "audit-calc-salt",
      "audit-calc-tender-id",
      "audit-calc-result",
      "btn-refresh-data",
      "tender-list-container",
      "tender-inspector",
      "inspector-id",
      "inspector-title",
      "inspector-buyer",
      "inspector-phase-badge",
      "inspector-countdown",
      "inspector-timeline",
      "inspector-budget",
      "inspector-bond",
      "inspector-counts",
      "inspector-rks-link",
      "inspector-winner-box",
      "inspector-buyer-actions",
      "btn-finalize-tender",
      "btn-slash-all",
      "btn-cancel-tender",
      "inspector-bidders-body",
      "filter-audit-event",
      "filter-audit-tender",
      "audit-trail-body",
    ];
    for (const id of ids) {
      el[id] = document.getElementById(id);
    }
  }

  // =========================================================================
  // UTILITY HELPERS
  // =========================================================================
  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeCid(cid) {
    const trimmed = String(cid || "").trim();
    return /^[a-zA-Z0-9_-]+$/.test(trimmed) ? trimmed : "";
  }

  function shortAddr(addr) {
    if (!addr || addr === ethers.ZeroAddress) return "0x0000...0000";
    return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
  }

  function activeSymbol() {
    const preset = NETWORK_PRESETS[state.targetNetworkKey] || NETWORK_PRESETS.cointmu;
    if (state.chainId === 31337) return "ETH";
    if (state.chainId === 1912) return "CMU";
    return preset.nativeCurrency.symbol;
  }

  function formatCoin(weiValue) {
    try {
      const formatted = Number(ethers.formatEther(weiValue || 0n));
      const clean = Number.isInteger(formatted)
        ? formatted.toString()
        : formatted.toFixed(4).replace(/\.?0+$/, "");
      return `${clean} ${activeSymbol()}`;
    } catch {
      return `0 ${activeSymbol()}`;
    }
  }

  /**
   * Normalizes user salt input to bytes32:
   * - If already 0x + 64 hex chars -> used directly.
   * - Otherwise deterministically hashed with keccak256(utf8Bytes).
   */
  function normalizeSaltToBytes32(rawInput) {
    const trimmed = String(rawInput || "").trim();
    if (!trimmed) return null;
    if (/^0x[0-9a-fA-F]{64}$/.test(trimmed)) {
      return trimmed.toLowerCase();
    }
    return ethers.id(trimmed);
  }

  function computeLocalCommitment(tenderId, bidAmountEtherStr, rawSalt, vendorAddress) {
    if (!tenderId || !Number.isSafeInteger(Number(tenderId)) || Number(tenderId) < 1) return null;
    if (!bidAmountEtherStr || Number(bidAmountEtherStr) < 0) return null;
    const saltBytes32 = normalizeSaltToBytes32(rawSalt);
    if (
      !saltBytes32 ||
      !ethers.isAddress(vendorAddress) ||
      !ethers.isAddress(state.contractAddress)
    ) return null;
    try {
      const bidWei = ethers.parseEther(String(bidAmountEtherStr));
      const preset = NETWORK_PRESETS[state.targetNetworkKey] || NETWORK_PRESETS.cointmu;
      const commitmentTypehash = ethers.id(
        "VeriBidCommitment(uint256 version,uint256 chainId,address contractAddress,uint256 tenderId,address vendor,uint256 amount,bytes32 salt)"
      );
      const commitmentHash = ethers.keccak256(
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
            commitmentTypehash,
            1,
            preset.chainId,
            state.contractAddress,
            Number(tenderId),
            vendorAddress,
            bidWei,
            saltBytes32,
          ]
        )
      );
      return { bidWei, saltBytes32, commitmentHash };
    } catch {
      return null;
    }
  }

  function getChainNowSeconds() {
    const wallNow = Math.floor(Date.now() / 1000);
    // If local EVM block time was fast-forwarded (e.g., evm_increaseTime), honor offset.
    // Otherwise let local clock tick smoothly past lastBlockTimestamp during live demos.
    if (state.lastBlockTimestamp > wallNow + 5) {
      return wallNow + state.chainTimeOffset;
    }
    return Math.max(wallNow, state.lastBlockTimestamp);
  }

  function computeEffectivePhase(tender, nowSec) {
    if (tender.cancelled) return 4;
    if (tender.finalized) return 3;
    const commitDeadline = Number(tender.commitDeadline);
    const revealDeadline = Number(tender.revealDeadline);
    if (nowSec <= commitDeadline) return 0;
    if (nowSec <= revealDeadline) return 1;
    return 2;
  }

  function formatDurationRemaining(targetSec, nowSec) {
    const diff = Number(targetSec) - nowSec;
    if (diff <= 0) return "00:00";
    const hrs = Math.floor(diff / 3600);
    const mins = Math.floor((diff % 3600) / 60);
    const secs = diff % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function showToast(title, message, type = "info") {
    const styles = {
      success: "bg-emerald-900 text-emerald-50 border-emerald-600",
      error: "bg-rose-900 text-rose-50 border-rose-600",
      warning: "bg-amber-900 text-amber-50 border-amber-600",
      info: "bg-slate-900 text-slate-50 border-slate-700",
    };
    const toast = document.createElement("div");
    toast.className = `toast-item pointer-events-auto rounded-xl border p-3.5 shadow-lg text-xs ${
      styles[type] || styles.info
    }`;
    toast.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div>
          <p class="font-bold">${escapeHtml(title)}</p>
          <p class="opacity-90 mt-0.5 break-words">${escapeHtml(message)}</p>
        </div>
        <button type="button" class="opacity-70 hover:opacity-100 font-bold text-sm leading-none">&times;</button>
      </div>
    `;
    toast.querySelector("button").addEventListener("click", () => toast.remove());
    el["toast-container"].appendChild(toast);
    setTimeout(() => toast.remove(), 7000);
  }

  function decodeContractError(err) {
    if (!err) return "Terjadi kesalahan yang tidak diketahui.";
    if (err.code === "ACTION_REJECTED" || err.code === 4001) {
      return "Transaksi dibatalkan oleh pengguna di MetaMask.";
    }

    const candidates = [
      err.data,
      err?.info?.error?.data,
      err?.error?.data,
      err?.info?.data,
    ];
    const hexData = candidates.find(
      (d) => typeof d === "string" && d.startsWith("0x") && d.length >= 10
    );

    if (hexData && state.contractRead) {
      try {
        const parsed = state.contractRead.interface.parseError(hexData);
        if (parsed) {
          switch (parsed.name) {
            case "CommitmentMismatch":
              return `CommitmentMismatch: Hash tidak cocok! Harga penawaran atau Secret Salt berbeda dari komitmen awal (on-chain: ${shortAddr(
                parsed.args[0]
              )}, hasil hitung: ${shortAddr(parsed.args[1])}).`;
            case "BidExceedsMaxBudget":
              return `BidExceedsMaxBudget: Penawaran (${formatCoin(
                parsed.args[0]
              )}) melebihi pagu anggaran (${formatCoin(parsed.args[1])}).`;
            case "InvalidTenderPhase":
              return `InvalidTenderPhase: Operasi ditolak! Fase yang dibutuhkan: ${
                PHASE_LABELS[Number(parsed.args[1])] || parsed.args[1]
              }, fase aktual: ${
                PHASE_LABELS[Number(parsed.args[2])] || parsed.args[2]
              }.`;
            case "UnauthorizedBuyer":
              return `UnauthorizedBuyer: Alamat ${shortAddr(
                parsed.args[1]
              )} bukan pemilik tender #${parsed.args[0]}.`;
            case "BuyerCannotBid":
              return `BuyerCannotBid: Akun Enterprise Buyer tidak diizinkan menawar di tender mana pun.`;
            case "ConflictingRoles":
              return `ConflictingRoles: Akun tidak dapat memiliki role Buyer dan Vendor sekaligus.`;
            case "VendorNotRegistered":
              return `VendorNotRegistered: Alamat wallet Anda belum memiliki VENDOR_ROLE (belum didaftarkan registrar KYB).`;
            case "IncorrectBidBond":
              return `IncorrectBidBond: Nilai Bid Bond harus tepat ${formatCoin(
                parsed.args[0]
              )} (dikirim: ${formatCoin(parsed.args[1])}).`;
            case "AlreadyCommitted":
              return `AlreadyCommitted: Vendor ini sudah mengirim penawaran tertutup untuk Tender #${parsed.args[0]}.`;
            case "BidAlreadyRevealed":
              return `BidAlreadyRevealed: Penawaran untuk Tender #${parsed.args[0]} sudah dibuka sebelumnya.`;
            case "BidNotRevealed":
              return `BidNotRevealed: Penarikan Bid Bond ditolak karena vendor tidak melakukan Reveal tepat waktu.`;
            case "BondAlreadyResolved":
              return `BondAlreadyResolved: Bid Bond vendor pada tender ini sudah ditarik atau di-slash.`;
            case "CannotSlashRevealedBid":
              return `CannotSlashRevealedBid: Tidak dapat men-slash vendor yang jujur melakukan Reveal.`;
            case "NothingToSlash":
              return `NothingToSlash: Tidak ada vendor mangkir yang tersisa untuk di-slash pada tender ini.`;
            case "ZeroBidAmount":
              return `ZeroBidAmount: Nominal penawaran tidak boleh 0.`;
            case "AccessControlUnauthorizedAccount":
              return `Akses Ditolak (RBAC): Akun tidak memiliki role yang dibutuhkan untuk mengeksekusi fungsi ini.`;
            default:
              return `Smart Contract Revert (${parsed.name})`;
          }
        }
      } catch {
        // Fallback to standard message below
      }
    }

    return err?.shortMessage || err?.reason || err?.message || "Eksekusi transaksi gagal.";
  }

  // =========================================================================
  // SECRET LOCALSTORAGE MANAGEMENT
  // =========================================================================
  function buildSecretStorageKey(tenderId, vendorAddr) {
    const cid = state.chainId || 0;
    const cAddr = (state.contractAddress || "").toLowerCase();
    return `${STORAGE_KEYS.SECRET_PREFIX}:${cid}:${cAddr}:${tenderId}:${(
      vendorAddr || ""
    ).toLowerCase()}`;
  }

  function saveSecretLocally(tenderId, payload) {
    if (!state.account) return;
    const key = buildSecretStorageKey(tenderId, state.account);
    localStorage.setItem(key, JSON.stringify(payload));
  }

  function loadSecretLocally(tenderId) {
    if (!state.account) return null;
    const key = buildSecretStorageKey(tenderId, state.account);
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  // =========================================================================
  // ABI & INITIALIZATION
  // =========================================================================
  async function loadContractDeploymentArtifact() {
    try {
      const resp = await fetch("./abi/VeriBidProcurement.json", { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      state.abi = json.abi;
      if (!state.contractAddress && json.address) {
        state.contractAddress = json.address;
      }
      if (json.chainId === 31337 && !localStorage.getItem(STORAGE_KEYS.TARGET_NETWORK)) {
        state.targetNetworkKey = "localhost";
      }
      el["input-contract-address"].value = state.contractAddress;
      el["select-target-network"].value = state.targetNetworkKey;
    } catch (err) {
      showToast(
        "ABI Kontrak Belum Ditemukan",
        "Jalankan `deploy.js` terlebih dahulu agar `frontend/abi/VeriBidProcurement.json` tersedia.",
        "warning"
      );
    }
  }

  async function initProviders() {
    const preset = NETWORK_PRESETS[state.targetNetworkKey] || NETWORK_PRESETS.cointmu;
    el["target-chain-text"].textContent = `${preset.chainName} (${preset.chainId})`;

    if (window.ethereum) {
      state.provider = new ethers.BrowserProvider(window.ethereum);
      try {
        const net = await state.provider.getNetwork();
        state.chainId = Number(net.chainId);
      } catch {
        state.chainId = null;
      }
    }

    // Read-only RPC fallback so Public Auditor view works even before MetaMask connects
    try {
      state.readProvider = new ethers.JsonRpcProvider(preset.rpcUrls[0]);
    } catch {
      state.readProvider = state.provider;
    }

    setupContractInstances();
  }

  function setupContractInstances() {
    state.contractRead = null;
    state.contractWrite = null;

    if (!state.abi || !ethers.isAddress(state.contractAddress)) {
      return;
    }

    const preset = NETWORK_PRESETS[state.targetNetworkKey] || NETWORK_PRESETS.cointmu;
    const isTargetChain = state.provider && state.chainId === preset.chainId;
    const activeReadProvider = isTargetChain ? state.provider : state.readProvider || state.provider;

    if (activeReadProvider) {
      state.contractRead = new ethers.Contract(
        state.contractAddress,
        state.abi,
        activeReadProvider
      );
    }

    if (state.signer && isTargetChain) {
      state.contractWrite = new ethers.Contract(
        state.contractAddress,
        state.abi,
        state.signer
      );
    }
  }

  // =========================================================================
  // METAMASK CONNECTION & NETWORK SWITCHING
  // =========================================================================
  async function connectMetaMask() {
    if (!window.ethereum) {
      showToast(
        "MetaMask Tidak Terdeteksi",
        "Silakan pasang ekstensi browser MetaMask terlebih dahulu.",
        "error"
      );
      return;
    }

    try {
      state.provider = new ethers.BrowserProvider(window.ethereum);
      await state.provider.send("eth_requestAccounts", []);
      state.signer = await state.provider.getSigner();
      state.account = await state.signer.getAddress();
      const net = await state.provider.getNetwork();
      state.chainId = Number(net.chainId);

      setupContractInstances();
      updateNetworkAndWalletUI();
      await refreshAllData();
      showToast("Wallet Terhubung", `Aktif sebagai ${shortAddr(state.account)}`, "success");
    } catch (err) {
      showToast("Gagal Koneksi Wallet", decodeContractError(err), "error");
    }
  }

  async function syncSilentConnection() {
    if (!window.ethereum) return;
    try {
      state.provider = new ethers.BrowserProvider(window.ethereum);
      const accounts = await state.provider.send("eth_accounts", []);
      const net = await state.provider.getNetwork();
      state.chainId = Number(net.chainId);

      if (accounts && accounts.length > 0) {
        state.signer = await state.provider.getSigner();
        state.account = await state.signer.getAddress();
      } else {
        state.signer = null;
        state.account = null;
      }
      setupContractInstances();
      updateNetworkAndWalletUI();
    } catch {
      // Ignore silent check errors
    }
  }

  async function switchToTargetNetwork() {
    if (!window.ethereum) return;
    const preset = NETWORK_PRESETS[state.targetNetworkKey] || NETWORK_PRESETS.cointmu;

    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: preset.chainIdHex }],
      });
    } catch (switchErr) {
      // 4902 = Chain not yet added to MetaMask -> add automatically
      if (switchErr.code === 4902) {
        try {
          await window.ethereum.request({
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: preset.chainIdHex,
                chainName: preset.chainName,
                rpcUrls: preset.rpcUrls,
                nativeCurrency: preset.nativeCurrency,
              },
            ],
          });
        } catch (addErr) {
          showToast("Gagal Menambah Jaringan", decodeContractError(addErr), "error");
        }
      } else {
        showToast("Gagal Pindah Jaringan", decodeContractError(switchErr), "error");
      }
    }
  }

  async function updateNetworkAndWalletUI() {
    const preset = NETWORK_PRESETS[state.targetNetworkKey] || NETWORK_PRESETS.cointmu;
    const isConnected = Boolean(state.account);
    const isCorrectChain = state.chainId === preset.chainId;

    el["target-chain-text"].textContent = `${preset.chainName} (${preset.chainId})`;

    if (state.chainId !== null) {
      el["network-badge"].classList.remove("hidden");
      el["network-badge"].classList.add("flex");
      el["current-chain-text"].textContent = String(state.chainId);

      if (isCorrectChain) {
        el["network-dot"].className = "w-2 h-2 rounded-full bg-emerald-400";
        el["network-label"].textContent = `${preset.chainName} (${state.chainId})`;
        el["btn-switch-network"].classList.add("hidden");
        el["wrong-network-banner"].classList.add("hidden");
      } else {
        el["network-dot"].className = "w-2 h-2 rounded-full bg-amber-400";
        el["network-label"].textContent = `Wrong Chain (${state.chainId})`;
        el["btn-switch-network"].classList.remove("hidden");
        el["btn-switch-network"].classList.add("inline-flex");
        el["wrong-network-banner"].classList.remove("hidden");
      }
    }

    if (isConnected) {
      el["wallet-connected-dot"].classList.remove("hidden");
      el["btn-connect-label"].textContent = shortAddr(state.account);
      el["kpi-wallet-address"].textContent = state.account;

      try {
        const bal = await state.provider.getBalance(state.account);
        el["kpi-wallet-balance"].textContent = formatCoin(bal);
      } catch {
        el["kpi-wallet-balance"].textContent = "-";
      }
    } else {
      el["wallet-connected-dot"].classList.add("hidden");
      el["btn-connect-label"].textContent = "Connect MetaMask";
      el["kpi-wallet-address"].textContent = "Belum Terhubung";
      el["kpi-wallet-balance"].textContent = `0.0000 ${activeSymbol()}`;
    }

    updateLiveCommitmentPreview();
  }

  // =========================================================================
  // ROLE DETECTION & UI ADAPTATION
  // =========================================================================
  async function refreshRoles() {
    state.roles = {
      isAdmin: false,
      isBuyer: false,
      isVendor: false,
      isVendorRegistrar: false,
    };
    state.vendorCompanyName = "";

    if (state.contractRead && state.account) {
      try {
        const [isAdmin, isBuyer, isVendor] = await state.contractRead.getRoleStatus(
          state.account
        );
        const isVendorRegistrar = await state.contractRead.hasRole(
          await state.contractRead.VENDOR_REGISTRAR_ROLE(),
          state.account
        );
        state.roles = { isAdmin, isBuyer, isVendor, isVendorRegistrar };
        if (isVendor) {
          state.vendorCompanyName = await state.contractRead.vendorCompanyNames(
            state.account
          );
        }
      } catch {
        // Contract might not be deployed on current chain yet
      }
    }

    const { isAdmin, isBuyer, isVendor, isVendorRegistrar } = state.roles;

    if (isBuyer || isAdmin || isVendorRegistrar) {
      el["panel-buyer"].classList.remove("hidden");
    } else {
      el["panel-buyer"].classList.add("hidden");
    }
    el["form-create-tender"].classList.toggle("hidden", !isBuyer);
    el["form-register-vendor"].classList.toggle("hidden", !isVendorRegistrar);

    if (isVendor) {
      el["panel-vendor"].classList.remove("hidden");
      el["vendor-company-banner"].textContent = state.vendorCompanyName
        ? `Entitas: ${state.vendorCompanyName}`
        : "Vendor Terverifikasi KYB";
    } else {
      el["panel-vendor"].classList.add("hidden");
    }

    // Update Role Badge & KPI
    if (isVendorRegistrar) {
      el["role-badge"].textContent = "Role: KYB Vendor Registrar";
      el["role-badge"].className =
        "hidden sm:inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-semibold bg-violet-500/20 text-violet-200 border border-violet-400/40";
      el["kpi-role-title"].textContent = "KYB Vendor Registrar";
      el["kpi-role-subtitle"].textContent = "Registrasi vendor independen";
    } else if (isBuyer && isVendor) {
      el["role-badge"].textContent = "Role: Buyer & Vendor";
      el["role-badge"].className =
        "hidden sm:inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-500/20 text-indigo-200 border border-indigo-400/40";
      el["kpi-role-title"].textContent = "Buyer + Vendor";
      el["kpi-role-subtitle"].textContent = "Otorisasi ganda aktif (terhalang menawar di tender sendiri)";
    } else if (isBuyer) {
      el["role-badge"].textContent = "Role: Enterprise Buyer";
      el["role-badge"].className =
        "hidden sm:inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-500/20 text-indigo-200 border border-indigo-400/40";
      el["kpi-role-title"].textContent = "Enterprise Buyer";
      el["kpi-role-subtitle"].textContent = "Pembuat Tender & Finalisasi";
    } else if (isVendor) {
      el["role-badge"].textContent = "Role: Registered Vendor";
      el["role-badge"].className =
        "hidden sm:inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40";
      el["kpi-role-title"].textContent = "Registered Vendor";
      el["kpi-role-subtitle"].textContent =
        state.vendorCompanyName || "Peserta Terverifikasi KYB";
    } else {
      el["role-badge"].textContent = "Role: Public Auditor";
      el["role-badge"].className =
        "hidden sm:inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/40";
      el["kpi-role-title"].textContent = "Public Auditor";
      el["kpi-role-subtitle"].textContent = "Inspeksi Transparan & Verifikasi Hash";
    }
  }

  // =========================================================================
  // PINATA IPFS UPLOAD (WITH OPTIONAL OFFLINE DEMO FALLBACK)
  // =========================================================================
  async function uploadPdfToIpfs(fileInputEl, targetCidInputEl, docLabel) {
    const file = fileInputEl.files && fileInputEl.files[0];
    if (!file) {
      showToast("Pilih File PDF", `Silakan pilih file PDF ${docLabel} terlebih dahulu.`, "warning");
      return;
    }

    const offlineMode = el["chk-offline-ipfs"].checked;
    const jwt = (el["input-pinata-jwt"].value || "").trim();

    if (!offlineMode && !jwt) {
      showToast(
        "Pinata JWT Diperlukan",
        "Masukkan Pinata JWT pada menu Pengaturan (ikon gerigi) atau aktifkan mode 'Offline CID' untuk simulasi lokal.",
        "warning"
      );
      el["settings-panel"].classList.remove("hidden");
      return;
    }

    if (offlineMode) {
      const buffer = await file.arrayBuffer();
      const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
      const hex = Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      const mockCid = `bafybeidemo${hex.slice(0, 44)}`;
      targetCidInputEl.value = mockCid;
      showToast(
        "CID Simulasi Lokal Dihasilkan",
        `${docLabel}: ${mockCid}`,
        "info"
      );
      return;
    }

    try {
      showToast("Mengunggah ke IPFS...", `Mengirim ${file.name} ke Pinata...`, "info");
      const formData = new FormData();
      formData.append("file", file);
      formData.append(
        "pinataMetadata",
        JSON.stringify({ name: `VeriBid-${docLabel}-${Date.now()}-${file.name}` })
      );

      const response = await fetch(PINATA_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${jwt}`,
        },
        body: formData,
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Pinata HTTP ${response.status}: ${errText}`);
      }

      const result = await response.json();
      targetCidInputEl.value = result.IpfsHash;
      showToast(
        "Berhasil Pin ke IPFS",
        `${docLabel} berhasil diunggah. CID: ${result.IpfsHash}`,
        "success"
      );
    } catch (err) {
      showToast("Gagal Upload IPFS Pinata", err.message, "error");
    }
  }

  // =========================================================================
  // DATA FETCHING (TENDERS, ESCROW, AUDIT LOGS)
  // =========================================================================
  async function refreshAllData() {
    if (state.isRefreshing) return;
    state.isRefreshing = true;

    try {
      await updateNetworkAndWalletUI();
      await refreshRoles();

      if (!state.contractRead) {
        renderEmptyState();
        return;
      }

      // Sync chain timestamp
      try {
        const runner = state.contractRead.runner;
        const prov = runner && runner.provider ? runner.provider : state.provider;
        if (prov) {
          const latestBlock = await prov.getBlock("latest");
          if (latestBlock) {
            state.lastBlockTimestamp = Number(latestBlock.timestamp);
            state.chainTimeOffset =
              state.lastBlockTimestamp - Math.floor(Date.now() / 1000);
          }
          const contractBal = await prov.getBalance(state.contractAddress);
          el["kpi-escrow-balance"].textContent = formatCoin(contractBal);
        }
      } catch {
        // Non-fatal if block fetch fails temporarily
      }

      const count = Number(await state.contractRead.tenderCount());
      el["kpi-total-tenders"].textContent = String(count);

      if (count > 0) {
        const rawTenders = await state.contractRead.getTenders(0, count);
        // Sort newest first for corporate dashboard UX
        state.tenders = Array.from(rawTenders).reverse();
        if (!state.selectedTenderId && state.tenders.length > 0) {
          state.selectedTenderId = Number(state.tenders[0].id);
        }
      } else {
        state.tenders = [];
        state.selectedTenderId = null;
      }

      renderTenderList();
      await renderTenderInspector();
      await fetchAuditLogs();
      startCountdownLoop();
    } catch (err) {
      showToast("Gagal Memuat Data Kontrak", decodeContractError(err), "error");
    } finally {
      state.isRefreshing = false;
    }
  }

  function renderEmptyState() {
    el["kpi-total-tenders"].textContent = "0";
    el["kpi-active-tenders"].textContent = "0 Tender Berjalan";
    el["kpi-escrow-balance"].textContent = `0.00 ${activeSymbol()}`;
    el["tender-list-container"].innerHTML = `
      <div class="p-8 text-center text-sm text-slate-500">
        Kontrak belum terhubung. Pastikan alamat kontrak benar pada menu Pengaturan dan jaringan RPC lokal aktif.
      </div>
    `;
    el["tender-inspector"].classList.add("hidden");
  }

  // =========================================================================
  // RENDERING: TENDER LIST & INSPECTOR
  // =========================================================================
  function renderTenderList() {
    if (!state.tenders.length) {
      el["kpi-active-tenders"].textContent = "0 Tender Berjalan";
      el["tender-list-container"].innerHTML = `
        <div class="p-8 text-center text-sm text-slate-500">
          Belum ada paket tender yang diterbitkan. Enterprise Buyer dapat membuat tender pertama melalui panel sebelah kiri.
        </div>
      `;
      return;
    }

    const nowSec = getChainNowSeconds();
    let activeCount = 0;

    const html = state.tenders
      .map((t) => {
        const tid = Number(t.id);
        const phase = computeEffectivePhase(t, nowSec);
        if (phase === 0 || phase === 1) activeCount++;

        const isSelected = tid === state.selectedTenderId;
        const targetDeadline =
          phase === 0 ? t.commitDeadline : phase === 1 ? t.revealDeadline : 0;
        const countdownStr =
          phase <= 1 ? formatDurationRemaining(targetDeadline, nowSec) : "Selesai";

        return `
          <div
            data-tender-id="${tid}"
            tabindex="0"
            role="button"
            aria-pressed="${isSelected ? "true" : "false"}"
            class="tender-card px-5 py-4 cursor-pointer ${isSelected ? "is-selected" : ""}"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="text-xs font-mono font-bold text-indigo-700">#${tid}</span>
                  <h3 class="text-sm font-bold text-slate-900 truncate">${escapeHtml(
                    t.title
                  )}</h3>
                </div>
                <div class="mt-1.5 flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                  <span>Pagu: <strong class="text-slate-800 font-mono">${escapeHtml(
                    formatCoin(t.maxBudget)
                  )}</strong></span>
                  <span>Bond: <strong class="text-slate-800 font-mono">${escapeHtml(
                    formatCoin(t.bidBond)
                  )}</strong></span>
                  <span>Peserta: <strong class="text-slate-800">${t.totalBids}</strong> (${t.revealedCount} reveal)</span>
                </div>
              </div>
              <div class="text-right shrink-0">
                <span class="phase-badge ${PHASE_CLASSES[phase]}" data-card-phase="${tid}">
                  ${PHASE_LABELS[phase]}
                </span>
                <p class="text-xs font-mono font-bold text-slate-700 mt-1" data-card-timer="${tid}">
                  ${phase <= 1 ? `⏳ ${countdownStr}` : countdownStr}
                </p>
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    el["kpi-active-tenders"].textContent = `${activeCount} Tender Berjalan`;
    el["tender-list-container"].innerHTML = html;

    // Bind click events
    el["tender-list-container"].querySelectorAll("[data-tender-id]").forEach((card) => {
      const select = async () => {
        state.selectedTenderId = Number(card.getAttribute("data-tender-id"));
        renderTenderList();
        // the list is re-rendered, so give keyboard focus back to the chosen card
        el["tender-list-container"]
          .querySelector(`[data-tender-id="${state.selectedTenderId}"]`)
          ?.focus();
        await renderTenderInspector();
      };
      card.addEventListener("click", select);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select();
        }
      });
    });
  }

  async function renderTenderInspector() {
    const tender = state.tenders.find(
      (t) => Number(t.id) === state.selectedTenderId
    );
    if (!tender) {
      el["tender-inspector"].classList.add("hidden");
      return;
    }

    const tid = Number(tender.id);
    const nowSec = getChainNowSeconds();
    const phase = computeEffectivePhase(tender, nowSec);
    state.lastRenderedPhases[tid] = phase;

    el["tender-inspector"].classList.remove("hidden");
    el["inspector-id"].textContent = `#${tid}`;
    el["inspector-title"].textContent = tender.title;
    el["inspector-buyer"].textContent = `Buyer: ${tender.buyer}`;
    el["inspector-budget"].textContent = formatCoin(tender.maxBudget);
    el["inspector-bond"].textContent = formatCoin(tender.bidBond);
    el["inspector-counts"].textContent = `${tender.totalBids} Commit / ${tender.revealedCount} Reveal`;

    const safeCid = sanitizeCid(tender.rksIpfsCid);
    if (safeCid) {
      el["inspector-rks-link"].href = `${IPFS_GATEWAY}${safeCid}`;
      el["inspector-rks-link"].textContent = `${safeCid.slice(0, 14)}... ↗`;
    } else {
      el["inspector-rks-link"].href = "#";
      el["inspector-rks-link"].textContent = "CID Invalid";
    }

    // Sync Vendor quick fields
    el["vendor-selected-tender-title"].textContent = `#${tid} — ${tender.title}`;
    el["vendor-selected-tender-phase"].textContent = PHASE_LABELS[phase];
    el["vendor-selected-tender-phase"].className = `phase-badge ${PHASE_CLASSES[phase]}`;
    el["commit-tender-id"].value = tid;
    el["reveal-tender-id"].value = tid;
    updateSavedSecretBanner(tid);

    updateInspectorPhaseHeader(tender, phase, nowSec);

    // Winner banner
    const winnerBox = el["inspector-winner-box"];
    if (tender.cancelled) {
      winnerBox.className = "rounded-lg p-3.5 border text-xs bg-rose-50 border-rose-200 text-rose-900";
      winnerBox.innerHTML = `<strong>Tender Dibatalkan:</strong> Seluruh vendor yang telah melakukan commit berhak menarik kembali Bid Bond mereka secara instan.`;
      winnerBox.classList.remove("hidden");
    } else if (tender.winningVendor !== ethers.ZeroAddress) {
      const label = tender.finalized ? "Pemenang Resmi Ditetapkan" : "Kandidat Pemenang Terendah Sementara";
      winnerBox.className = "rounded-lg p-3.5 border text-xs bg-emerald-50 border-emerald-200 text-emerald-900";
      winnerBox.innerHTML = `
        <strong>${label}:</strong>
        <span class="font-mono font-bold">${escapeHtml(tender.winningVendor)}</span>
        dengan penawaran valid terendah <strong class="font-mono">${escapeHtml(
          formatCoin(tender.lowestValidBid)
        )}</strong>.
      `;
      winnerBox.classList.remove("hidden");
    } else if (phase >= 2) {
      winnerBox.className = "rounded-lg p-3.5 border text-xs bg-slate-50 border-slate-200 text-slate-700";
      winnerBox.innerHTML = `Belum ada penawaran valid yang di-reveal pada tender ini.`;
      winnerBox.classList.remove("hidden");
    } else {
      winnerBox.classList.add("hidden");
    }

    // Buyer contextual controls
    const isOwnerBuyer =
      state.account &&
      tender.buyer.toLowerCase() === state.account.toLowerCase();

    if (isOwnerBuyer && !tender.cancelled) {
      el["inspector-buyer-actions"].classList.remove("hidden");
      el["btn-finalize-tender"].classList.toggle("hidden", !(phase === 2 && !tender.finalized));
      el["btn-slash-all"].classList.toggle("hidden", phase < 2);
      el["btn-cancel-tender"].classList.toggle("hidden", phase !== 0);
    } else {
      el["inspector-buyer-actions"].classList.add("hidden");
    }

    // Fetch & render bidder breakdown
    await loadAndRenderBidders(tender, phase, isOwnerBuyer);
  }

  function updateInspectorPhaseHeader(tender, phase, nowSec) {
    el["inspector-phase-badge"].textContent = PHASE_LABELS[phase];
    el["inspector-phase-badge"].className = `phase-badge ${PHASE_CLASSES[phase]}`;

    if (phase === 0) {
      el["inspector-countdown"].textContent = `Tutup Commit: ${formatDurationRemaining(
        tender.commitDeadline,
        nowSec
      )}`;
    } else if (phase === 1) {
      el["inspector-countdown"].textContent = `Tutup Reveal: ${formatDurationRemaining(
        tender.revealDeadline,
        nowSec
      )}`;
    } else {
      el["inspector-countdown"].textContent = PHASE_LABELS[phase];
    }

    // Update 4-step timeline visual
    el["inspector-timeline"].querySelectorAll(".timeline-step").forEach((stepEl) => {
      const stepIdx = Number(stepEl.getAttribute("data-step"));
      stepEl.classList.remove("is-done", "is-active", "is-cancelled");
      if (phase === 4) {
        stepEl.classList.add("is-cancelled");
      } else if (stepIdx < phase) {
        stepEl.classList.add("is-done");
      } else if (stepIdx === phase) {
        stepEl.classList.add("is-active");
      }
    });
  }

  async function loadAndRenderBidders(tender, phase, isOwnerBuyer) {
    const tbody = el["inspector-bidders-body"];
    try {
      const bidderAddresses = await state.contractRead.getTenderBidders(tender.id);
      if (!bidderAddresses.length) {
        tbody.innerHTML = `
          <tr>
            <td colspan="5" class="px-3 py-4 text-center text-slate-400">
              Belum ada vendor yang mengirim komitmen penawaran.
            </td>
          </tr>
        `;
        return;
      }

      const rows = await Promise.all(
        bidderAddresses.map(async (addr) => {
          const [bid, company] = await Promise.all([
            state.contractRead.getBid(tender.id, addr),
            state.contractRead.vendorCompanyNames(addr),
          ]);
          return { addr, bid, company };
        })
      );

      tbody.innerHTML = rows
        .map(({ addr, bid, company }) => {
          const safePropCid = sanitizeCid(bid.proposalIpfsCid);
          const propLink = safePropCid
            ? `<a href="${IPFS_GATEWAY}${safePropCid}" target="_blank" rel="noopener noreferrer" class="font-mono text-indigo-600 hover:underline">${safePropCid.slice(
                0,
                10
              )}... ↗</a>`
            : `<span class="text-slate-400">-</span>`;

          const priceDisplay = bid.revealed
            ? `<span class="font-mono font-bold text-emerald-700">${escapeHtml(
                formatCoin(bid.revealedAmount)
              )}</span>`
            : `<span class="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px]">🔒 TERSEGEL (${shortAddr(
                bid.commitmentHash
              )})</span>`;

          const bondIdx = Number(bid.bondStatus);
          const bondColors = [
            "bg-slate-100 text-slate-600",
            "bg-blue-50 text-blue-700",
            "bg-emerald-50 text-emerald-700",
            "bg-rose-50 text-rose-700",
          ];
          const bondBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-bold ${
            bondColors[bondIdx] || bondColors[0]
          }">${BOND_STATUS_LABELS[bondIdx] || "Unknown"}</span>`;

          let actionHtml = `<span class="text-slate-400">-</span>`;
          if (isOwnerBuyer && phase >= 2 && !tender.cancelled && !bid.revealed && !bid.bondResolved) {
            actionHtml = `<button type="button" data-slash-vendor="${escapeHtml(
              addr
            )}" class="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition">Slash</button>`;
          } else if (
            state.account &&
            addr.toLowerCase() === state.account.toLowerCase() &&
            !bid.bondResolved &&
            (tender.cancelled || (phase >= 2 && bid.revealed))
          ) {
            actionHtml = `<button type="button" data-withdraw-self="${Number(
              tender.id
            )}" class="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold transition">Withdraw</button>`;
          }

          return `
            <tr>
              <td class="px-4 py-3">
                <div class="font-semibold text-slate-800">${escapeHtml(
                  company || "Registered Vendor"
                )}</div>
                <div class="font-mono text-[11px] text-slate-500">${escapeHtml(
                  shortAddr(addr)
                )}</div>
              </td>
              <td class="px-4 py-3">${propLink}</td>
              <td class="px-4 py-3">${priceDisplay}</td>
              <td class="px-4 py-3">${bondBadge}</td>
              <td class="px-4 py-3 text-right">${actionHtml}</td>
            </tr>
          `;
        })
        .join("");

      tbody.querySelectorAll("[data-slash-vendor]").forEach((btn) => {
        btn.addEventListener("click", () =>
          handleSlashSingle(tender.id, btn.getAttribute("data-slash-vendor"))
        );
      });
      tbody.querySelectorAll("[data-withdraw-self]").forEach((btn) => {
        btn.addEventListener("click", () =>
          handleWithdrawBidBond(Number(btn.getAttribute("data-withdraw-self")))
        );
      });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="5" class="px-3 py-4 text-center text-rose-600">${escapeHtml(
        decodeContractError(err)
      )}</td></tr>`;
    }
  }

  // =========================================================================
  // REAL-TIME COUNTDOWN LOOP
  // =========================================================================
  function startCountdownLoop() {
    if (state.countdownTimerId) {
      clearInterval(state.countdownTimerId);
    }

    state.countdownTimerId = setInterval(() => {
      if (!state.tenders.length) return;
      const nowSec = getChainNowSeconds();

      for (const t of state.tenders) {
        const tid = Number(t.id);
        const phase = computeEffectivePhase(t, nowSec);

        const badgeEl = document.querySelector(`[data-card-phase="${tid}"]`);
        const timerEl = document.querySelector(`[data-card-timer="${tid}"]`);

        if (badgeEl) {
          badgeEl.textContent = PHASE_LABELS[phase];
          badgeEl.className = `phase-badge ${PHASE_CLASSES[phase]}`;
        }

        if (timerEl) {
          if (phase === 0) {
            timerEl.textContent = `⏳ ${formatDurationRemaining(t.commitDeadline, nowSec)}`;
          } else if (phase === 1) {
            timerEl.textContent = `⏳ ${formatDurationRemaining(t.revealDeadline, nowSec)}`;
          } else {
            timerEl.textContent = PHASE_LABELS[phase];
          }
        }

        if (tid === state.selectedTenderId) {
          if (state.lastRenderedPhases[tid] !== undefined && state.lastRenderedPhases[tid] !== phase) {
            state.lastRenderedPhases[tid] = phase;
            renderTenderInspector();
          } else {
            updateInspectorPhaseHeader(t, phase, nowSec);
          }
        }
      }
    }, 1000);
  }

  // =========================================================================
  // LIVE AUDIT TRAIL (SMART CONTRACT EVENTS)
  // =========================================================================
  async function fetchAuditLogs() {
    if (!state.contractRead) return;

    const eventSpecs = [
      { name: "TenderCreated", color: "bg-indigo-100 text-indigo-800" },
      { name: "BidCommitted", color: "bg-blue-100 text-blue-800" },
      { name: "BidRevealed", color: "bg-amber-100 text-amber-800" },
      { name: "TenderFinalized", color: "bg-emerald-100 text-emerald-800" },
      { name: "BidBondRefunded", color: "bg-teal-100 text-teal-800" },
      { name: "BidBondSlashed", color: "bg-rose-100 text-rose-800" },
      { name: "TenderCancelled", color: "bg-red-100 text-red-800" },
      { name: "VendorRegistered", color: "bg-slate-200 text-slate-800" },
    ];

    try {
      const logsArrays = await Promise.all(
        eventSpecs.map(async (spec) => {
          const filter = state.contractRead.filters[spec.name]();
          const events = await state.contractRead.queryFilter(filter, 0, "latest");
          return events.map((ev) => ({ spec, ev }));
        })
      );

      const merged = logsArrays.flat().sort((a, b) => {
        if (b.ev.blockNumber !== a.ev.blockNumber) {
          return b.ev.blockNumber - a.ev.blockNumber;
        }
        return (b.ev.index ?? 0) - (a.ev.index ?? 0);
      });

      state.auditLogs = merged;
      renderAuditLogs();
    } catch (err) {
      el["audit-trail-body"].innerHTML = `
        <tr>
          <td colspan="6" class="px-4 py-6 text-center text-rose-600">
            Gagal membaca event log: ${escapeHtml(decodeContractError(err))}
          </td>
        </tr>
      `;
    }
  }

  function formatEventRow(spec, ev) {
    const args = ev.args || {};
    let tenderId = "-";
    let actor = "-";
    let summary = "";

    switch (spec.name) {
      case "TenderCreated":
        tenderId = `#${args.tenderId}`;
        actor = args.buyer;
        summary = `${args.title} | Pagu: ${formatCoin(args.maxBudget)} | Bond: ${formatCoin(
          args.bidBond
        )}`;
        break;
      case "BidCommitted":
        tenderId = `#${args.tenderId}`;
        actor = args.vendor;
        summary = `Urutan #${args.bidOrder} | Hash: ${shortAddr(
          args.commitmentHash
        )} | Bond: ${formatCoin(args.bidBondDeposited)}`;
        break;
      case "BidRevealed":
        tenderId = `#${args.tenderId}`;
        actor = args.vendor;
        summary = `Harga: ${formatCoin(args.bidAmount)} ${
          args.isCurrentLowest ? "★ Terendah Baru" : ""
        }`;
        break;
      case "TenderFinalized":
        tenderId = `#${args.tenderId}`;
        actor = args.winningVendor;
        summary =
          args.winningVendor === ethers.ZeroAddress
            ? "Selesai tanpa penawaran valid"
            : `Pemenang: ${shortAddr(args.winningVendor)} | Nilai: ${formatCoin(
                args.winningBidAmount
              )}`;
        break;
      case "BidBondRefunded":
        tenderId = `#${args.tenderId}`;
        actor = args.vendor;
        summary = `Refund Bid Bond: ${formatCoin(args.amount)}`;
        break;
      case "BidBondSlashed":
        tenderId = `#${args.tenderId}`;
        actor = args.vendor;
        summary = `Slashed ${formatCoin(args.amount)} ke Buyer ${shortAddr(args.recipient)}`;
        break;
      case "TenderCancelled":
        tenderId = `#${args.tenderId}`;
        actor = args.buyer;
        summary = `Alasan: ${args.reason}`;
        break;
      case "VendorRegistered":
        tenderId = "-";
        actor = args.vendor;
        summary = `KYB Verified: ${args.companyName}`;
        break;
      default:
        summary = "-";
    }

    return { tenderId, actor, summary };
  }

  function renderAuditLogs() {
    const eventFilter = el["filter-audit-event"].value;
    const tenderFilter = (el["filter-audit-tender"].value || "").trim();

    const filtered = state.auditLogs.filter(({ spec, ev }) => {
      if (eventFilter !== "ALL" && spec.name !== eventFilter) return false;
      if (tenderFilter) {
        const evTid = ev.args && ev.args.tenderId ? String(ev.args.tenderId) : "";
        if (evTid !== tenderFilter) return false;
      }
      return true;
    });

    if (!filtered.length) {
      el["audit-trail-body"].innerHTML = `
        <tr>
          <td colspan="6" class="px-4 py-8 text-center text-slate-400">
            Tidak ada event yang sesuai dengan filter saat ini.
          </td>
        </tr>
      `;
      return;
    }

    el["audit-trail-body"].innerHTML = filtered
      .map(({ spec, ev }) => {
        const { tenderId, actor, summary } = formatEventRow(spec, ev);
        const txHash = ev.transactionHash || "-";
        return `
          <tr class="hover:bg-slate-50">
            <td class="px-4 py-3 font-mono text-slate-600">#${ev.blockNumber}</td>
            <td class="px-4 py-3">
              <span class="px-2 py-0.5 rounded font-bold text-[10px] ${spec.color}">
                ${escapeHtml(spec.name)}
              </span>
            </td>
            <td class="px-4 py-3 font-mono font-bold text-slate-800">${escapeHtml(
              tenderId
            )}</td>
            <td class="px-4 py-3 font-mono text-slate-600" title="${escapeHtml(
              actor
            )}">${escapeHtml(shortAddr(actor))}</td>
            <td class="px-4 py-3 text-slate-700 max-w-md truncate" title="${escapeHtml(
              summary
            )}">${escapeHtml(summary)}</td>
            <td class="px-4 py-3 font-mono">
              <button
                type="button"
                data-copy-tx="${escapeHtml(txHash)}"
                title="Klik untuk menyalin Tx Hash penuh"
                class="text-indigo-600 hover:underline"
              >
                ${escapeHtml(shortAddr(txHash))} &#128203;
              </button>
            </td>
          </tr>
        `;
      })
      .join("");

    el["audit-trail-body"].querySelectorAll("[data-copy-tx]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const hash = btn.getAttribute("data-copy-tx");
        await navigator.clipboard.writeText(hash);
        showToast("Tx Hash Disalin", hash, "info");
      });
    });
  }

  // =========================================================================
  // CONTRACT WRITE TRANSACTIONS
  // =========================================================================
  function ensureWriteReady() {
    if (!state.account || !state.signer) {
      showToast("Wallet Belum Terhubung", "Klik 'Connect MetaMask' terlebih dahulu.", "warning");
      return false;
    }
    const preset = NETWORK_PRESETS[state.targetNetworkKey] || NETWORK_PRESETS.cointmu;
    if (state.chainId !== preset.chainId) {
      showToast(
        "Jaringan Salah",
        `Mohon pindah ke ${preset.chainName} (Chain ID ${preset.chainId}).`,
        "warning"
      );
      return false;
    }
    if (!state.contractWrite) {
      showToast(
        "Kontrak Tidak Siap",
        "Pastikan alamat kontrak valid sudah terkonfigurasi.",
        "error"
      );
      return false;
    }
    return true;
  }

  async function handleCreateTender(e) {
    e.preventDefault();
    if (!ensureWriteReady()) return;

    const title = el["tender-title"].value.trim();
    const rksCid = el["tender-rks-cid"].value.trim();
    const maxBudgetStr = el["tender-max-budget"].value.trim();
    const bidBondStr = el["tender-bid-bond"].value.trim();
    const commitDur = Number(el["tender-commit-duration"].value);
    const revealDur = Number(el["tender-reveal-duration"].value);

    try {
      const tx = await state.contractWrite.createTender(
        title,
        rksCid,
        ethers.parseEther(maxBudgetStr),
        ethers.parseEther(bidBondStr),
        commitDur,
        revealDur
      );
      showToast("Transaksi Dikirim", `Menunggu konfirmasi createTender (${shortAddr(tx.hash)})`, "info");
      await tx.wait();
      showToast("Tender Berhasil Diterbitkan", title, "success");
      el["form-create-tender"].reset();
      el["tender-max-budget"].value = "100";
      el["tender-bid-bond"].value = "2";
      el["tender-commit-duration"].value = "90";
      el["tender-reveal-duration"].value = "90";
      await refreshAllData();
    } catch (err) {
      showToast("Gagal Membuat Tender", decodeContractError(err), "error");
    }
  }

  async function handleRegisterVendor(e) {
    e.preventDefault();
    if (!ensureWriteReady()) return;

    const addr = el["vendor-reg-address"].value.trim();
    const company = el["vendor-reg-name"].value.trim();
    if (!ethers.isAddress(addr)) {
      showToast("Alamat Tidak Valid", "Masukkan alamat wallet Ethereum yang valid.", "error");
      return;
    }

    try {
      const tx = await state.contractWrite.registerVendor(addr, company);
      showToast("Mendaftarkan Vendor...", `Tx: ${shortAddr(tx.hash)}`, "info");
      await tx.wait();
      showToast("Vendor Terdaftar", `${company} (${shortAddr(addr)}) kini memiliki VENDOR_ROLE.`, "success");
      el["form-register-vendor"].reset();
      await refreshAllData();
    } catch (err) {
      showToast("Gagal Registrasi Vendor", decodeContractError(err), "error");
    }
  }

  async function handleCommitBid(e) {
    e.preventDefault();
    if (!ensureWriteReady()) return;

    const tenderId = Number(el["commit-tender-id"].value);
    const bidAmountStr = el["commit-bid-amount"].value.trim();
    const rawSalt = el["commit-secret-salt"].value.trim();
    const proposalCid = el["commit-proposal-cid"].value.trim();

    const targetTender = state.tenders.find((t) => Number(t.id) === tenderId);
    if (!targetTender) {
      showToast("Tender Tidak Ditemukan", `Tender #${tenderId} belum ada.`, "error");
      return;
    }

    const computed = computeLocalCommitment(tenderId, bidAmountStr, rawSalt, state.account);
    if (!computed) {
      showToast("Input Tidak Valid", "Periksa nominal harga penawaran dan secret salt.", "error");
      return;
    }

    // Save locally BEFORE tx so secret is never lost even if user closes tab during mining
    if (el["chk-autosave-secret"].checked) {
      saveSecretLocally(tenderId, {
        tenderId,
        bidAmountEther: bidAmountStr,
        bidAmountWei: computed.bidWei.toString(),
        secretSaltBytes32: computed.saltBytes32,
        commitmentHash: computed.commitmentHash,
        savedAt: new Date().toISOString(),
      });
    }

    try {
      const tx = await state.contractWrite.commitBid(
        tenderId,
        computed.commitmentHash,
        proposalCid,
        { value: targetTender.bidBond }
      );
      showToast("Mengirim Sealed Commit...", `Bid Bond: ${formatCoin(targetTender.bidBond)}`, "info");
      await tx.wait();
      showToast(
        "Sealed Bid Tersimpan On-Chain",
        `Hash ${shortAddr(computed.commitmentHash)} tercatat tanpa membocorkan harga.`,
        "success"
      );
      state.selectedTenderId = tenderId;
      await refreshAllData();
    } catch (err) {
      showToast("Sealed Commit Ditolak", decodeContractError(err), "error");
    }
  }

  async function handleRevealBid(e) {
    e.preventDefault();
    if (!ensureWriteReady()) return;

    const tenderId = Number(el["reveal-tender-id"].value);
    const bidAmountStr = el["reveal-bid-amount"].value.trim();
    const rawSalt = el["reveal-secret-salt"].value.trim();

    const saltBytes32 = normalizeSaltToBytes32(rawSalt);
    if (!saltBytes32 || bidAmountStr === "") {
      showToast(
        "Data Reveal Kosong",
        "Klik 'Muat Secret Tersimpan' atau aktifkan Mode Manual terlebih dahulu.",
        "warning"
      );
      return;
    }

    try {
      const bidWei = ethers.parseEther(bidAmountStr);
      const tx = await state.contractWrite.revealBid(tenderId, bidWei, saltBytes32);
      showToast("Mengirim Transaksi Reveal...", `Tx: ${shortAddr(tx.hash)}`, "info");
      await tx.wait();
      showToast(
        "Penawaran Berhasil Dibuka!",
        `Harga ${bidAmountStr} ${activeSymbol()} terverifikasi cocok dengan hash komitmen.`,
        "success"
      );
      state.selectedTenderId = tenderId;
      await refreshAllData();
    } catch (err) {
      showToast("Reveal Ditolak Smart Contract", decodeContractError(err), "error");
    }
  }

  async function handleWithdrawBidBond(tenderIdOverride) {
    if (!ensureWriteReady()) return;
    const tenderId = tenderIdOverride || state.selectedTenderId || Number(el["reveal-tender-id"].value);
    if (!tenderId) {
      showToast("Pilih Tender", "Pilih tender terlebih dahulu.", "warning");
      return;
    }

    try {
      const tx = await state.contractWrite.withdrawBidBond(tenderId);
      showToast("Menarik Bid Bond...", `Tx: ${shortAddr(tx.hash)}`, "info");
      await tx.wait();
      showToast("Refund Berhasil", `Bid Bond Tender #${tenderId} telah dikembalikan ke wallet Anda.`, "success");
      await refreshAllData();
    } catch (err) {
      showToast("Penarikan Ditolak", decodeContractError(err), "error");
    }
  }

  async function handleFinalizeTender() {
    if (!ensureWriteReady() || !state.selectedTenderId) return;
    try {
      const tx = await state.contractWrite.finalizeTender(state.selectedTenderId);
      showToast("Memfinalisasi Tender...", `Tx: ${shortAddr(tx.hash)}`, "info");
      await tx.wait();
      showToast("Tender Difinalisasi", `Pemenang resmi Tender #${state.selectedTenderId} telah ditetapkan.`, "success");
      await refreshAllData();
    } catch (err) {
      showToast("Gagal Finalisasi", decodeContractError(err), "error");
    }
  }

  async function handleSlashSingle(tenderId, vendorAddr) {
    if (!ensureWriteReady()) return;
    try {
      const tx = await state.contractWrite.slashBidBond(tenderId, vendorAddr);
      showToast("Men-slash Vendor Mangkir...", `Target: ${shortAddr(vendorAddr)}`, "info");
      await tx.wait();
      showToast("Penalti Slashing Berhasil", `Bid Bond ${shortAddr(vendorAddr)} hangus ke Buyer.`, "success");
      await refreshAllData();
    } catch (err) {
      showToast("Gagal Slashing", decodeContractError(err), "error");
    }
  }

  async function handleSlashAll() {
    if (!ensureWriteReady() || !state.selectedTenderId) return;
    try {
      const tx = await state.contractWrite.slashAllNonRevealed(state.selectedTenderId);
      showToast("Men-slash Semua Vendor Mangkir...", `Tx: ${shortAddr(tx.hash)}`, "info");
      await tx.wait();
      showToast("Batch Slashing Berhasil", "Seluruh Bid Bond vendor yang tidak reveal telah disita.", "success");
      await refreshAllData();
    } catch (err) {
      showToast("Gagal Batch Slashing", decodeContractError(err), "error");
    }
  }

  async function handleCancelTender() {
    if (!ensureWriteReady() || !state.selectedTenderId) return;
    const reason = window.prompt("Masukkan alasan pembatalan tender (dicatat permanen on-chain):");
    if (!reason || !reason.trim()) return;

    try {
      const tx = await state.contractWrite.cancelTender(state.selectedTenderId, reason.trim());
      showToast("Membatalkan Tender...", `Tx: ${shortAddr(tx.hash)}`, "info");
      await tx.wait();
      showToast("Tender Dibatalkan", `Tender #${state.selectedTenderId} telah dibatalkan.`, "warning");
      await refreshAllData();
    } catch (err) {
      showToast("Gagal Membatalkan Tender", decodeContractError(err), "error");
    }
  }

  // =========================================================================
  // CRYPTOGRAPHIC CALCULATOR & REVEAL SECRET HELPERS
  // =========================================================================
  function updateLiveCommitmentPreview() {
    const bidAmount = el["commit-bid-amount"].value;
    const rawSalt = el["commit-secret-salt"].value;
    const vendorAddr = state.account || ethers.ZeroAddress;
    const saltBytes32 = normalizeSaltToBytes32(rawSalt);

    el["preview-salt-bytes32"].textContent = saltBytes32 || "-";
    const tenderId = el["commit-tender-id"].value;
    const res = computeLocalCommitment(tenderId, bidAmount, rawSalt, vendorAddr);
    el["preview-commitment-hash"].textContent = res ? res.commitmentHash : "-";
  }

  function updateAuditorCalculator() {
    const amount = el["audit-calc-amount"].value;
    const vendor = el["audit-calc-vendor"].value.trim();
    const salt = el["audit-calc-salt"].value;
    const tenderId = el["audit-calc-tender-id"].value;
    const res = computeLocalCommitment(tenderId, amount, salt, vendor);
    el["audit-calc-result"].textContent = res ? res.commitmentHash : "-";
  }

  function updateSavedSecretBanner(tenderId) {
    const saved = loadSecretLocally(tenderId);
    if (saved) {
      el["saved-secret-status"].innerHTML = `
        <span class="text-emerald-700 font-semibold">&#10003; Secret ditemukan di localStorage:</span>
        Harga <strong class="font-mono">${escapeHtml(saved.bidAmountEther)}</strong> |
        Hash <code class="font-mono">${escapeHtml(shortAddr(saved.commitmentHash))}</code>
      `;
    } else {
      el["saved-secret-status"].textContent =
        "Belum ada secret tersimpan di localStorage untuk Tender & akun ini.";
    }
  }

  function loadSavedSecretIntoRevealForm() {
    const tid = Number(el["reveal-tender-id"].value || state.selectedTenderId);
    const saved = loadSecretLocally(tid);
    if (!saved) {
      showToast(
        "Secret Tidak Ditemukan",
        `Tidak ada data tersimpan di localStorage untuk Tender #${tid} dan akun ${shortAddr(
          state.account
        )}.`,
        "warning"
      );
      return;
    }

    el["reveal-tender-id"].value = saved.tenderId;
    el["reveal-bid-amount"].value = saved.bidAmountEther;
    el["reveal-secret-salt"].value = saved.secretSaltBytes32;
    showToast("Secret Dimuat", "Harga penawaran dan salt asli siap di-reveal.", "success");
  }

  function toggleFraudManualMode() {
    const manual = el["chk-fraud-mode"].checked;
    el["reveal-bid-amount"].readOnly = !manual;
    el["reveal-secret-salt"].readOnly = !manual;

    if (manual) {
      el["reveal-bid-amount"].classList.remove("bg-slate-100");
      el["reveal-secret-salt"].classList.remove("bg-slate-100");
      el["btn-tamper-price"].classList.remove("hidden");
    } else {
      el["reveal-bid-amount"].classList.add("bg-slate-100");
      el["reveal-secret-salt"].classList.add("bg-slate-100");
      el["btn-tamper-price"].classList.add("hidden");
    }
  }

  // =========================================================================
  // EVENT BINDINGS & BOOTSTRAP
  // =========================================================================
  function bindEvents() {
    el["btn-connect-wallet"].addEventListener("click", connectMetaMask);
    el["btn-switch-network"].addEventListener("click", switchToTargetNetwork);
    el["btn-banner-switch"].addEventListener("click", switchToTargetNetwork);
    el["btn-refresh-data"].addEventListener("click", refreshAllData);

    // Settings panel
    el["btn-toggle-settings"].addEventListener("click", () =>
      el["settings-panel"].classList.toggle("hidden")
    );
    el["btn-close-settings"].addEventListener("click", () =>
      el["settings-panel"].classList.add("hidden")
    );

    el["input-pinata-jwt"].value = localStorage.getItem(STORAGE_KEYS.PINATA_JWT) || "";
    el["chk-offline-ipfs"].checked =
      localStorage.getItem(STORAGE_KEYS.OFFLINE_IPFS) === "true";

    el["input-pinata-jwt"].addEventListener("change", () =>
      localStorage.setItem(STORAGE_KEYS.PINATA_JWT, el["input-pinata-jwt"].value.trim())
    );
    el["chk-offline-ipfs"].addEventListener("change", () =>
      localStorage.setItem(STORAGE_KEYS.OFFLINE_IPFS, String(el["chk-offline-ipfs"].checked))
    );

    el["btn-save-config"].addEventListener("click", async () => {
      state.targetNetworkKey = el["select-target-network"].value;
      state.contractAddress = el["input-contract-address"].value.trim();

      localStorage.setItem(STORAGE_KEYS.TARGET_NETWORK, state.targetNetworkKey);
      localStorage.setItem(STORAGE_KEYS.CONTRACT_ADDRESS, state.contractAddress);

      await initProviders();
      await updateNetworkAndWalletUI();
      await refreshAllData();
      showToast("Konfigurasi Diperbarui", "Target jaringan & alamat kontrak diterapkan.", "success");
    });

    // Buyer forms
    el["btn-upload-rks"].addEventListener("click", () =>
      uploadPdfToIpfs(el["rks-file-input"], el["tender-rks-cid"], "RKS")
    );
    el["form-create-tender"].addEventListener("submit", handleCreateTender);
    el["form-register-vendor"].addEventListener("submit", handleRegisterVendor);

    // Vendor forms & hash calculator
    el["btn-generate-salt"].addEventListener("click", () => {
      el["commit-secret-salt"].value = ethers.hexlify(ethers.randomBytes(32));
      updateLiveCommitmentPreview();
    });
    el["commit-bid-amount"].addEventListener("input", updateLiveCommitmentPreview);
    el["commit-secret-salt"].addEventListener("input", updateLiveCommitmentPreview);

    el["btn-upload-proposal"].addEventListener("click", () =>
      uploadPdfToIpfs(el["proposal-file-input"], el["commit-proposal-cid"], "Proposal")
    );
    el["form-commit-bid"].addEventListener("submit", handleCommitBid);

    // Reveal & Withdraw
    el["btn-load-saved-secret"].addEventListener("click", loadSavedSecretIntoRevealForm);
    el["chk-fraud-mode"].addEventListener("change", toggleFraudManualMode);
    el["btn-tamper-price"].addEventListener("click", () => {
      const current = Number(el["reveal-bid-amount"].value || 0);
      if (current > 0) {
        el["reveal-bid-amount"].value = (current * 0.9).toFixed(4);
        showToast(
          "Simulasi Harga Diubah",
          "Harga diturunkan 10%. Klik 'Buka Penawaran' untuk melihat Smart Contract menolaknya!",
          "warning"
        );
      }
    });
    el["reveal-tender-id"].addEventListener("input", () =>
      updateSavedSecretBanner(Number(el["reveal-tender-id"].value || 0))
    );
    el["form-reveal-bid"].addEventListener("submit", handleRevealBid);
    el["btn-withdraw-bond"].addEventListener("click", () => handleWithdrawBidBond());

    // Inspector Buyer buttons
    el["btn-finalize-tender"].addEventListener("click", handleFinalizeTender);
    el["btn-slash-all"].addEventListener("click", handleSlashAll);
    el["btn-cancel-tender"].addEventListener("click", handleCancelTender);

    // Public Auditor Calculator & Audit Trail filters
    el["audit-calc-amount"].addEventListener("input", updateAuditorCalculator);
    el["audit-calc-vendor"].addEventListener("input", updateAuditorCalculator);
    el["audit-calc-salt"].addEventListener("input", updateAuditorCalculator);
    el["audit-calc-tender-id"].addEventListener("input", updateAuditorCalculator);
    el["filter-audit-event"].addEventListener("change", renderAuditLogs);
    el["filter-audit-tender"].addEventListener("input", renderAuditLogs);

    // MetaMask listeners
    if (window.ethereum) {
      window.ethereum.on("accountsChanged", async (accounts) => {
        if (!accounts || accounts.length === 0) {
          state.account = null;
          state.signer = null;
        } else {
          state.provider = new ethers.BrowserProvider(window.ethereum);
          state.signer = await state.provider.getSigner();
          state.account = await state.signer.getAddress();
        }
        setupContractInstances();
        await refreshAllData();
      });

      window.ethereum.on("chainChanged", async () => {
        await initProviders();
        await syncSilentConnection();
        await refreshAllData();
      });
    }
  }

  async function bootstrap() {
    cacheDom();
    bindEvents();
    await loadContractDeploymentArtifact();
    await initProviders();
    await syncSilentConnection();
    await refreshAllData();
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})();
