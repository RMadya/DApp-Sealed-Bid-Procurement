# VeriBid — Enterprise Sealed-Bid B2B Procurement DApp

**VeriBid** adalah aplikasi terdesentralisasi (*Decentralized Application / DApp*) berbasis Ethereum Virtual Machine (EVM) yang dirancang untuk mengatasi masalah **kebocoran harga penawaran (*bid leakage*)**, **kolusi revisi dokumen pasca-tenggat waktu**, dan **manipulasi seleksi tender** pada proses pengadaan barang antar-perusahaan (B2B).

Aplikasi ini menggabungkan **skema kriptografi *Commit-Reveal***, **manajemen jaminan *Bid Bond* & *Slashing***, **kontrol akses berbasis peran (RBAC)**, serta **penyimpanan dokumen terdesentralisasi (IPFS)** yang dioptimalkan untuk jaringan blockchain lokal EVM (**CointMU Devnet** & **Hardhat Localhost**).

---

## Fitur Utama & Mekanisme Blockchain

1. **Web3 Authentication & Automatic Role Detection**
   - Autentikasi langsung menggunakan **MetaMask** (`window.ethereum`) tanpa *password* terpusat.
   - Deteksi otomatis `chainId` dengan tombol **Switch / Add Network** otomatis ke jaringan target (`CointMU Devnet` atau `Hardhat Localhost`).
   - Penyesuaian antarmuka dinamis berdasarkan hak akses *on-chain* (`BUYER_ROLE`, `VENDOR_ROLE`, dan `Public Auditor`).
2. **Cryptographic Commit-Reveal Scheme (Anti-Kebocoran Harga)**
   - **Fase 1 (`Create Tender`):** *Enterprise Buyer* memublikasikan paket tender, mengunggah dokumen RKS ke IPFS (mencatat CID), menetapkan pagu anggaran maksimal, nilai *Bid Bond*, serta durasi waktu fase *Commit* dan *Reveal*.
   - **Fase 2 (`Sealed Commit`):** *Registered Vendor* menyetor *Bid Bond* dan mengirim komitmen tertutup berupa `keccak256(abi.encodePacked(bidAmount, secretSalt, msg.sender))`. Angka penawaran asli dihitung secara lokal di browser dan **tidak pernah dikirim ke blockchain** selama fase pendaftaran.
   - **Fase 3 (`Transparent Reveal`):** Setelah `commitDeadline` berakhir, vendor membuka penawaran asli. *Smart Contract* memverifikasi kecocokan *hash* dan memilih penawar terendah yang tidak melebihi pagu anggaran.
   - **Fase 4 (`Finalization, Pull-over-Push Refund & Slashing`):** Setelah `revealDeadline` berakhir, pemenang resmi ditetapkan. Vendor yang jujur melakukan *reveal* dapat menarik kembali 100% *Bid Bond* mereka (`withdrawBidBond`), sedangkan vendor yang tidak melakukan *reveal* dikenakan penalti penyitaan jaminan (`slashBidBond`).
3. **Strict Access Control & Security Guards**
   - Menggunakan *custom modifiers* (`tenderExists`, `onlyBuyer`, `notBuyer`, `inCommitPhase`, `inRevealPhase`, `afterRevealPhase`) serta perlindungan `ReentrancyGuard` dan pola *Pull-over-Push* untuk keamanan transfer aset.
4. **Decentralized Document Storage (IPFS Pinata)**
   - Dokumen PDF Rencana Kerja & Syarat (RKS) dan Proposal Teknis vendor disimpan di IPFS melalui **Pinata REST API**, sementara *Content Identifier* (CID) dicatat secara permanen *on-chain*. Dilengkapi mode **Offline CID** (SHA-256) untuk simulasi tanpa koneksi internet.
5. **Live On-Chain Audit Trail**
   - Membaca seluruh *Smart Contract Events* (`TenderCreated`, `BidCommitted`, `BidRevealed`, `TenderFinalized`, `BidBondRefunded`, `BidBondSlashed`, `TenderCancelled`, `VendorRegistered`) secara *real-time* beserta filter dan penyalinan *Transaction Hash*.

---

## Arsitektur & Tech Stack

| Lapisan | Teknologi | Peran dalam Sistem |
| :--- | :--- | :--- |
| **Smart Contract** | Solidity `^0.8.20`, OpenZeppelin (`AccessControl`, `ReentrancyGuard`) | Logika bisnis tender, verifikasi hash *Commit-Reveal*, manajemen *escrow Bid Bond*, & emisi *event*. |
| **Development & Testing** | Hardhat, Mocha, Chai, `@nomicfoundation/hardhat-network-helpers` | Kompilasi, *deployment* ke Custom RPC, simulasi waktu blok (`evm_increaseTime`), & *unit testing*. |
| **Blockchain Network** | CointMU Devnet (Chain ID `1912`) / Hardhat Node (`31337`) | Eksekusi transaksi *smart contract* dan buku besar *immutable*. |
| **Decentralized Storage** | IPFS (Pinata REST API) | Penyimpanan file PDF RKS dan Proposal Teknis (*off-chain storage*, *on-chain CID*). |
| **Frontend DApp** | HTML5, Tailwind CSS, Vanilla JS (ES6+), `ethers.js` v6 | Antarmuka *Enterprise Buyer*, *Vendor Workspace*, kalkulator hash lokal, & *Live Audit Trail*. |

<ElicitationsGroup message="Untuk melengkapi dokumen di repository GitHub Anda:">
  <Elicitation label="Buatkan file .env.example dan .gitignore standar Hardhat" query="Buatkan isi file .env.example dan .gitignore yang aman agar private key dan file build Hardhat tidak ikut ter-push ke GitHub."/>
  <Elicitation label="Buatkan file DEMO_GUIDE.md untuk panduan presentasi kelompok" query="Buatkan file DEMO_GUIDE.md lengkap berisi skenario live demo 5 menit dengan 3 akun MetaMask dan daftar tanya-jawab dosen penguji."/>
</ElicitationsGroup>

---

## Struktur Direktori Proyek

```text
.
├── contracts/
│   └── VeriBidProcurement.sol       # Smart contract utama (Commit-Reveal, RBAC, Escrow, Events)
├── scripts/
│   └── deploy.js                    # Script deploy & ekspor otomatis ABI + alamat ke frontend
├── test/
│   └── VeriBidProcurement.test.js   # Suite unit testing (happy path, security, & edge cases)
├── frontend/
│   ├── abi/
│   │   └── VeriBidProcurement.json  # Artifact ABI & deployment address hasil deploy.js
│   ├── index.html                   # Antarmuka utama DApp
│   ├── style.css                    # Styling badge fase, timeline, dan komponen korporat
│   └── app.js                       # Integrasi MetaMask, Ethers.js v6, Pinata IPFS, & Event Logs
├── hardhat.config.js                # Konfigurasi jaringan EVM (CointMU Devnet & Localhost)
├── .env.example                     # Template variabel lingkungan (RPC URL & Private Key)
└── package.json                     # Dependensi proyek dan skrip NPM


