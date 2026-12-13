# VeriBid — Tahap 5: Deployment, Live Demo, dan Persiapan Sidang

Panduan ini mengikuti implementasi di `contracts/VeriBidProcurement.sol`,
`scripts/deploy.js`, `frontend/app.js`, `frontend/index.html`, dan
`frontend/abi/VeriBidProcurement.json`.

## 1. Kesiapan end-to-end dan quick start

### Sebelum mulai

- Gunakan Node.js LTS dan npm. Jalankan perintah dari root proyek.
- Jangan commit atau membagikan `.env`, private key, atau Pinata JWT.
- Siapkan akun deployer/buyer, wallet registrar KYB yang terpisah, dan wallet
  vendor. Akun Buyer perlu saldo untuk deployment/transaksi; vendor perlu saldo
  untuk gas dan Bid Bond.
- Tetapkan `KYB_REGISTRAR_ADDRESS` pada `.env` ke wallet registrar independen
  (bukan akun deployer/buyer). Daftarkan vendor dari UI menggunakan wallet
  registrar sebelum demo.
- Untuk demo dokumen nyata, siapkan PDF RKS dan proposal vendor. Upload ke
  Pinata sebelumnya jika perlu menghemat waktu demo.

### Instalasi, compile, dan test

```powershell
npm ci
Copy-Item .env.example .env
npm run compile
npm test
```

Perubahan constructor dan skema commitment tidak kompatibel dengan deployment
lama. Deploy ulang kontrak dan gunakan tender/commit baru; tender atau commit
yang dibuat pada deployment lama tidak dapat dipindahkan ke kontrak baru.

Isi `.env` dengan editor lokal. Untuk deploy CointMU, tetapkan
`DEPLOYER_PRIVATE_KEY` pada akun deployer/buyer yang didanai,
`KYB_REGISTRAR_ADDRESS` pada akun registrar independen, dan pastikan
`COINTMU_RPC_URL=http://127.0.0.1:8585` serta `COINTMU_CHAIN_ID=1912`.
Untuk deploy lokal Hardhat ke node terpisah, `npm run deploy:local` memakai
akun yang disediakan node. Registrar harus terpisah dari deployer; setelah
deployment, hubungkan MetaMask ke wallet registrar untuk mendaftarkan vendor.

### Opsi A — CointMU Devnet (Chain ID 1912)

Terminal 1, bila CLI CointMU tersedia di mesin/lab:

```powershell
cmu node start --allow-cors
```

Konfigurasi proyek mengharapkan RPC `http://127.0.0.1:8585` dan Chain ID
`1912`. Terminal 2:

```powershell
npm run deploy:cointmu
```

Deployer harus memiliki private key yang sesuai dan saldo native coin. Jika
RPC atau CLI CointMU kampus berbeda, sesuaikan `COINTMU_RPC_URL` /
`COINTMU_CHAIN_ID` di `.env` dengan informasi operator jaringan sebelum
deploy.

### Opsi B — Hardhat Localhost (Chain ID 31337)

Terminal 1:

```powershell
npm run node
```

Node akan menampilkan akun dan private key lokal berisi saldo demo. Impor
akun pertama ke MetaMask sebagai Buyer dan akun kedua serta ketiga sebagai
Vendor A/B. Private key yang dicetak hanya untuk blockchain lokal—jangan
gunakan atau impor ke jaringan bernilai nyata.

Terminal 2:

```powershell
npm run deploy:local
```

### Menyalakan frontend

Terminal 3, setelah deployment selesai:

```powershell
npx --yes serve frontend -l 3000
```

Buka `http://localhost:3000`. Jika perintah `serve` meminta konfirmasi atau
belum ada di cache, izinkan npm mengambil paket tersebut. Di ikon Pengaturan
frontend, pilih jaringan yang sama dengan deployment, pastikan alamat
kontrak sama dengan alamat yang dicetak deployment, lalu klik **Terapkan**.
Alamat dan ABI hasil deployment juga disimpan dalam
`frontend/abi/VeriBidProcurement.json`; script deployment memperbarui file
tersebut dan `deployments/<nama-network>.json`.

Pada MetaMask, pilih Chain ID yang sesuai: `1912` untuk CointMU atau `31337`
untuk Hardhat Localhost. Frontend dapat menyimpan pilihan jaringan dan alamat
kontrak di `localStorage`; periksa kembali Pengaturan bila browser pernah
dipakai untuk deployment lain. Server frontend harus diakses melalui HTTP,
bukan `file://`.

### Pengecekan konsistensi antarlapisan

Nama fungsi yang dipanggil `app.js` tersedia pada ABI hasil deployment dan
ABI tersebut berasal dari artifact kontrak yang sama. Alur tulis utama:

| Aksi UI | Fungsi kontrak dan argumen |
|---|---|
| Buat tender | `createTender(string title, string rksCid, uint256 maxBudget, uint256 bidBond, uint256 commitDuration, uint256 revealDuration)` |
| Daftar vendor (registrar KYB independen) | `registerVendor(address vendor, string companyName)` |
| Commit | `commitBid(uint256 tenderId, bytes32 commitmentHash, string proposalCid)` dengan `msg.value` tepat sebesar Bid Bond tender |
| Reveal | `revealBid(uint256 tenderId, uint256 bidAmount, bytes32 secretSalt)` |
| Finalisasi | `finalizeTender(uint256 tenderId)` |
| Refund vendor | `withdrawBidBond(uint256 tenderId)` |
| Slash satu vendor / semua vendor mangkir | `slashBidBond(uint256 tenderId, address vendor)` / `slashAllNonRevealed(uint256 tenderId)` |

Fungsi baca yang digunakan UI mencakup `getRoleStatus(address)`,
`vendorCompanyNames(address)`, `tenderCount()`, `getTenders(uint256,uint256)`,
`getTenderBidders(uint256)`, `getBid(uint256,address)`, dan pemeriksaan
`hasRole` untuk mendeteksi registrar. Batch onboarding tersedia melalui
`batchRegisterVendors(address[],string[])` dan hanya dapat dipanggil registrar.

ABI juga memuat event yang dipakai audit trail:
`TenderCreated`, `BidCommitted`, `BidRevealed`, `TenderFinalized`,
`BidBondRefunded`, `BidBondSlashed`, `TenderCancelled`, dan
`VendorRegistered`. Custom error penting yang selaras dengan pesan UI antara
lain `CommitmentMismatch`, `IncorrectBidBond`, `InvalidTenderPhase`,
`VendorNotRegistered`, `BidNotRevealed`, `CannotSlashRevealedBid`, dan
`BondAlreadyResolved`; ABI turut memuat error OpenZeppelin seperti
`AccessControlUnauthorizedAccount` dan `ReentrancyGuardReentrantCall`.

## 2. Skenario live demo lima menit

### Setup demo sebelum stopwatch

1. Pilih CointMU atau Hardhat Localhost, deploy kontrak, dan hubungkan MetaMask
   ke chain yang cocok. Untuk presentasi yang dapat diulang tanpa internet,
   Hardhat Localhost biasanya paling terkendali.
2. Pastikan Account 1 adalah deployer/pembuat tender (memiliki
   `DEFAULT_ADMIN_ROLE` dan `BUYER_ROLE`), Account 4 adalah registrar KYB
   independen, dan Account 2 serta 3 adalah vendor. Hubungkan wallet Account 4
   dan daftarkan vendor sebelum demo.
3. Jika memakai Pinata, masukkan JWT di Pengaturan dan uji upload lebih dulu.
   JWT disimpan pada `localStorage` browser; gunakan token demo dengan akses
   minimum dan cabut setelah presentasi. Alternatifnya centang **Offline CID**.
4. **Offline CID bukan upload IPFS sungguhan.** Implementasi membuat string
   simulasi lokal dari SHA-256 file, mengirim string itu sebagai metadata
   tender/penawaran, dan tidak mengunggah PDF ke Pinata. CID simulasi tidak
   menjamin file dapat dibuka dari gateway IPFS. Untuk membuktikan file
   tersedia di IPFS, unggah PDF sungguhan dengan Pinata sebelum demo.
5. Siapkan PDF kecil `RKS_Server_2026.pdf`, `Proposal_Teknis_A.pdf`, dan
   `Proposal_Teknis_B.pdf`; siapkan juga panel aplikasi sudah terbuka. Jangan
   menunggu pendaftaran KYB atau mengatur wallet dari nol setelah stopwatch dimulai.
   Secret bid disimpan oleh opsi autosave di `localStorage` browser, bukan
   di server; jangan hapus data browser atau pindah profil sebelum reveal.
   Nilai itu tidak dienkripsi oleh aplikasi, jadi jangan gunakan browser
   bersama untuk tender nyata.

### Kronologi

Gunakan judul, nominal, dan parameter yang sama setiap kali latihan:
judul `Pengadaan 50 Unit Server Rack Enterprise`, pagu `100 CMU/ETH`,
Bid Bond `2 CMU/ETH`, Commit `60 detik`, Reveal `60 detik`. Akun 2
menawarkan `85`, Akun 3 menawarkan `80` tetapi sengaja tidak reveal.
Satuan yang tampil mengikuti jaringan aktif.

#### Menit 0:00–1:00 — Buyer membuat tender dan vendor commit

- **0:00–0:20, Account 1 — Enterprise Buyer:** tunjukkan badge Buyer dan
  jaringan yang benar. Isi judul, pagu `100`, Bid Bond `2`, Commit `60`,
  Reveal `60`. Upload RKS melalui **Upload RKS** (Pinata), atau gunakan
  **Offline CID** untuk simulasi lokal. Terbitkan tender dan konfirmasi
  transaksi. ID tender pertama biasanya `1`; pastikan ID yang tampil benar.
- **0:20–1:00, Account 2 — Vendor A (Jujur):** pilih Tender #1, isi harga
  `85`, klik **Acak 32-Byte Salt**, upload proposal A / gunakan Offline CID,
  biarkan simpan otomatis aktif, lalu **Kirim Sealed Commit & Setor Bid
  Bond** dan setujui `2` coin.
- **Sebelum batas Commit habis, Account 3 — Vendor B (Mangkir):** isi harga
  `80`, buat salt baru, upload proposal B / gunakan Offline CID, lalu commit
  dengan Bid Bond `2`. Tunjukkan bahwa kedua harga masih tampil sebagai hash
  **TERSEGEL**, bukan harga terbuka, dan total escrow menjadi `4`.

Durasi dihitung dari timestamp blok ketika tender dibuat. Selesaikan kedua
commit sebelum 60 detik berlalu; transaksi dan perpindahan akun sebaiknya
pernah dilatih sebelumnya. Form menerima durasi minimal 15 detik, tetapi
kontrak mensyaratkan keduanya non-zero.

#### Menit 1:00–2:00 — Anti-tampering dan reveal yang sah

- Tunggu countdown melewati batas Commit dan UI menampilkan fase **Reveal**.
  Jangan mengandalkan tepat pada angka `00:00`: batas fase kontrak memakai
  `block.timestamp`, dan transaksi hanya sah dalam jendela fase yang sesuai.
- **Account 2:** klik **Muat Secret Tersimpan**, lalu aktifkan
  **Mode Input Manual / Simulasi Uji Kecurangan Demo**. Klik
  **Simulasi Curang: Turunkan Harga 10%**. Harga `85` berubah menjadi
  `76.5000`; salt tetap salt asli.
- Klik **Buka Penawaran (Reveal On-Chain)**. UI seharusnya menampilkan
  `CommitmentMismatch: Hash tidak cocok!`: hash dari harga yang diubah tidak
  sama dengan commitment. Revert tidak mengubah status bid, jadi percobaan
  reveal sah masih bisa dilakukan.
- Matikan mode manual, klik **Muat Secret Tersimpan** lagi untuk memulihkan
  harga `85` dan salt asli, lalu reveal dan konfirmasi transaksi. Baris
  Vendor A kini menampilkan `85`.

#### Menit 2:00–3:00 — Penutupan, pemenang, penalti, dan refund

- Biarkan Account 3 **tidak melakukan reveal**. Setelah Reveal deadline
  benar-benar lewat, pindah ke **Account 1**. Fase menjadi
  **Awaiting Finalization**.
- Klik **Tetapkan Pemenang (Finalize Tender)**. Karena hanya bid A yang
  di-reveal secara valid, pemenang adalah Vendor A dengan harga `85`.
  Harga tersembunyi B tidak ikut perbandingan pemenang.
- Klik **Slash Semua Vendor Mangkir**. `slashAllNonRevealed` menyita bond
  `2` dari Account 3 kepada Buyer. Baris B berstatus **Slashed**.
- Pindah ke **Account 2** dan klik **Tarik Kembali Bid Bond (Withdraw)**.
  `withdrawBidBond` mengembalikan bond `2` ke vendor yang sudah reveal;
  statusnya menjadi **Refunded**. Setelah semua bond terselesaikan, total
  escrow tender menjadi `0`.

`finalizeTender`, slashing, dan refund memerlukan waktu setelah Reveal
deadline, bukan tepat pada deadline. Refund vendor jujur tidak mensyaratkan
Buyer lebih dulu melakukan finalisasi, tetapi dalam demo ini lakukan sesudah
hasil pemenang ditunjukkan.

#### Menit 3:00–5:00 — Audit trail dan penjelasan

- Gulir ke **Live On-Chain Audit Trail** dan filter Tender ID `1`.
  Tunjukkan event `TenderCreated`, `BidCommitted`, `BidRevealed`,
  `TenderFinalized`, `BidBondSlashed`, dan `BidBondRefunded`. Tabel
  menampilkan block number dan transaction hash (klik hash untuk menyalin);
  event terbaru ditampilkan lebih dahulu. Jika belum terlihat, tekan
  **Refresh Data**.
- Tunjukkan tabel bidder: harga B tetap tersegel karena tidak reveal,
  status bond B **Slashed**; harga A terbuka `85`, status bond A
  **Refunded**. Tunjukkan juga panel **Public Auditor & Verifikator Hash**.
- Tutup dengan menyimpulkan bahwa commit menyembunyikan harga sementara,
  reveal memvalidasi preimage, dan settlement bond tercatat sebagai event
  on-chain. Suite yang tersedia saat diperiksa: `npm test` — **24 passing**.

## 3. Matriks Q&A akademis

| Pertanyaan penguji | Jawaban teknis singkat dan rujukan implementasi |
|---|---|
| **1. Mengapa memakai Commit-Reveal, bukan mengenkripsi harga lalu menyimpan ciphertext di blockchain?** | Blockchain bersifat publik; ciphertext tetap butuh mekanisme distribusi dan pengelolaan kunci. Kunci yang ditaruh on-chain juga publik, sedangkan server pemegang kunci menambah pihak tepercaya. VeriBid menyimpan commitment Keccak-256 saat `commitBid`, lalu memeriksa harga dan salt saat `revealBid`. Ini bukan enkripsi dan tidak menyembunyikan harga setelah reveal; vendor juga harus menjaga salt sampai fase reveal. |
| **2. Mengapa file di IPFS, tetapi CID disimpan on-chain? Apakah CID menjamin file selalu tersedia?** | RKS/proposal yang besar disimpan off-chain untuk menghindari biaya storage blockchain. Kontrak menyimpan string CID pada `createTender` dan `commitBid`, sehingga referensi yang dicatat dapat diaudit dan perubahan konten menghasilkan CID berbeda pada IPFS yang benar. CID tidak menjamin pinning/availability; operator harus menjaga pin. Mode Offline di frontend hanya menghasilkan CID simulasi lokal, bukan bukti upload atau ketersediaan IPFS. |
| **3. Bagaimana pola Pull-over-Push mencegah DoS dan reentrancy?** | `withdrawBidBond` membatasi klaim pada pemilik bid, menandai `bondResolved` dan mengurangi escrow sebelum external call (Checks-Effects-Interactions), lalu dilindungi `nonReentrant`. Kegagalan transfer me-revert seluruh perubahan. `slashBidBond`/`slashAllNonRevealed` juga memakai `nonReentrant`. Slashing massal memang loop sebanyak bidder; untuk settlement satu vendor, `slashBidBond` adalah operasi per pemanggilan yang konstan. |
| **4. Bagaimana RBAC memastikan hanya aktor yang benar dapat bertindak?** | Kontrak memakai OpenZeppelin `AccessControl`. Constructor memberi deployer `DEFAULT_ADMIN_ROLE` dan `BUYER_ROLE`, serta menetapkan `VENDOR_REGISTRAR_ROLE` ke wallet KYB terpisah. Hanya registrar tersebut yang dapat mendaftarkan/mencabut vendor dan mengelola `VENDOR_ROLE`; role registrar tidak dapat diubah lewat `grantRole`/`revokeRole`, tetapi admin dapat memutarnya melalui `rotateVendorRegistrar` ke akun yang bukan Buyer maupun Vendor. Buyer-role wallet tidak dapat juga menjadi vendor atau ikut menawar tender mana pun. Karena kontrak tidak dapat membuktikan beneficial ownership antar-wallet, registrar harus memverifikasi pemilik manfaat secara independen. `onlyBuyer(tenderId)` memastikan hanya buyer pembuat tender yang dapat membatalkan, finalisasi, atau slash. |
| **5. Apa kompromi gas dan data on-chain yang dibuat?** | Harga tidak ditulis pada commit; kontrak menyimpan hash, CID, state bidder/tender dan event. Ini mengurangi data sensitif dan menghindari penyimpanan dokumen penuh on-chain, tetapi tetap ada biaya untuk storage update, event, dan transfer. `getTenders` dipaginasi. `slashBidBond` bekerja per vendor; `slashAllNonRevealed` lebih praktis tetapi loop-nya tumbuh seiring jumlah bidder, sehingga tender besar dapat memilih slashing bertahap. `npm run test:gas` mengaktifkan gas reporter dari konfigurasi Hardhat. |
| **6. Apa yang mencegah vendor menyalin commitment pesaing atau memakainya ulang pada tender lain?** | Hash menggunakan `abi.encode` dan mengikat versi, `block.chainid`, `address(this)`, `tenderId`, vendor, bid amount, dan salt melalui `COMMITMENT_TYPEHASH`. Commitment lintas vendor, tender, chain, atau deployment tidak cocok saat reveal. Perubahan harga atau salt juga menghasilkan `CommitmentMismatch`. Frontend kalkulator memakai network dan contract address terkonfigurasi serta tender ID yang dipilih. Salt harus tetap rahasia sampai reveal. |
| **7. Dapatkah Buyer menunda finalisasi atau membatalkan tender setelah melihat harga? Apakah `block.timestamp` sama persis dengan jam dinding?** | `cancelTender` hanya tersedia selama Commit. Vendor yang reveal dapat menarik bond setelah `revealDeadline` tanpa menunggu `finalizeTender`, sehingga Buyer tidak dapat mengunci refund mereka dengan tidak bertindak. Fase memakai `block.timestamp` dengan batas eksplisit pada modifier; itu waktu blok yang ditentukan aturan jaringan, bukan jam dinding presisi. Kebijakan toleransi waktu perlu disesuaikan dengan chain; tie bid diputuskan oleh `bidOrder` commit paling awal, bukan urutan reveal. |

## 4. Referensi fungsi utama

- `contracts/VeriBidProcurement.sol`: role, custom errors, event, phase
  modifiers, siklus tender, refund, slashing, dan view helper.
- `scripts/deploy.js`: deploy dengan alamat registrar KYB independen, ekspor
  ABI dan metadata deployment.
- `frontend/app.js`: kalkulasi commitment, upload Pinata/Offline CID,
  pemanggilan kontrak, error decoding, dan audit event.
- `frontend/index.html`: field durasi, form vendor, mode simulasi fraud,
  withdraw, aksi Buyer, dan tabel audit.
- `frontend/abi/VeriBidProcurement.json`: ABI dan metadata alamat deployment
  terakhir; jalankan deploy ulang untuk memperbaruinya pada jaringan target.
- `test/VeriBidProcurement.test.js`: 28 skenario lifecycle, access control,
  tampering, timing, refund, slashing, dan edge case.
