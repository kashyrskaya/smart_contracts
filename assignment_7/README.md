# Multi-Signature Wallet — Assignment 7

Deployed Address 0xCFc8fF08372D14f87E40f127371871AA6DBFF9fc

## 1. Contract Design

### State Architecture
The contract maintains the following core state variables:
- `address[] public owners`: Dynamic array containing the addresses of all authorized wallet owners.
- `mapping(address => bool) public isOwner`: Lookup mapping to check whether an address is an active owner.
- `uint256 public numConfirmationsRequired`: The minimum number of owner approvals M required to execute a transaction out of N owners.
- `Transaction[] public transactions`: Array of queued transactions awaiting confirmation or already executed.
- `mapping(uint256 => mapping(address => bool)) public isConfirmed`: Nested mapping (`txIndex => owner => confirmed`) tracking individual owner approvals per transaction.

### Transaction Lifecycle

```
       [ Owner ]
           │
           ▼
┌──────────────────────┐
│  submitTransaction   │ ──► Transaction created (executed = false, numConfirmations = 0)
└──────────────────────┘
           │
     ┌─────┴─────────────────────┐
     ▼                           ▼
┌──────────────────────┐   ┌──────────────────────┐
│  confirmTransaction  │   │  revokeConfirmation  │
│(numConfirmations++)  │   │(numConfirmations--)  │
└──────────────────────┘   └──────────────────────┘
           │
           │ (numConfirmations >= numConfirmationsRequired)
           ▼
┌──────────────────────┐
│  executeTransaction  │ ──► Marks executed = true (CEI) -> Low-level .call -> Emits event
└──────────────────────┘
```

1. **Submission (`submitTransaction`)**: Any verified owner submits a proposed transaction specifying destination `to`, ETH `value`, and `data`. The transaction is appended to `transactions` with initial confirmation count `0`.
2. **Confirmation (`confirmTransaction`)**: Owners independently confirm the pending transaction. Each owner may confirm at most once per transaction (`isConfirmed` guard).
3. **Revocation (`revokeConfirmation`)**: An owner who previously confirmed a transaction can revoke their approval before execution occurs, decrementing `numConfirmations`.
4. **Execution (`executeTransaction`)**: Once the transaction accumulates at least `numConfirmationsRequired` approvals, any owner can trigger execution. Following the Checks-Effects-Interactions pattern, the transaction is marked as executed *prior* to triggering the external call.

### Dynamic Self-Governance via `onlyWallet`
All owner management and policy modification functions are gated by the `onlyWallet` modifier. Because `msg.sender` must be `address(this)`, **no external account (not even a majority of owners directly) can invoke `addOwner`, `removeOwner`, or `changeThreshold`**. Instead, any change to owners or the threshold must be submitted as a multi-sig transaction targeting `address(this)` with the encoded function call, confirmed by the requisite threshold of owners, and executed through `executeTransaction`.

## 2. Testing & Deploying

Run all unit and integration tests:
```bash
npx hardhat test
```

Generate full code coverage:
```bash
npx hardhat test --coverage
```
Expected result: **100% Line and Statement Coverage** across `MultiSigWallet.sol`.

Run post-deployment staging tests against a live network (e.g. Sepolia):
```bash
MULTISIG_ADDRESS="0xYourDeployedAddress" npx hardhat test test/staging/MultiSigWallet.staging.ts --network sepolia
```

### Deploying with Hardhat Ignition

#### Custom Parameters (Local or Sepolia)
Create a parameters file (e.g. `ignition-params.json`):
```json
{
  "MultiSigWalletModule": {
    "owners": [
      "0xYourAddress1...",
      "0xYourAddress2...",
      "0xYourAddress3..."
    ],
    "numConfirmationsRequired": 2
  }
}
```
Deploy to Sepolia testnet with/without custom parameters:
```bash
npx hardhat ignition deploy --network sepolia --parameters ignition-params.json ignition/modules/MultiSigWallet.ts
```

### Interaction Script (Sepolia)
Run the interaction script to submit, confirm, and execute a test transaction on Sepolia:
```bash
npx hardhat run scripts/interact.ts --network sepolia
```
To optionally propose adding a real new owner via multi-sig governance:
```bash
NEW_OWNER_ADDRESS="0xYourCandidateAddress" npx hardhat run scripts/interact.ts --network sepolia
```

## 3. Security Considerations

- **Reentrancy Protection (CEI Pattern)**: In `executeTransaction`, the state variable `txn.executed = true` is set before invoking the external `.call`. If the target address attempts to re-enter `executeTransaction`, the `notExecuted` modifier checks `txn.executed` and reverts with `TxAlreadyExecuted`.
- **Access Control**: Core transaction actions (`submitTransaction`, `confirmTransaction`, `revokeConfirmation`, `executeTransaction`) are restricted to valid signers using the `onlyOwner` modifier. Administrative functions (`addOwner`, `removeOwner`, `changeThreshold`) use `onlyWallet` (`msg.sender == address(this)`), blocking direct calls from any external account.
- **Double Confirmation Prevention**: The mapping `isConfirmed[txIndex][owner]` tracks each owner's confirmation. `confirmTransaction` enforces the `notConfirmed` modifier, reverting with `TxAlreadyConfirmed` on duplicate attempts. `revokeConfirmation` checks this mapping to ensure an unconfirmed transaction cannot be decremented.
- **Threshold Invariants and Anti-Bricking**:
  - The constructor requires `0 < numConfirmationsRequired <= owners.length`.
  - `removeOwner` checks `owners.length - 1 >= numConfirmationsRequired`. If removing an owner would leave fewer owners than the required threshold, the transaction reverts with `ThresholdExceedsRemainingOwners`.
  - `changeThreshold` requires `0 < newThreshold <= owners.length`.
- **Zero Address and Duplicate Owner Checks**: The constructor and `addOwner` reject `address(0)` with `InvalidOwnerAddress()` and reject already registered addresses with `OwnerAlreadyExists(owner)`.
- **Safe Low-Level Calls**: Value transfers and contract calls use `.call{value: ...}(data)` instead of `.transfer()` or `.send()`. The boolean `success` flag is checked, and any revert data from the target is bubbled up through the custom error `TxExecutionFailed(txIndex, returnData)`.
- **Gas-Efficient Array Deletion**: `removeOwner` uses the swap-and-pop technique. It replaces the target owner with the last element of `owners` and pops the array, running in $O(1)$ operations instead of shifting elements.
- **Custom Errors**: The contract uses Solidity 0.8 custom errors instead of string `require` statements, reducing bytecode size and deployment/execution gas costs.
