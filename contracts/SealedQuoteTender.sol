// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, euint32, euint64, ebool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title SealedQuoteTender — confidential procurement with Vickrey pricing
/// @notice A buyer opens a tender with a public ceiling. Vendors submit
///         FHE-encrypted quotes. The contract tracks the lowest and
///         second-lowest quote incrementally on ciphertexts, so no quote
///         is ever revealed during bidding. After the deadline only the
///         winner index and the second-lowest price (the Vickrey price the
///         winner pays) are made publicly decryptable. Losing quotes stay
///         encrypted forever — not even the buyer can read them. Each
///         vendor can user-decrypt its own quote at any time (ACL grant).
/// @dev    Reverse (lowest-bid) + Vickrey (second price) design, distinct
///         from Zama's first-price BlindAuction example: no token transfer,
///         award = publication of winner + Vickrey price. Quotes are
///         clamped to the ceiling and floored at 1 inside the FHE domain,
///         so an out-of-range quote cannot break the auction invariant.
///         With fewer than two vendors the price is the ceiling.
///         Ties keep the earliest vendor (strict FHE.lt).
contract SealedQuoteTender is ZamaBscConfig {
    struct Tender {
        address owner;
        string title;
        uint64 deadline;
        uint64 ceiling;
        uint32 vendorCount;
        bool closed;
        bool finalized;
        address winner;
        uint64 winningPrice;
        euint64 lowest;
        euint64 second;
        euint32 lowestIdx;
        address[] vendors;
        mapping(address => bool) hasQuoted;
        mapping(address => euint64) quotes;
    }

    Tender[] private _tenders;

    event TenderCreated(uint256 indexed id, address indexed owner, string title, uint64 deadline, uint64 ceiling);
    event QuoteSubmitted(uint256 indexed id, address indexed vendor, uint32 vendorIndex);
    event TenderClosed(uint256 indexed id, uint32 vendorCount);
    event TenderFinalized(uint256 indexed id, address indexed winner, uint64 winningPrice);

    error InvalidDeadline();
    error InvalidCeiling();
    error TenderNotFound();
    error BiddingClosed();
    error AlreadyQuoted();
    error DeadlineNotReached();
    error NoQuotes();
    error AlreadyClosed();
    error NotClosed();
    error AlreadyFinalized();

    /// @notice Open a tender. `ceiling` is the maximum acceptable price
    ///         (public); quotes above it are clamped to it under FHE.
    function createTender(string calldata title, uint64 deadline, uint64 ceiling) external returns (uint256 id) {
        if (deadline <= block.timestamp) revert InvalidDeadline();
        if (ceiling == 0) revert InvalidCeiling();

        id = _tenders.length;
        Tender storage t = _tenders.push();
        t.owner = msg.sender;
        t.title = title;
        t.deadline = deadline;
        t.ceiling = ceiling;
        // Invariant seed: lowest = second = ceiling, winner index 0.
        // The first quote below the ceiling replaces `lowest` and pushes
        // the ceiling into `second`; a lone vendor therefore pays ceiling.
        t.lowest = FHE.asEuint64(ceiling);
        t.second = FHE.asEuint64(ceiling);
        t.lowestIdx = FHE.asEuint32(0);
        FHE.allowThis(t.lowest);
        FHE.allowThis(t.second);
        FHE.allowThis(t.lowestIdx);

        emit TenderCreated(id, msg.sender, title, deadline, ceiling);
    }

    /// @notice Submit one encrypted quote per vendor address.
    function submitQuote(uint256 id, externalEuint64 encryptedQuote, bytes calldata inputProof) external {
        Tender storage t = _get(id);
        if (t.closed || block.timestamp >= t.deadline) revert BiddingClosed();
        if (t.hasQuoted[msg.sender]) revert AlreadyQuoted();

        euint64 quote = FHE.fromExternal(encryptedQuote, inputProof);
        quote = FHE.max(quote, 1); // zero guard
        quote = FHE.min(quote, t.ceiling); // ceiling clamp

        uint32 idx = t.vendorCount;
        ebool isNewLowest = FHE.lt(quote, t.lowest);
        euint64 newSecond = FHE.select(isNewLowest, t.lowest, FHE.min(t.second, quote));
        euint64 newLowest = FHE.select(isNewLowest, quote, t.lowest);
        euint32 newLowestIdx = FHE.select(isNewLowest, FHE.asEuint32(idx), t.lowestIdx);

        t.second = newSecond;
        t.lowest = newLowest;
        t.lowestIdx = newLowestIdx;
        FHE.allowThis(t.second);
        FHE.allowThis(t.lowest);
        FHE.allowThis(t.lowestIdx);

        t.quotes[msg.sender] = quote;
        FHE.allowThis(quote);
        FHE.allow(quote, msg.sender); // vendor can user-decrypt its own quote

        t.hasQuoted[msg.sender] = true;
        t.vendors.push(msg.sender);
        t.vendorCount = idx + 1;

        emit QuoteSubmitted(id, msg.sender, idx);
    }

    /// @notice After the deadline anyone may close: only the winner index
    ///         and the Vickrey (second-lowest) price become decryptable.
    function closeTender(uint256 id) external {
        Tender storage t = _get(id);
        if (t.closed) revert AlreadyClosed();
        if (block.timestamp < t.deadline) revert DeadlineNotReached();
        if (t.vendorCount == 0) revert NoQuotes();

        t.closed = true;
        FHE.makePubliclyDecryptable(t.lowestIdx);
        FHE.makePubliclyDecryptable(t.second);

        emit TenderClosed(id, t.vendorCount);
    }

    /// @notice Publish winner + Vickrey price. `abiEncodedCleartexts` and
    ///         `decryptionProof` come from the relayer public decryption of
    ///         (lowestIdx, second); KMS signatures are verified on-chain.
    function finalizeTender(uint256 id, bytes calldata abiEncodedCleartexts, bytes calldata decryptionProof)
        external
    {
        Tender storage t = _get(id);
        if (!t.closed) revert NotClosed();
        if (t.finalized) revert AlreadyFinalized();

        bytes32[] memory handles = new bytes32[](2);
        handles[0] = euint32.unwrap(t.lowestIdx);
        handles[1] = euint64.unwrap(t.second);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        (uint32 winnerIdx, uint64 price) = abi.decode(abiEncodedCleartexts, (uint32, uint64));
        t.winner = t.vendors[winnerIdx];
        t.winningPrice = price;
        t.finalized = true;

        emit TenderFinalized(id, t.winner, price);
    }

    // --- Views -----------------------------------------------------------

    function tenderCount() external view returns (uint256) {
        return _tenders.length;
    }

    function getTender(uint256 id)
        external
        view
        returns (
            address owner,
            string memory title,
            uint64 deadline,
            uint64 ceiling,
            uint32 vendorCount,
            bool closed,
            bool finalized,
            address winner,
            uint64 winningPrice
        )
    {
        Tender storage t = _get(id);
        return (t.owner, t.title, t.deadline, t.ceiling, t.vendorCount, t.closed, t.finalized, t.winner, t.winningPrice);
    }

    function vendorAt(uint256 id, uint32 index) external view returns (address) {
        return _get(id).vendors[index];
    }

    function hasQuoted(uint256 id, address vendor) external view returns (bool) {
        return _get(id).hasQuoted[vendor];
    }

    /// @notice Handle of a vendor's own (clamped) quote, for user-decrypt.
    function quoteHandle(uint256 id, address vendor) external view returns (bytes32) {
        return euint64.unwrap(_get(id).quotes[vendor]);
    }

    /// @notice Handles to public-decrypt after close: (lowestIdx, second).
    function resultHandles(uint256 id) external view returns (bytes32 lowestIdx, bytes32 second) {
        Tender storage t = _get(id);
        return (euint32.unwrap(t.lowestIdx), euint64.unwrap(t.second));
    }

    function _get(uint256 id) internal view returns (Tender storage) {
        if (id >= _tenders.length) revert TenderNotFound();
        return _tenders[id];
    }
}
