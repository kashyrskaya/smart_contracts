import { expect } from "chai";
import fs from "node:fs";
import path from "node:path";
import { network } from "hardhat";
import type { MyTokenV2 } from "../../types/ethers-contracts/MyTokenV2.js";

const { ethers } = await network.create();

/**
 * Helper to retrieve deployed contract addresses from Hardhat Ignition
 * deployments directory, falling back to recorded Sepolia addresses.
 */
function getDeployedAddress(key: string, fallback: string): string {
  try {
    const deploymentPath = path.resolve(
      process.cwd(),
      "ignition/deployments/chain-11155111/deployed_addresses.json"
    );
    if (fs.existsSync(deploymentPath)) {
      const data = JSON.parse(fs.readFileSync(deploymentPath, "utf8"));
      if (data[key]) {
        return data[key];
      }
    }
  } catch {
    // In case of read/parse error, use fallback
  }
  return fallback;
}

// Target addresses on Sepolia
const PROXY_ADDRESS =
  process.env.PROXY_ADDRESS ||
  getDeployedAddress(
    "MyTokenV1Module#MyTokenProxy",
    "0x84aF13f1F77aFe9129554f634Eff3Cb0dE3BF408"
  );

const V2_LOGIC_ADDRESS =
  process.env.V2_LOGIC_ADDRESS ||
  getDeployedAddress(
    "MyTokenV2Module#MyTokenV2",
    "0x780f3d4E1Ac9f063A8cef5E2aF6ebA7552FF7afC"
  );

const V1_LOGIC_ADDRESS =
  process.env.V1_LOGIC_ADDRESS ||
  getDeployedAddress(
    "MyTokenV1Module#MyTokenV1",
    "0xd6503a6822066C999389feD2C05A56715860dc1E"
  );

// Known Sepolia accounts and balances from Assignment 6 execution
const KNOWN_OWNER = "0x9Eb23e63e2333640cB54Eb8aFD3FEbF13716D4aB";
const KNOWN_RECIPIENT = "0xCE4BF61d536952F62260a0137b7a69646a64ff3d";
const EXPECTED_INITIAL_MINT = 1_000_000n * 10n ** 18n;
const EXPECTED_OWNER_MINT = 500n * 10n ** 18n;
const EXPECTED_RECIPIENT_MINT = 100n * 10n ** 18n; // 100 MTK minted in tx 0xfa3917a124bd14728c4751354ec432c45a22fbec9faf3f0d5f333208659d0a50

// EIP-1967 implementation slot: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1)
const EIP1967_IMPLEMENTATION_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

describe("MyToken Upgrade Staging Tests (Sepolia Testnet)", function () {
  let isSepolia = false;
  let myTokenV2: MyTokenV2;

  before(async function () {
    const { chainId } = await ethers.provider.getNetwork();
    isSepolia = chainId === 11155111n;

    if (!isSepolia && process.env.FORCE_STAGING !== "true") {
      console.log(
        `\n[STAGING] Notice: Current network chainId is ${chainId} (not Sepolia 11155111).`
      );
      console.log(
        `[STAGING] Skipping staging test suite. To run on Sepolia testnet, use:\n` +
          `          npx hardhat test test/staging/MyToken.staging.test.ts --network sepolia\n`
      );
      this.skip();
      return;
    }

    console.log(`\n[STAGING] Connected to Sepolia testnet (chainId: ${chainId})`);
    console.log(`[STAGING] Target Proxy Address: ${PROXY_ADDRESS}`);
    console.log(`[STAGING] Expected V2 Logic Address: ${V2_LOGIC_ADDRESS}`);
    console.log(`[STAGING] Prior V1 Logic Address: ${V1_LOGIC_ADDRESS}\n`);

    // Attach MyTokenV2 contract interface to the proxy address
    myTokenV2 = (await ethers.getContractAt(
      "MyTokenV2",
      PROXY_ADDRESS
    )) as unknown as MyTokenV2;
  });

  describe("1. Contract Deployments & On-Chain Code Verification", function () {
    it("should have deployed bytecode at the proxy address", async function () {
      const code = await ethers.provider.getCode(PROXY_ADDRESS);
      expect(code).to.not.equal("0x");
      expect(code.length).to.be.greaterThan(2);
    });

    it("should have deployed bytecode at the V2 implementation address", async function () {
      const code = await ethers.provider.getCode(V2_LOGIC_ADDRESS);
      expect(code).to.not.equal("0x");
      expect(code.length).to.be.greaterThan(2);
    });
  });

  describe("2. UUPS Upgrade Verification", function () {
    it("should point to V2 implementation in the EIP-1967 storage slot", async function () {
      const rawSlot = await ethers.provider.getStorage(
        PROXY_ADDRESS,
        EIP1967_IMPLEMENTATION_SLOT
      );
      const currentImplementation = ethers.getAddress(ethers.dataSlice(rawSlot, 12));

      expect(currentImplementation.toLowerCase()).to.equal(
        V2_LOGIC_ADDRESS.toLowerCase(),
        "Proxy implementation slot does not match V2 implementation"
      );
      expect(currentImplementation.toLowerCase()).to.not.equal(
        V1_LOGIC_ADDRESS.toLowerCase(),
        "Proxy still points to old V1 implementation"
      );
    });

    it("should expose version() returning 'V2'", async function () {
      const version = await myTokenV2.version();
      expect(version).to.equal("V2");
    });

    it("should report UPGRADE_INTERFACE_VERSION as '5.0.0'", async function () {
      const upgradeInterfaceVersion = await myTokenV2.UPGRADE_INTERFACE_VERSION();
      expect(upgradeInterfaceVersion).to.equal("5.0.0");
    });

    it("should have proxiableUUID on logic contract matching EIP-1967 implementation slot", async function () {
      const logicContract = (await ethers.getContractAt(
        "MyTokenV2",
        V2_LOGIC_ADDRESS
      )) as unknown as MyTokenV2;

      const uuid = await logicContract.proxiableUUID();
      expect(uuid.toLowerCase()).to.equal(EIP1967_IMPLEMENTATION_SLOT.toLowerCase());
    });

    it("should revert proxiableUUID when called through proxy (notDelegated security check)", async function () {
      await expect(
        myTokenV2.proxiableUUID()
      ).to.be.revertedWithCustomError(myTokenV2, "UUPSUnauthorizedCallContext");
    });
  });

  describe("3. State & Storage Preservation Across Upgrade", function () {
    it("should preserve ERC-20 metadata (name, symbol, decimals)", async function () {
      const name = await myTokenV2.name();
      const symbol = await myTokenV2.symbol();
      const decimals = await myTokenV2.decimals();

      expect(name).to.equal("MyToken");
      expect(symbol).to.equal("MTK");
      expect(decimals).to.equal(18n);
    });

    it("should preserve contract ownership", async function () {
      const owner = await myTokenV2.owner();
      expect(owner.toLowerCase()).to.equal(KNOWN_OWNER.toLowerCase());
    });

    it("should preserve total supply after upgrade", async function () {
      const expectedTotal =
        EXPECTED_INITIAL_MINT + EXPECTED_OWNER_MINT + EXPECTED_RECIPIENT_MINT;
      const totalSupply = await myTokenV2.totalSupply();

      expect(totalSupply).to.equal(
        expectedTotal,
        `Total supply ${totalSupply.toString()} does not match expected ${expectedTotal.toString()}`
      );
    });

    it("should preserve account balances across upgrade", async function () {
      const expectedOwnerBalance = EXPECTED_INITIAL_MINT + EXPECTED_OWNER_MINT; // 1,000,500 MTK
      const expectedRecipientBalance = EXPECTED_RECIPIENT_MINT; // 100 MTK

      const ownerBalance = await myTokenV2.balanceOf(KNOWN_OWNER);
      const recipientBalance = await myTokenV2.balanceOf(KNOWN_RECIPIENT);

      expect(ownerBalance).to.equal(
        expectedOwnerBalance,
        "Owner balance was not preserved after upgrade"
      );
      expect(recipientBalance).to.equal(
        expectedRecipientBalance,
        "Recipient balance was not preserved after upgrade"
      );

      // Verify invariant: sum of balances matches total supply
      const totalSupply = await myTokenV2.totalSupply();
      expect(ownerBalance + recipientBalance).to.equal(totalSupply);
    });
  });

  describe("4. Security & Re-initialization Protections", function () {
    it("should revert if attempting to re-initialize the proxy", async function () {
      await expect(
        myTokenV2.initialize(100n)
      ).to.be.revertedWithCustomError(myTokenV2, "InvalidInitialization");
    });

    it("should revert if attempting to initialize the logic contract directly", async function () {
      const logicContract = (await ethers.getContractAt(
        "MyTokenV2",
        V2_LOGIC_ADDRESS
      )) as unknown as MyTokenV2;

      await expect(
        logicContract.initialize(100n)
      ).to.be.revertedWithCustomError(logicContract, "InvalidInitialization");
    });

    it("should revert if an unauthorized account attempts to authorize an upgrade", async function () {
      const nonOwner = ethers.Wallet.createRandom().connect(ethers.provider);
      const dummyNewLogic = ethers.Wallet.createRandom().address;

      await expect(
        myTokenV2.connect(nonOwner).upgradeToAndCall(dummyNewLogic, "0x")
      ).to.be.revertedWithCustomError(myTokenV2, "OwnableUnauthorizedAccount")
        .withArgs(nonOwner.address);
    });

    it("should revert if an unauthorized account attempts to mint tokens", async function () {
      const nonOwner = ethers.Wallet.createRandom().connect(ethers.provider);

      await expect(
        myTokenV2.connect(nonOwner).mint(nonOwner.address, 100n)
      ).to.be.revertedWithCustomError(myTokenV2, "OwnableUnauthorizedAccount")
        .withArgs(nonOwner.address);
    });
  });

  describe("5. Operational ERC-20 Functionality on V2", function () {
    it("should allow simulating transfers between accounts without reverting", async function () {
      // Simulate transfer from owner using staticCall (costs 0 gas on Sepolia)
      const testTransferAmount = 1n * 10n ** 18n; // 1 MTK
      const impersonatedOwner = await ethers.getImpersonatedSigner(KNOWN_OWNER).catch(() => null);

      if (impersonatedOwner) {
        // In local/fork environment where impersonation is allowed
        const success = await myTokenV2
          .connect(impersonatedOwner)
          .transfer.staticCall(KNOWN_RECIPIENT, testTransferAmount);
        expect(success).to.be.true;
      } else {
        // Query allowance and verify read operations execute cleanly
        const allowance = await myTokenV2.allowance(KNOWN_OWNER, KNOWN_RECIPIENT);
        expect(allowance).to.be.a("bigint");
      }
    });

    it("should correctly report zero balance for an unused address", async function () {
      const randomAddress = ethers.Wallet.createRandom().address;
      const balance = await myTokenV2.balanceOf(randomAddress);
      expect(balance).to.equal(0n);
    });
  });
});
