import { network } from "hardhat";

async function main() {
  const { ethers, networkName } = await network.getOrCreate();

  // Enforce Sepolia testnet only
  if (networkName !== "sepolia") {
    console.error(`\n Error: This script is restricted to Sepolia testnet only.`);
    console.error(`   Currently connected network: '${networkName}'`);
    console.error(`   Run with: npx hardhat run scripts/interact.ts --network sepolia\n`);
    process.exit(1);
  }

  const signers = await ethers.getSigners();
  if (signers.length === 0) {
    throw new Error(`No signer accounts found for network '${networkName}'.`);
  }

  const deployer = signers[0];
  console.log(`\n========================================`);
  console.log(`Connected Network : ${networkName}`);
  console.log(`Active Caller     : ${deployer.address}`);
  console.log(`Available Signers : ${signers.length}`);
  console.log(`========================================\n`);

  const targetAddress = "0xCFc8fF08372D14f87E40f127371871AA6DBFF9fc";

  if (!ethers.isAddress(targetAddress)) {
    throw new Error(`Invalid contract address provided: ${targetAddress}`);
  }

  const multiSig = await ethers.getContractAt("MultiSigWallet", targetAddress);

  // Helper to extract txIndex directly from the SubmitTransaction receipt event
  function getTxIndexFromReceipt(receipt: any): bigint {
    for (const log of receipt.logs) {
      try {
        const parsed = multiSig.interface.parseLog(log);
        if (parsed && parsed.name === "SubmitTransaction") {
          return BigInt(parsed.args.txIndex);
        }
      } catch {
        // Skip logs not belonging to this event
      }
    }
    throw new Error("SubmitTransaction event was not found in transaction receipt.");
  }

  async function waitForRpcSync(txIndex: bigint, label: string) {
    while (true) {
      try {
        const count = await multiSig.getTransactionCount();
        if (count > txIndex) break;
      } catch {}
      console.log(`   Waiting for RPC node to index ${label} #${txIndex}...`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }

  const owners: string[] = await multiSig.getOwners();
  const threshold: bigint = await multiSig.numConfirmationsRequired();
  const walletBalance: bigint = await ethers.provider.getBalance(targetAddress);

  console.log(`--- MultiSig Status ---`);
  console.log(`Contract Address : ${targetAddress}`);
  console.log(`Wallet Balance   : ${ethers.formatEther(walletBalance)} ETH`);
  console.log(`Threshold        : ${threshold} of ${owners.length} confirmations required`);
  console.log(`Registered Owners:`);
  owners.forEach((owner, idx) => {
    const isSigner = signers.some(
      (s) => s.address.toLowerCase() === owner.toLowerCase()
    );
    console.log(`  [${idx + 1}] ${owner} ${isSigner ? "(Signer in your config)" : ""}`);
  });
  console.log("");

  // ========================================================
  // Phase 1: Submit & Confirm a Test Transfer (0 ETH to self)
  // ========================================================
  // Reuse existing pending transaction if available, otherwise submit a new one
  const totalCount = await multiSig.getTransactionCount();
  let txIndex: bigint | null = null;

  for (let i = 0n; i < totalCount; i++) {
    const [, , , isExec] = await multiSig.getTransaction(i);
    if (!isExec) {
      txIndex = i;
      console.log(`ℹ Found existing pending Transaction #${txIndex}. Proceeding with confirmation & execution.`);
      break;
    }
  }

  if (txIndex === null) {
    const targetRecipient = deployer.address;
    console.log(`1. Submitting test transaction proposal (send 0 ETH to ${targetRecipient})...`);
    const submitTx = await multiSig.connect(deployer).submitTransaction(
      targetRecipient,
      0n,
      "0x"
    );
    const submitReceipt = await submitTx.wait();
    txIndex = getTxIndexFromReceipt(submitReceipt);
    console.log(`   ✓ Submitted Transaction #${txIndex}`);
    await waitForRpcSync(txIndex, "Transaction");
  }

  // Confirm transaction with all available authorized signers
  console.log(`2. Confirming Transaction #${txIndex}...`);
  for (let i = 0; i < signers.length; i++) {
    const signer = signers[i];
    const isOwner = await multiSig.isOwner(signer.address);
    const hasConfirmed = await multiSig.isConfirmed(txIndex, signer.address);

    if (isOwner && !hasConfirmed) {
      await waitForRpcSync(txIndex, "Transaction");
      const confirmTx = await multiSig.connect(signer).confirmTransaction(txIndex);
      await confirmTx.wait();
      console.log(`   ✓ Confirmed by signer [${i}] (${signer.address})`);
      // Brief wait between signers for block propagation
      await new Promise((resolve) => setTimeout(resolve, 4000));
    } else if (isOwner && hasConfirmed) {
      console.log(`   ✓ Already confirmed by signer [${i}] (${signer.address})`);
    }
  }

  // Check confirmation status
  const [, , , executed, numConfirmations] = await multiSig.getTransaction(txIndex);
  console.log(`   Current confirmations: ${numConfirmations}/${threshold}`);

  // Execute if threshold is reached
  if (numConfirmations >= threshold && !executed) {
    console.log(`3. Executing Transaction #${txIndex}...`);
    const executeTx = await multiSig.connect(deployer).executeTransaction(txIndex);
    await executeTx.wait();
    console.log(`   ✓ Transaction #${txIndex} executed successfully!`);
  } else if (executed) {
    console.log(`   ✓ Transaction #${txIndex} is already executed.`);
  } else {
    console.log(
      `   ℹ Threshold (${threshold}) not yet reached. Needs ${
        threshold - numConfirmations
      } more confirmation(s) before execution.`
    );
  }

  // ========================================================
  // Phase 2: Dynamic Governance (addOwner) — Optional & Controlled
  // ========================================================
  const newOwnerCandidate = process.env.NEW_OWNER_ADDRESS;

  if (newOwnerCandidate && ethers.isAddress(newOwnerCandidate)) {
    console.log(`\n4. Governance Proposal: addOwner(${newOwnerCandidate})...`);

    const alreadyOwner = await multiSig.isOwner(newOwnerCandidate);
    if (alreadyOwner) {
      console.log(`   ℹ Address ${newOwnerCandidate} is already an owner. Skipping addition.`);
    } else {
      const addOwnerCalldata = multiSig.interface.encodeFunctionData("addOwner", [
        newOwnerCandidate,
      ]);

      const govTx = await multiSig.connect(deployer).submitTransaction(
        targetAddress,
        0n,
        addOwnerCalldata
      );
      const govReceipt = await govTx.wait();
      const govTxIndex = getTxIndexFromReceipt(govReceipt);
      console.log(`   ✓ Submitted Governance Proposal #${govTxIndex}`);

      await waitForRpcSync(govTxIndex, "Governance Proposal");

      for (let i = 0; i < signers.length; i++) {
        const signer = signers[i];
        const isOwner = await multiSig.isOwner(signer.address);
        const hasConfirmed = await multiSig.isConfirmed(govTxIndex, signer.address);

        if (isOwner && !hasConfirmed) {
          const confirmTx = await multiSig.connect(signer).confirmTransaction(govTxIndex);
          await confirmTx.wait();
          console.log(`   ✓ Confirmed by signer [${i}] (${signer.address})`);
          await new Promise((resolve) => setTimeout(resolve, 4000));
        }
      }

      const [, , , govExecuted, govNumConfirmations] = await multiSig.getTransaction(govTxIndex);
      console.log(`   Governance confirmations: ${govNumConfirmations}/${threshold}`);

      if (govNumConfirmations >= threshold && !govExecuted) {
        console.log(`5. Executing Governance Proposal #${govTxIndex}...`);
        const executeGovTx = await multiSig.connect(deployer).executeTransaction(govTxIndex);
        await executeGovTx.wait();
        const updatedOwners = await multiSig.getOwners();
        console.log(`   ✓ Governance executed! New total owners: ${updatedOwners.length}`);
      } else {
        console.log(
          `   ℹ Governance Proposal #${govTxIndex} waiting for more confirmations before execution.`
        );
      }
    }
  } else {
    console.log(`\n4. Governance (addOwner):`);
    console.log(`   ℹ Skipped. No random accounts will be added.`);
    console.log(`   To propose a real account, provide NEW_OWNER_ADDRESS:`);
    console.log(`   NEW_OWNER_ADDRESS="0xYourAddress" npx hardhat run scripts/interact.ts --network sepolia`);
  }

  console.log(`\n✓ Sepolia interaction completed.\n`);
}

main().catch((error) => {
  console.error("Execution error:", error);
  process.exitCode = 1;
});
