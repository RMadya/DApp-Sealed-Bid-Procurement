// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title VeriBidProcurement
 * @author VeriBid Architecture Team
 * @notice Enterprise Sealed-Bid B2B Procurement DApp implementing a cryptographic
 *         Commit-Reveal scheme, Bid Bond escrow, Pull-over-Push refunds, non-reveal
 *         slashing penalties, and immutable on-chain audit trails.
 * @dev Designed for EVM-compatible networks (CointMU Devnet / Hardhat / Custom RPC).
 *      Mitigates bid leakage, front-running (via msg.sender-bound commitments),
 *      post-deadline document tampering (via IPFS CID anchoring), reentrancy
 *      (Checks-Effects-Interactions + ReentrancyGuard), and buyer self-bidding.
 */
contract VeriBidProcurement is AccessControl, ReentrancyGuard {
    // =========================================================================
    //                                  ROLES
    // =========================================================================

    /// @notice Role granted to verified Enterprise Buyers allowed to create tenders and whitelist vendors.
    bytes32 public constant BUYER_ROLE = keccak256("BUYER_ROLE");

    /// @notice Role granted to KYB-verified Vendors permitted to submit sealed bids.
    bytes32 public constant VENDOR_ROLE = keccak256("VENDOR_ROLE");

    // =========================================================================
    //                                  ENUMS
    // =========================================================================

    /**
     * @notice Lifecycle phase of a procurement tender derived from block.timestamp and state flags.
     */
    enum TenderPhase {
        Commit,
        Reveal,
        AwaitingFinalization,
        Finalized,
        Cancelled
    }

    /**
     * @notice Settlement status of a vendor's escrowed Bid Bond.
     */
    enum BondStatus {
        None,
        Escrowed,
        Refunded,
        Slashed
    }

    // =========================================================================
    //                                 STRUCTS
    // =========================================================================

    /**
     * @notice Core metadata and state for a B2B procurement tender.
     */
    struct Tender {
        uint256 id;
        address buyer;
        string title;
        string rksIpfsCid;
        uint256 maxBudget;
        uint256 bidBond;
        uint256 createdAt;
        uint256 commitDeadline;
        uint256 revealDeadline;
        uint256 totalBids;
        uint256 revealedCount;
        uint256 totalBondEscrowed;
        address winningVendor;
        uint256 lowestValidBid;
        uint256 winningBidOrder;
        bool finalized;
        bool cancelled;
    }

    /**
     * @notice Enriched read-only view of a Tender including its dynamically computed phase.
     */
    struct TenderView {
        uint256 id;
        address buyer;
        string title;
        string rksIpfsCid;
        uint256 maxBudget;
        uint256 bidBond;
        uint256 createdAt;
        uint256 commitDeadline;
        uint256 revealDeadline;
        uint256 totalBids;
        uint256 revealedCount;
        uint256 totalBondEscrowed;
        address winningVendor;
        uint256 lowestValidBid;
        bool finalized;
        bool cancelled;
        TenderPhase currentPhase;
    }

    /**
     * @notice Sealed and revealed bid record for a specific (tenderId, vendor) pair.
     */
    struct Bid {
        bytes32 commitmentHash;
        string proposalIpfsCid;
        uint256 bondDeposited;
        uint256 revealedAmount;
        uint256 committedAt;
        uint256 bidOrder;
        bool committed;
        bool revealed;
        bool bondResolved;
        BondStatus bondStatus;
    }

    // =========================================================================
    //                              STATE STORAGE
    // =========================================================================

    /// @notice Total number of tenders created (1-indexed IDs).
    uint256 public tenderCount;

    /// @notice Mapping from tenderId to Tender configuration and winner state.
    mapping(uint256 => Tender) private tenders;

    /// @notice Mapping from tenderId => vendor address => Bid data.
    mapping(uint256 => mapping(address => Bid)) private bids;

    /// @notice Mapping from tenderId => ordered list of participating vendor addresses.
    mapping(uint256 => address[]) private tenderBidders;

    /// @notice Legal company name registered on-chain for each whitelisted vendor.
    mapping(address => string) public vendorCompanyNames;

    // =========================================================================
    //                              CUSTOM ERRORS
    // =========================================================================

    error TenderNotFound(uint256 tenderId);
    error UnauthorizedBuyer(uint256 tenderId, address caller);
    error BuyerCannotBid(uint256 tenderId, address buyer);
    error VendorNotRegistered(address caller);
    error InvalidTenderPhase(uint256 tenderId, TenderPhase expected, TenderPhase actual);
    error TenderAlreadyFinalized(uint256 tenderId);
    error TenderAlreadyCancelled(uint256 tenderId);
    error EmptyTitle();
    error EmptyIpfsCid();
    error EmptyCompanyName();
    error EmptyReason();
    error ZeroMaxBudget();
    error ZeroBidBond();
    error InvalidDuration();
    error ZeroAddress();
    error ArrayLengthMismatch();
    error AlreadyCommitted(uint256 tenderId, address vendor);
    error IncorrectBidBond(uint256 expected, uint256 provided);
    error ZeroCommitmentHash();
    error BidNotCommitted(uint256 tenderId, address vendor);
    error BidAlreadyRevealed(uint256 tenderId, address vendor);
    error CommitmentMismatch(bytes32 expectedHash, bytes32 computedHash);
    error ZeroBidAmount();
    error BidExceedsMaxBudget(uint256 bidAmount, uint256 maxBudget);
    error BidNotRevealed(uint256 tenderId, address vendor);
    error BondAlreadyResolved(uint256 tenderId, address vendor);
    error CannotSlashRevealedBid(uint256 tenderId, address vendor);
    error NothingToSlash(uint256 tenderId);
    error TransferFailed(address recipient, uint256 amount);
    error DirectTransferNotAllowed();

    // =========================================================================
    //                                 EVENTS
    // =========================================================================

    /**
     * @notice Emitted when an Enterprise Buyer publishes a new procurement tender.
     */
    event TenderCreated(
        uint256 indexed tenderId,
        address indexed buyer,
        string title,
        string rksIpfsCid,
        uint256 maxBudget,
        uint256 bidBond,
        uint256 commitDeadline,
        uint256 revealDeadline
    );

    /**
     * @notice Emitted when a registered vendor submits a sealed commitment hash and Bid Bond.
     */
    event BidCommitted(
        uint256 indexed tenderId,
        address indexed vendor,
        bytes32 commitmentHash,
        string proposalIpfsCid,
        uint256 bidBondDeposited,
        uint256 bidOrder,
        uint256 timestamp
    );

    /**
     * @notice Emitted when a vendor validly reveals their bid amount and secret salt.
     */
    event BidRevealed(
        uint256 indexed tenderId,
        address indexed vendor,
        uint256 bidAmount,
        bool isCurrentLowest,
        uint256 timestamp
    );

    /**
     * @notice Emitted when the buyer officially finalizes a tender after the reveal deadline.
     */
    event TenderFinalized(
        uint256 indexed tenderId,
        address indexed winningVendor,
        uint256 winningBidAmount,
        uint256 revealedCount,
        uint256 totalBids,
        uint256 timestamp
    );

    /**
     * @notice Emitted when an honest vendor (or vendor in a cancelled tender) pulls back their Bid Bond.
     */
    event BidBondRefunded(
        uint256 indexed tenderId,
        address indexed vendor,
        uint256 amount,
        uint256 timestamp
    );

    /**
     * @notice Emitted when a non-revealing vendor's Bid Bond is forfeited (slashed) to the buyer.
     */
    event BidBondSlashed(
        uint256 indexed tenderId,
        address indexed vendor,
        address indexed recipient,
        uint256 amount,
        uint256 timestamp
    );

    /**
     * @notice Emitted when a tender is cancelled by its buyer during the commit phase.
     */
    event TenderCancelled(
        uint256 indexed tenderId,
        address indexed buyer,
        string reason,
        uint256 timestamp
    );

    /**
     * @notice Emitted when a vendor is onboarded onto the procurement whitelist.
     */
    event VendorRegistered(
        address indexed vendor,
        address indexed registeredBy,
        string companyName,
        uint256 timestamp
    );

    /**
     * @notice Emitted when a vendor's registration is revoked.
     */
    event VendorRevoked(
        address indexed vendor,
        address indexed revokedBy,
        uint256 timestamp
    );

    /**
     * @notice Emitted when a new Enterprise Buyer address is authorized by the admin.
     */
    event BuyerAuthorized(
        address indexed buyer,
        address indexed authorizedBy,
        uint256 timestamp
    );

    /**
     * @notice Emitted when an Enterprise Buyer authorization is revoked by the admin.
     */
    event BuyerRevoked(
        address indexed buyer,
        address indexed revokedBy,
        uint256 timestamp
    );

    // =========================================================================
    //                                MODIFIERS
    // =========================================================================

    /**
     * @notice Ensures that the referenced tender ID exists in storage.
     * @param _tenderId ID of the tender to check.
     */
    modifier tenderExists(uint256 _tenderId) {
        if (_tenderId == 0 || _tenderId > tenderCount) {
            revert TenderNotFound(_tenderId);
        }
        _;
    }

    /**
     * @notice Restricts execution strictly to the Enterprise Buyer who created `_tenderId`.
     * @param _tenderId ID of the tender.
     */
    modifier onlyBuyer(uint256 _tenderId) {
        if (msg.sender != tenders[_tenderId].buyer) {
            revert UnauthorizedBuyer(_tenderId, msg.sender);
        }
        _;
    }

    /**
     * @notice Prevents the tender's own buyer from submitting or revealing a bid (anti-wash-bidding).
     * @param _tenderId ID of the tender.
     */
    modifier notBuyer(uint256 _tenderId) {
        if (msg.sender == tenders[_tenderId].buyer) {
            revert BuyerCannotBid(_tenderId, msg.sender);
        }
        _;
    }

    /**
     * @notice Ensures the caller holds `VENDOR_ROLE` in the procurement registry.
     */
    modifier onlyRegisteredVendor() {
        if (!hasRole(VENDOR_ROLE, msg.sender)) {
            revert VendorNotRegistered(msg.sender);
        }
        _;
    }

    /**
     * @notice Ensures the tender is active and within its sealed Commit window: [createdAt, commitDeadline].
     * @param _tenderId ID of the tender.
     */
    modifier inCommitPhase(uint256 _tenderId) {
        Tender storage tender = tenders[_tenderId];
        if (tender.cancelled) revert TenderAlreadyCancelled(_tenderId);
        if (tender.finalized) revert TenderAlreadyFinalized(_tenderId);
        if (block.timestamp > tender.commitDeadline) {
            revert InvalidTenderPhase(_tenderId, TenderPhase.Commit, _getPhase(_tenderId));
        }
        _;
    }

    /**
     * @notice Ensures the tender is active and within its Reveal window: (commitDeadline, revealDeadline].
     * @param _tenderId ID of the tender.
     */
    modifier inRevealPhase(uint256 _tenderId) {
        Tender storage tender = tenders[_tenderId];
        if (tender.cancelled) revert TenderAlreadyCancelled(_tenderId);
        if (tender.finalized) revert TenderAlreadyFinalized(_tenderId);
        if (block.timestamp <= tender.commitDeadline || block.timestamp > tender.revealDeadline) {
            revert InvalidTenderPhase(_tenderId, TenderPhase.Reveal, _getPhase(_tenderId));
        }
        _;
    }

    /**
     * @notice Ensures the Reveal deadline has strictly elapsed: (revealDeadline, +infinity).
     * @param _tenderId ID of the tender.
     */
    modifier afterRevealPhase(uint256 _tenderId) {
        Tender storage tender = tenders[_tenderId];
        if (tender.cancelled) revert TenderAlreadyCancelled(_tenderId);
        if (block.timestamp <= tender.revealDeadline) {
            revert InvalidTenderPhase(_tenderId, TenderPhase.AwaitingFinalization, _getPhase(_tenderId));
        }
        _;
    }

    // =========================================================================
    //                               CONSTRUCTOR
    // =========================================================================

    /**
     * @notice Initializes the contract, assigning DEFAULT_ADMIN_ROLE and BUYER_ROLE to the deployer
     *         and setting BUYER_ROLE as the admin of VENDOR_ROLE for streamlined KYB onboarding.
     */
    constructor() {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(BUYER_ROLE, msg.sender);
        _setRoleAdmin(VENDOR_ROLE, BUYER_ROLE);
    }

    // =========================================================================
    //                        ROLE & REGISTRY MANAGEMENT
    // =========================================================================

    /**
     * @notice Authorizes an additional Enterprise Buyer account.
     * @param _buyer Address to be granted BUYER_ROLE.
     */
    function grantBuyerRole(address _buyer) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (_buyer == address(0)) revert ZeroAddress();
        _grantRole(BUYER_ROLE, _buyer);
        emit BuyerAuthorized(_buyer, msg.sender, block.timestamp);
    }

    /**
     * @notice Revokes Enterprise Buyer privileges from an address.
     * @param _buyer Address whose BUYER_ROLE will be revoked.
     */
    function revokeBuyerRole(address _buyer) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (_buyer == address(0)) revert ZeroAddress();
        _revokeRole(BUYER_ROLE, _buyer);
        emit BuyerRevoked(_buyer, msg.sender, block.timestamp);
    }

    /**
     * @notice Registers a single KYB-verified vendor with its legal entity name.
     * @param _vendor Wallet address of the vendor.
     * @param _companyName Legal corporate name of the vendor.
     */
    function registerVendor(
        address _vendor,
        string calldata _companyName
    ) external onlyRole(BUYER_ROLE) {
        _registerVendorInternal(_vendor, _companyName);
    }

    /**
     * @notice Batch-registers multiple vendors in a single transaction.
     * @param _vendors Array of vendor wallet addresses.
     * @param _companyNames Array of corresponding legal corporate names.
     */
    function batchRegisterVendors(
        address[] calldata _vendors,
        string[] calldata _companyNames
    ) external onlyRole(BUYER_ROLE) {
        uint256 len = _vendors.length;
        if (len != _companyNames.length) revert ArrayLengthMismatch();

        for (uint256 i = 0; i < len; ) {
            _registerVendorInternal(_vendors[i], _companyNames[i]);
            unchecked {
                ++i;
            }
        }
    }

    /**
     * @notice Revokes a vendor's registration from participating in future bids.
     * @dev Existing committed bids remain revealable and refundable to prevent buyer censorship.
     * @param _vendor Wallet address of the vendor to revoke.
     */
    function revokeVendor(address _vendor) external onlyRole(BUYER_ROLE) {
        if (_vendor == address(0)) revert ZeroAddress();
        _revokeRole(VENDOR_ROLE, _vendor);
        emit VendorRevoked(_vendor, msg.sender, block.timestamp);
    }

    // =========================================================================
    //                     PHASE 1: TENDER CREATION & CANCEL
    // =========================================================================

    /**
     * @notice Creates a new sealed-bid B2B procurement tender and anchors its RKS IPFS CID.
     * @param _title Descriptive title of the procurement package.
     * @param _rksIpfsCid IPFS Content Identifier (CID) of the uploaded RKS PDF specification.
     * @param _maxBudget Maximum allowable owner estimate (HPS / pagu anggaran) in wei.
     * @param _bidBond Mandatory refundable security deposit required per bidder in wei.
     * @param _commitDuration Duration of the sealed Commit phase in seconds.
     * @param _revealDuration Duration of the Reveal phase in seconds after Commit closes.
     * @return tenderId Newly created tender ID.
     */
    function createTender(
        string calldata _title,
        string calldata _rksIpfsCid,
        uint256 _maxBudget,
        uint256 _bidBond,
        uint256 _commitDuration,
        uint256 _revealDuration
    ) external onlyRole(BUYER_ROLE) returns (uint256 tenderId) {
        if (bytes(_title).length == 0) revert EmptyTitle();
        if (bytes(_rksIpfsCid).length == 0) revert EmptyIpfsCid();
        if (_maxBudget == 0) revert ZeroMaxBudget();
        if (_bidBond == 0) revert ZeroBidBond();
        if (_commitDuration == 0 || _revealDuration == 0) revert InvalidDuration();

        tenderCount += 1;
        tenderId = tenderCount;

        uint256 commitDeadline = block.timestamp + _commitDuration;
        uint256 revealDeadline = commitDeadline + _revealDuration;

        tenders[tenderId] = Tender({
            id: tenderId,
            buyer: msg.sender,
            title: _title,
            rksIpfsCid: _rksIpfsCid,
            maxBudget: _maxBudget,
            bidBond: _bidBond,
            createdAt: block.timestamp,
            commitDeadline: commitDeadline,
            revealDeadline: revealDeadline,
            totalBids: 0,
            revealedCount: 0,
            totalBondEscrowed: 0,
            winningVendor: address(0),
            lowestValidBid: 0,
            winningBidOrder: 0,
            finalized: false,
            cancelled: false
        });

        emit TenderCreated(
            tenderId,
            msg.sender,
            _title,
            _rksIpfsCid,
            _maxBudget,
            _bidBond,
            commitDeadline,
            revealDeadline
        );
    }

    /**
     * @notice Cancels an active tender strictly during the Commit phase before any bid is revealed.
     * @dev Prevents buyer collusion/abortion after observing competitor prices in the Reveal phase.
     *      Committed vendors may immediately pull-withdraw their Bid Bonds via `withdrawBidBond`.
     * @param _tenderId ID of the tender to cancel.
     * @param _reason Auditable justification for cancelling the tender.
     */
    function cancelTender(
        uint256 _tenderId,
        string calldata _reason
    ) external tenderExists(_tenderId) onlyBuyer(_tenderId) inCommitPhase(_tenderId) {
        if (bytes(_reason).length == 0) revert EmptyReason();

        tenders[_tenderId].cancelled = true;
        emit TenderCancelled(_tenderId, msg.sender, _reason, block.timestamp);
    }

    // =========================================================================
    //                     PHASE 2: SEALED BID COMMITMENT
    // =========================================================================

    /**
     * @notice Submits a sealed bid commitment hash, anchors the technical proposal IPFS CID,
     *         and escrows the exact mandatory Bid Bond in native coins.
     * @dev Plaintext bid prices are NEVER sent on-chain in this phase.
     *      The hash MUST equal `keccak256(abi.encodePacked(bidAmount, secretSalt, msg.sender))`.
     *      Binding `msg.sender` inside the hash prevents mempool front-running / commitment copying.
     * @param _tenderId Target tender ID.
     * @param _commitmentHash Pre-computed Keccak-256 hash of `(bidAmount, secretSalt, msg.sender)`.
     * @param _proposalIpfsCid IPFS CID of the vendor's technical proposal PDF (without price).
     */
    function commitBid(
        uint256 _tenderId,
        bytes32 _commitmentHash,
        string calldata _proposalIpfsCid
    )
        external
        payable
        tenderExists(_tenderId)
        notBuyer(_tenderId)
        onlyRegisteredVendor
        inCommitPhase(_tenderId)
        nonReentrant
    {
        if (_commitmentHash == bytes32(0)) revert ZeroCommitmentHash();
        if (bytes(_proposalIpfsCid).length == 0) revert EmptyIpfsCid();

        Bid storage bid = bids[_tenderId][msg.sender];
        if (bid.committed) revert AlreadyCommitted(_tenderId, msg.sender);

        Tender storage tender = tenders[_tenderId];
        if (msg.value != tender.bidBond) {
            revert IncorrectBidBond(tender.bidBond, msg.value);
        }

        tender.totalBids += 1;
        tender.totalBondEscrowed += msg.value;

        bids[_tenderId][msg.sender] = Bid({
            commitmentHash: _commitmentHash,
            proposalIpfsCid: _proposalIpfsCid,
            bondDeposited: msg.value,
            revealedAmount: 0,
            committedAt: block.timestamp,
            bidOrder: tender.totalBids,
            committed: true,
            revealed: false,
            bondResolved: false,
            bondStatus: BondStatus.Escrowed
        });

        tenderBidders[_tenderId].push(msg.sender);

        emit BidCommitted(
            _tenderId,
            msg.sender,
            _commitmentHash,
            _proposalIpfsCid,
            msg.value,
            tender.totalBids,
            block.timestamp
        );
    }

    // =========================================================================
    //                     PHASE 3: TRANSPARENT BID REVEAL
    // =========================================================================

    /**
     * @notice Reveals a previously committed bid by supplying the plaintext `bidAmount` and `secretSalt`.
     * @dev Verifies cryptographic hash integrity (`keccak256`), enforces `0 < bidAmount <= maxBudget`,
     *      and updates the leading lowest valid bidder deterministically (using earliest `bidOrder`
     *      as tie-breaker when two bids have identical prices).
     * @param _tenderId Target tender ID.
     * @param _bidAmount Exact bid price in wei used when generating the commitment hash.
     * @param _secretSalt 32-byte secret salt used when generating the commitment hash.
     */
    function revealBid(
        uint256 _tenderId,
        uint256 _bidAmount,
        bytes32 _secretSalt
    )
        external
        tenderExists(_tenderId)
        notBuyer(_tenderId)
        inRevealPhase(_tenderId)
        nonReentrant
    {
        Bid storage bid = bids[_tenderId][msg.sender];
        if (!bid.committed) revert BidNotCommitted(_tenderId, msg.sender);
        if (bid.revealed) revert BidAlreadyRevealed(_tenderId, msg.sender);

        bytes32 computedHash = keccak256(abi.encodePacked(_bidAmount, _secretSalt, msg.sender));
        if (computedHash != bid.commitmentHash) {
            revert CommitmentMismatch(bid.commitmentHash, computedHash);
        }

        if (_bidAmount == 0) revert ZeroBidAmount();

        Tender storage tender = tenders[_tenderId];
        if (_bidAmount > tender.maxBudget) {
            revert BidExceedsMaxBudget(_bidAmount, tender.maxBudget);
        }

        bid.revealed = true;
        bid.revealedAmount = _bidAmount;
        tender.revealedCount += 1;

        bool isNewLowest = false;
        if (
            tender.winningVendor == address(0) ||
            _bidAmount < tender.lowestValidBid ||
            (_bidAmount == tender.lowestValidBid && bid.bidOrder < tender.winningBidOrder)
        ) {
            tender.winningVendor = msg.sender;
            tender.lowestValidBid = _bidAmount;
            tender.winningBidOrder = bid.bidOrder;
            isNewLowest = true;
        }

        emit BidRevealed(_tenderId, msg.sender, _bidAmount, isNewLowest, block.timestamp);
    }

    // =========================================================================
    //                 PHASE 4: FINALIZATION, REFUND & SLASHING
    // =========================================================================

    /**
     * @notice Officially finalizes a tender after the Reveal deadline and emits the winning award event.
     * @dev Note that honest vendors' Bid Bond withdrawals depend only on `afterRevealPhase` and `bid.revealed`,
     *      so a non-responsive buyer cannot grief or lock honest vendors' deposits.
     * @param _tenderId ID of the tender to finalize.
     */
    function finalizeTender(
        uint256 _tenderId
    ) external tenderExists(_tenderId) onlyBuyer(_tenderId) afterRevealPhase(_tenderId) {
        Tender storage tender = tenders[_tenderId];
        if (tender.finalized) revert TenderAlreadyFinalized(_tenderId);

        tender.finalized = true;

        uint256 winningBid = tender.winningVendor == address(0) ? 0 : tender.lowestValidBid;

        emit TenderFinalized(
            _tenderId,
            tender.winningVendor,
            winningBid,
            tender.revealedCount,
            tender.totalBids,
            block.timestamp
        );
    }

    /**
     * @notice Allows an honest vendor who revealed their bid (or any committed vendor if tender was cancelled)
     *         to pull-withdraw their escrowed Bid Bond.
     * @dev Strictly implements the Pull-over-Push and Checks-Effects-Interactions patterns with `nonReentrant`.
     * @param _tenderId ID of the tender from which to claim the Bid Bond refund.
     */
    function withdrawBidBond(
        uint256 _tenderId
    ) external tenderExists(_tenderId) nonReentrant {
        Tender storage tender = tenders[_tenderId];
        Bid storage bid = bids[_tenderId][msg.sender];

        if (!bid.committed) revert BidNotCommitted(_tenderId, msg.sender);
        if (bid.bondResolved) revert BondAlreadyResolved(_tenderId, msg.sender);

        if (!tender.cancelled) {
            if (block.timestamp <= tender.revealDeadline) {
                revert InvalidTenderPhase(
                    _tenderId,
                    TenderPhase.AwaitingFinalization,
                    _getPhase(_tenderId)
                );
            }
            if (!bid.revealed) revert BidNotRevealed(_tenderId, msg.sender);
        }

        uint256 refundAmount = bid.bondDeposited;

        // Effects before external call (Checks-Effects-Interactions)
        bid.bondResolved = true;
        bid.bondStatus = BondStatus.Refunded;
        tender.totalBondEscrowed -= refundAmount;

        emit BidBondRefunded(_tenderId, msg.sender, refundAmount, block.timestamp);

        // Interaction
        (bool success, ) = payable(msg.sender).call{value: refundAmount}("");
        if (!success) revert TransferFailed(msg.sender, refundAmount);
    }

    /**
     * @notice Slashes the Bid Bond of a single vendor who committed a bid but failed to reveal it on time.
     * @dev O(1) per call to guarantee immunity against unbounded array loop gas limits.
     *      Forfeited funds are pulled by the Enterprise Buyer as breach compensation.
     * @param _tenderId ID of the tender.
     * @param _vendor Address of the defaulting vendor to slash.
     */
    function slashBidBond(
        uint256 _tenderId,
        address _vendor
    )
        external
        tenderExists(_tenderId)
        onlyBuyer(_tenderId)
        afterRevealPhase(_tenderId)
        nonReentrant
    {
        Bid storage bid = bids[_tenderId][_vendor];
        if (!bid.committed) revert BidNotCommitted(_tenderId, _vendor);
        if (bid.revealed) revert CannotSlashRevealedBid(_tenderId, _vendor);
        if (bid.bondResolved) revert BondAlreadyResolved(_tenderId, _vendor);

        uint256 slashAmount = bid.bondDeposited;

        // Effects before external call
        bid.bondResolved = true;
        bid.bondStatus = BondStatus.Slashed;
        tenders[_tenderId].totalBondEscrowed -= slashAmount;

        emit BidBondSlashed(_tenderId, _vendor, msg.sender, slashAmount, block.timestamp);

        // Interaction
        (bool success, ) = payable(msg.sender).call{value: slashAmount}("");
        if (!success) revert TransferFailed(msg.sender, slashAmount);
    }

    /**
     * @notice Convenience function for the Enterprise Buyer to slash all unresolved non-revealing
     *         vendors in a single transaction for typical B2B tender sizes.
     * @param _tenderId ID of the tender.
     * @return totalSlashed Total forfeited Bid Bond amount transferred to the buyer.
     */
    function slashAllNonRevealed(
        uint256 _tenderId
    )
        external
        tenderExists(_tenderId)
        onlyBuyer(_tenderId)
        afterRevealPhase(_tenderId)
        nonReentrant
        returns (uint256 totalSlashed)
    {
        Tender storage tender = tenders[_tenderId];
        address[] storage bidders = tenderBidders[_tenderId];
        uint256 len = bidders.length;

        for (uint256 i = 0; i < len; ) {
            address vendor = bidders[i];
            Bid storage bid = bids[_tenderId][vendor];

            if (bid.committed && !bid.revealed && !bid.bondResolved) {
                uint256 amount = bid.bondDeposited;
                bid.bondResolved = true;
                bid.bondStatus = BondStatus.Slashed;
                totalSlashed += amount;

                emit BidBondSlashed(_tenderId, vendor, msg.sender, amount, block.timestamp);
            }

            unchecked {
                ++i;
            }
        }

        if (totalSlashed == 0) revert NothingToSlash(_tenderId);

        tender.totalBondEscrowed -= totalSlashed;

        (bool success, ) = payable(msg.sender).call{value: totalSlashed}("");
        if (!success) revert TransferFailed(msg.sender, totalSlashed);
    }

    // =========================================================================
    //                            VIEW / PURE HELPERS
    // =========================================================================

    /**
     * @notice Returns complete metadata and live computed phase for a tender.
     * @param _tenderId ID of the tender.
     * @return TenderView struct containing tender details and current phase.
     */
    function getTender(
        uint256 _tenderId
    ) external view tenderExists(_tenderId) returns (TenderView memory) {
        return _buildTenderView(_tenderId);
    }

    /**
     * @notice Returns a paginated slice of tenders for safe frontend listing without RPC gas spikes.
     * @param _offset Zero-based starting index (mapped to tenderId = _offset + 1).
     * @param _limit Maximum number of tenders to return.
     * @return items Array of TenderView structs.
     */
    function getTenders(
        uint256 _offset,
        uint256 _limit
    ) external view returns (TenderView[] memory items) {
        if (_offset >= tenderCount || _limit == 0) {
            return new TenderView[](0);
        }

        uint256 available = tenderCount - _offset;
        uint256 count = _limit < available ? _limit : available;
        items = new TenderView[](count);

        for (uint256 i = 0; i < count; ) {
            items[i] = _buildTenderView(_offset + i + 1);
            unchecked {
                ++i;
            }
        }
    }

    /**
     * @notice Returns the bid commitment and settlement record for a vendor on a specific tender.
     * @param _tenderId ID of the tender.
     * @param _vendor Address of the vendor.
     * @return Bid struct.
     */
    function getBid(
        uint256 _tenderId,
        address _vendor
    ) external view tenderExists(_tenderId) returns (Bid memory) {
        return bids[_tenderId][_vendor];
    }

    /**
     * @notice Returns the list of all vendor addresses that committed bids to `_tenderId`.
     * @param _tenderId ID of the tender.
     * @return Array of bidder addresses.
     */
    function getTenderBidders(
        uint256 _tenderId
    ) external view tenderExists(_tenderId) returns (address[] memory) {
        return tenderBidders[_tenderId];
    }

    /**
     * @notice Returns the current lifecycle phase of a tender.
     * @param _tenderId ID of the tender.
     * @return Current TenderPhase enum value.
     */
    function getTenderPhase(
        uint256 _tenderId
    ) external view tenderExists(_tenderId) returns (TenderPhase) {
        return _getPhase(_tenderId);
    }

    /**
     * @notice Returns role flags for any address in a single RPC call for frontend role detection.
     * @param _account Wallet address to inspect.
     * @return isAdmin True if account holds DEFAULT_ADMIN_ROLE.
     * @return isBuyer True if account holds BUYER_ROLE.
     * @return isVendor True if account holds VENDOR_ROLE.
     */
    function getRoleStatus(
        address _account
    ) external view returns (bool isAdmin, bool isBuyer, bool isVendor) {
        isAdmin = hasRole(DEFAULT_ADMIN_ROLE, _account);
        isBuyer = hasRole(BUYER_ROLE, _account);
        isVendor = hasRole(VENDOR_ROLE, _account);
    }

    /**
     * @notice Pure helper matching the contract's exact commitment hash derivation formula.
     * @dev Intended for off-chain `eth_call` verification by auditors and unit tests.
     *      Never pass secret preimages via an on-chain state-changing transaction during Commit phase!
     * @param _bidAmount Bid amount in wei.
     * @param _secretSalt 32-byte secret salt.
     * @param _vendor Vendor wallet address.
     * @return Keccak-256 commitment hash.
     */
    function computeCommitmentHash(
        uint256 _bidAmount,
        bytes32 _secretSalt,
        address _vendor
    ) external pure returns (bytes32) {
        return keccak256(abi.encodePacked(_bidAmount, _secretSalt, _vendor));
    }

    // =========================================================================
    //                            INTERNAL HELPERS
    // =========================================================================

    function _registerVendorInternal(
        address _vendor,
        string calldata _companyName
    ) internal {
        if (_vendor == address(0)) revert ZeroAddress();
        if (bytes(_companyName).length == 0) revert EmptyCompanyName();

        _grantRole(VENDOR_ROLE, _vendor);
        vendorCompanyNames[_vendor] = _companyName;

        emit VendorRegistered(_vendor, msg.sender, _companyName, block.timestamp);
    }

    function _getPhase(uint256 _tenderId) internal view returns (TenderPhase) {
        Tender storage tender = tenders[_tenderId];
        if (tender.cancelled) return TenderPhase.Cancelled;
        if (tender.finalized) return TenderPhase.Finalized;
        if (block.timestamp <= tender.commitDeadline) return TenderPhase.Commit;
        if (block.timestamp <= tender.revealDeadline) return TenderPhase.Reveal;
        return TenderPhase.AwaitingFinalization;
    }

    function _buildTenderView(uint256 _tenderId) internal view returns (TenderView memory) {
        Tender storage t = tenders[_tenderId];
        return TenderView({
            id: t.id,
            buyer: t.buyer,
            title: t.title,
            rksIpfsCid: t.rksIpfsCid,
            maxBudget: t.maxBudget,
            bidBond: t.bidBond,
            createdAt: t.createdAt,
            commitDeadline: t.commitDeadline,
            revealDeadline: t.revealDeadline,
            totalBids: t.totalBids,
            revealedCount: t.revealedCount,
            totalBondEscrowed: t.totalBondEscrowed,
            winningVendor: t.winningVendor,
            lowestValidBid: t.lowestValidBid,
            finalized: t.finalized,
            cancelled: t.cancelled,
            currentPhase: _getPhase(_tenderId)
        });
    }

    // =========================================================================
    //                         REJECT DIRECT TRANSFERS
    // =========================================================================

    /**
     * @notice Rejects accidental plain native coin transfers without function calldata.
     */
    receive() external payable {
        revert DirectTransferNotAllowed();
    }

    /**
     * @notice Rejects unknown function calls or accidental native coin transfers with invalid calldata.
     */
    fallback() external payable {
        revert DirectTransferNotAllowed();
    }
}
