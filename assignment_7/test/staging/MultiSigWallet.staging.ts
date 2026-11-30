import { expect } from "chai";
import { network } from "hardhat";

/**
 * @title MultiSigWallet Staging & Post-Deployment Test Suite
 *
 * Usage:
 *   MULTISIG_ADDRESS="0x..." npx hardhat test test/staging/MultiSigWallet.staging.ts --network sepolia
 */
describe("MultiSigWallet (Live Staging Verification)", function () {
  this.timeout(120_000);

  const CONTRACT_ADDRESS = process.env.MULTISIG_ADDRESS;

  let ethers: any;
  let multiSig: any;
  let deployer: any;
  let owners: string[];
  let threshold: bigint;

  before(async function () {
    if (!CONTRACT_ADDRESS || !CONTRACT_ADDRESS.startsWith("0x") || CONTRACT_ADDRESS.length !== 42) {
      console.log(
        "    ℹ Skipping staging tests: MULTISIG_ADDRESS not set. (Set MULTISIG_ADDRESS=0x... to run on testnet)"
      );
      this.skip();
    }

    const connection = await network.getOrCreate();
    ethers = connection.ethers;

    const [signer] = await ethers.getSigners();
    deployer = signer;

    multiSig = await ethers.getContractAt("MultiSigWallet", CONTRACT_ADDRESS);

    const bytecode = await ethers.provider.getCode(CONTRACT_ADDRESS);
    expect(bytecode, `No contract deployed at target address ${CONTRACT_ADDRESS}`).to.not.equal(
      "0x"
    );

    owners = await multiSig.getOwners();
    threshold = await multiSig.numConfirmationsRequired();
  });

  describe("1. Architectural & Cryptographic Invariants", function () {
    it("should have at least one registered owner", function () {
      expect(owners.length).to.be.greaterThan(0);
    });

    it("should enforce a valid, reachable confirmation threshold (0 < threshold <= owners.length)", function () {
      expect(threshold).to.be.greaterThan(0n);
      expect(threshold).to.be.lessThanOrEqual(BigInt(owners.length));
    });

    it("should verify bidirectional integrity of the isOwner mapping", async function () {
      for (const owner of owners) {
        expect(ethers.isAddress(owner), `Invalid owner address: ${owner}`).to.be.true;
        expect(owner, "Owner address must not be zero address").to.not.equal(ethers.ZeroAddress);

        const isRegistered = await multiSig.isOwner(owner);
        expect(isRegistered, `Owner ${owner} reported false in isOwner mapping`).to.be.true;
      }
    });

    it("should confirm the zero address is not marked as an owner", async function () {
      const isZeroOwner = await multiSig.isOwner(ethers.ZeroAddress);
      expect(isZeroOwner).to.be.false;
    });

    it("should ensure no duplicate addresses exist in the owners array", function () {
      const uniqueOwners = new Set(owners.map((a) => a.toLowerCase()));
      expect(uniqueOwners.size).to.equal(owners.length);
    });
  });

  describe("2. Security & Access Control Enforcement", function () {
    it("should reject direct external calls to addOwner with custom error NotWallet()", async function () {
      if (!deployer) this.skip();

      const randomAddress = ethers.Wallet.createRandom().address;
      await expect(multiSig.connect(deployer).addOwner(randomAddress))
        .to.be.revertedWithCustomError(multiSig, "NotWallet");
    });

    it("should reject direct external calls to removeOwner with custom error NotWallet()", async function () {
      if (!deployer) this.skip();

      await expect(multiSig.connect(deployer).removeOwner(owners[0]))
        .to.be.revertedWithCustomError(multiSig, "NotWallet");
    });

    it("should reject direct external calls to changeThreshold with custom error NotWallet()", async function () {
      if (!deployer) this.skip();

      await expect(multiSig.connect(deployer).changeThreshold(1n))
        .to.be.revertedWithCustomError(multiSig, "NotWallet");
    });
  });

  describe("3. Storage & State Health Checks", function () {
    it("should have a non-negative contract balance", async function () {
      const balance = await ethers.provider.getBalance(CONTRACT_ADDRESS);
      expect(balance).to.be.greaterThanOrEqual(0n);
    });

    it("should maintain valid, readable transaction records", async function () {
      const count = await multiSig.getTransactionCount();
      expect(count).to.be.greaterThanOrEqual(0n);

      if (count > 0n) {
        const latestTxIndex = count - 1n;
        const tx = await multiSig.getTransaction(latestTxIndex);

        expect(ethers.isAddress(tx.to)).to.be.true;
        expect(tx.value).to.be.greaterThanOrEqual(0n);
        expect(typeof tx.executed).to.equal("boolean");
        expect(tx.numConfirmations).to.be.greaterThanOrEqual(0n);
        expect(tx.numConfirmations).to.be.lessThanOrEqual(BigInt(owners.length));
      }
    });

    it("should revert on out-of-bounds getTransaction with custom error TxDoesNotExist", async function () {
      const count = await multiSig.getTransactionCount();
      const outOfBoundsIndex = count + 9999n;

      await expect(multiSig.getTransaction(outOfBoundsIndex))
        .to.be.revertedWithCustomError(multiSig, "TxDoesNotExist")
        .withArgs(outOfBoundsIndex);
    });
  });
});
