import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();

describe("MultiSigWallet", function () {
  async function deployMultiSigFixture() {
    const [owner1, owner2, owner3, nonOwner, recipient, newOwner] = await ethers.getSigners();
    const owners = [owner1.address, owner2.address, owner3.address];
    const numConfirmationsRequired = 2n;

    const multiSig = await ethers.deployContract("MultiSigWallet", [
      owners,
      numConfirmationsRequired,
    ]);

    const mockReceiver = await ethers.deployContract("MockReceiver");

    await owner1.sendTransaction({
      to: await multiSig.getAddress(),
      value: ethers.parseEther("10"),
    });

    return {
      multiSig,
      mockReceiver,
      owner1,
      owner2,
      owner3,
      nonOwner,
      recipient,
      newOwner,
      owners,
      numConfirmationsRequired,
    };
  }

  describe("Constructor & Initialization", function () {
    it("should deploy with valid owners and threshold", async function () {
      const { multiSig, owner1, owner2, owner3, owners, numConfirmationsRequired } =
        await networkHelpers.loadFixture(deployMultiSigFixture);

      expect(await multiSig.getOwners()).to.deep.equal(owners);
      expect(await multiSig.numConfirmationsRequired()).to.equal(numConfirmationsRequired);
      expect(await multiSig.isOwner(owner1.address)).to.be.true;
      expect(await multiSig.isOwner(owner2.address)).to.be.true;
      expect(await multiSig.isOwner(owner3.address)).to.be.true;
      expect(await multiSig.getTransactionCount()).to.equal(0n);
    });

    it("should revert if owners list is empty", async function () {
      const MultiSigFactory = await ethers.getContractFactory("MultiSigWallet");
      await expect(MultiSigFactory.deploy([], 1n)).to.be.revertedWithCustomError(
        MultiSigFactory,
        "InvalidOwnersCount"
      );
    });

    it("should revert if threshold is 0", async function () {
      const [owner1] = await ethers.getSigners();
      const MultiSigFactory = await ethers.getContractFactory("MultiSigWallet");
      await expect(MultiSigFactory.deploy([owner1.address], 0n))
        .to.be.revertedWithCustomError(MultiSigFactory, "InvalidThreshold")
        .withArgs(0n, 1n);
    });

    it("should revert if threshold exceeds owners count", async function () {
      const [owner1, owner2] = await ethers.getSigners();
      const MultiSigFactory = await ethers.getContractFactory("MultiSigWallet");
      await expect(MultiSigFactory.deploy([owner1.address, owner2.address], 3n))
        .to.be.revertedWithCustomError(MultiSigFactory, "InvalidThreshold")
        .withArgs(3n, 2n);
    });

    it("should revert if an owner address is zero", async function () {
      const [owner1] = await ethers.getSigners();
      const MultiSigFactory = await ethers.getContractFactory("MultiSigWallet");
      await expect(
        MultiSigFactory.deploy([owner1.address, ethers.ZeroAddress], 1n)
      ).to.be.revertedWithCustomError(MultiSigFactory, "InvalidOwnerAddress");
    });

    it("should revert if duplicate owners are provided", async function () {
      const [owner1] = await ethers.getSigners();
      const MultiSigFactory = await ethers.getContractFactory("MultiSigWallet");
      await expect(
        MultiSigFactory.deploy([owner1.address, owner1.address], 1n)
      )
        .to.be.revertedWithCustomError(MultiSigFactory, "OwnerAlreadyExists")
        .withArgs(owner1.address);
    });
  });

  describe("Receiving & Depositing ETH", function () {
    it("should accept plain ETH transfers via receive() and emit Deposit", async function () {
      const { multiSig, nonOwner } = await networkHelpers.loadFixture(deployMultiSigFixture);
      const multiSigAddress = await multiSig.getAddress();
      const depositAmount = ethers.parseEther("1.5");
      const currentBalance = await ethers.provider.getBalance(multiSigAddress);

      await expect(
        nonOwner.sendTransaction({
          to: multiSigAddress,
          value: depositAmount,
        })
      )
        .to.emit(multiSig, "Deposit")
        .withArgs(nonOwner.address, depositAmount, currentBalance + depositAmount);

      expect(await ethers.provider.getBalance(multiSigAddress)).to.equal(
        currentBalance + depositAmount
      );
    });

    it("should accept ETH transfers via depositETH() and emit Deposit", async function () {
      const { multiSig, owner1 } = await networkHelpers.loadFixture(deployMultiSigFixture);
      const multiSigAddress = await multiSig.getAddress();
      const depositAmount = ethers.parseEther("2.0");
      const currentBalance = await ethers.provider.getBalance(multiSigAddress);

      await expect(
        multiSig.connect(owner1).depositETH({ value: depositAmount })
      )
        .to.emit(multiSig, "Deposit")
        .withArgs(owner1.address, depositAmount, currentBalance + depositAmount);
    });
  });

  describe("Submitting Transactions", function () {
    it("should allow an owner to submit a transaction and emit SubmitTransaction", async function () {
      const { multiSig, owner1, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      const to = recipient.address;
      const value = ethers.parseEther("1.0");
      const data = "0x123456";

      await expect(multiSig.connect(owner1).submitTransaction(to, value, data))
        .to.emit(multiSig, "SubmitTransaction")
        .withArgs(owner1.address, 0n, to, value, data);

      expect(await multiSig.getTransactionCount()).to.equal(1n);

      const txn = await multiSig.getTransaction(0n);
      expect(txn.to).to.equal(to);
      expect(txn.value).to.equal(value);
      expect(txn.data).to.equal(data);
      expect(txn.executed).to.be.false;
      expect(txn.numConfirmations).to.equal(0n);
    });

    it("should reject transaction submission from non-owners", async function () {
      const { multiSig, nonOwner, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await expect(
        multiSig.connect(nonOwner).submitTransaction(recipient.address, 0n, "0x")
      ).to.be.revertedWithCustomError(multiSig, "NotOwner");
    });
  });

  describe("Confirming Transactions", function () {
    it("should allow owners to confirm an existing transaction", async function () {
      const { multiSig, owner1, owner2, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");

      await expect(multiSig.connect(owner1).confirmTransaction(0n))
        .to.emit(multiSig, "ConfirmTransaction")
        .withArgs(owner1.address, 0n);

      expect(await multiSig.isConfirmed(0n, owner1.address)).to.be.true;
      let txn = await multiSig.getTransaction(0n);
      expect(txn.numConfirmations).to.equal(1n);

      await expect(multiSig.connect(owner2).confirmTransaction(0n))
        .to.emit(multiSig, "ConfirmTransaction")
        .withArgs(owner2.address, 0n);

      expect(await multiSig.isConfirmed(0n, owner2.address)).to.be.true;
      txn = await multiSig.getTransaction(0n);
      expect(txn.numConfirmations).to.equal(2n);
    });

    it("should revert if a non-owner tries to confirm", async function () {
      const { multiSig, owner1, nonOwner, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");

      await expect(
        multiSig.connect(nonOwner).confirmTransaction(0n)
      ).to.be.revertedWithCustomError(multiSig, "NotOwner");
    });

    it("should revert if confirming a non-existent transaction", async function () {
      const { multiSig, owner1 } = await networkHelpers.loadFixture(deployMultiSigFixture);
      await expect(multiSig.connect(owner1).confirmTransaction(99n))
        .to.be.revertedWithCustomError(multiSig, "TxDoesNotExist")
        .withArgs(99n);
    });

    it("should revert if owner confirms the same transaction twice", async function () {
      const { multiSig, owner1, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");
      await multiSig.connect(owner1).confirmTransaction(0n);

      await expect(multiSig.connect(owner1).confirmTransaction(0n))
        .to.be.revertedWithCustomError(multiSig, "TxAlreadyConfirmed")
        .withArgs(0n);
    });

    it("should revert if confirming an already executed transaction", async function () {
      const { multiSig, owner1, owner2, owner3, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");
      await multiSig.connect(owner1).confirmTransaction(0n);
      await multiSig.connect(owner2).confirmTransaction(0n);
      await multiSig.connect(owner1).executeTransaction(0n);

      await expect(multiSig.connect(owner3).confirmTransaction(0n))
        .to.be.revertedWithCustomError(multiSig, "TxAlreadyExecuted")
        .withArgs(0n);
    });
  });

  describe("Revoking Confirmations", function () {
    it("should allow an owner to revoke their confirmation", async function () {
      const { multiSig, owner1, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");
      await multiSig.connect(owner1).confirmTransaction(0n);

      expect(await multiSig.isConfirmed(0n, owner1.address)).to.be.true;

      await expect(multiSig.connect(owner1).revokeConfirmation(0n))
        .to.emit(multiSig, "RevokeConfirmation")
        .withArgs(owner1.address, 0n);

      expect(await multiSig.isConfirmed(0n, owner1.address)).to.be.false;
      const txn = await multiSig.getTransaction(0n);
      expect(txn.numConfirmations).to.equal(0n);
    });

    it("should revert if revoking without prior confirmation", async function () {
      const { multiSig, owner1, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");

      await expect(multiSig.connect(owner1).revokeConfirmation(0n))
        .to.be.revertedWithCustomError(multiSig, "TxNotConfirmed")
        .withArgs(0n);
    });

    it("should revert if non-owner tries to revoke", async function () {
      const { multiSig, owner1, nonOwner, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");
      await multiSig.connect(owner1).confirmTransaction(0n);

      await expect(
        multiSig.connect(nonOwner).revokeConfirmation(0n)
      ).to.be.revertedWithCustomError(multiSig, "NotOwner");
    });

    it("should revert if revoking a non-existent transaction", async function () {
      const { multiSig, owner1 } = await networkHelpers.loadFixture(deployMultiSigFixture);
      await expect(multiSig.connect(owner1).revokeConfirmation(5n))
        .to.be.revertedWithCustomError(multiSig, "TxDoesNotExist")
        .withArgs(5n);
    });

    it("should revert if revoking an already executed transaction", async function () {
      const { multiSig, owner1, owner2, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");
      await multiSig.connect(owner1).confirmTransaction(0n);
      await multiSig.connect(owner2).confirmTransaction(0n);
      await multiSig.connect(owner1).executeTransaction(0n);

      await expect(multiSig.connect(owner1).revokeConfirmation(0n))
        .to.be.revertedWithCustomError(multiSig, "TxAlreadyExecuted")
        .withArgs(0n);
    });
  });

  describe("Executing Transactions", function () {
    it("should revert execution if threshold confirmations are not reached", async function () {
      const { multiSig, owner1, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");
      await multiSig.connect(owner1).confirmTransaction(0n);

      await expect(multiSig.connect(owner1).executeTransaction(0n))
        .to.be.revertedWithCustomError(multiSig, "CannotExecuteTx")
        .withArgs(0n, 1n, 2n);
    });

    it("should execute an ETH transfer successfully when confirmations reach threshold", async function () {
      const { multiSig, owner1, owner2, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      const multiSigAddress = await multiSig.getAddress();
      const sendAmount = ethers.parseEther("1.0");

      await multiSig.connect(owner1).submitTransaction(recipient.address, sendAmount, "0x");
      await multiSig.connect(owner1).confirmTransaction(0n);
      await multiSig.connect(owner2).confirmTransaction(0n);

      await expect(multiSig.connect(owner1).executeTransaction(0n))
        .to.emit(multiSig, "ExecuteTransaction")
        .withArgs(owner1.address, 0n);

      const txn = await multiSig.getTransaction(0n);
      expect(txn.executed).to.be.true;

      expect(await ethers.provider.getBalance(multiSigAddress)).to.equal(
        ethers.parseEther("9.0")
      );
    });

    it("should execute a contract call with calldata and value", async function () {
      const { multiSig, mockReceiver, owner1, owner2 } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      const mockAddress = await mockReceiver.getAddress();
      const callData = mockReceiver.interface.encodeFunctionData("callMe", [42n]);
      const sendValue = ethers.parseEther("0.5");

      await multiSig.connect(owner1).submitTransaction(mockAddress, sendValue, callData);
      await multiSig.connect(owner1).confirmTransaction(0n);
      await multiSig.connect(owner2).confirmTransaction(0n);

      await multiSig.connect(owner1).executeTransaction(0n);

      expect(await mockReceiver.valueReceived()).to.equal(sendValue);
      expect(await mockReceiver.numCalls()).to.equal(42n);
    });

    it("should revert with TxExecutionFailed if the external call fails", async function () {
      const { multiSig, mockReceiver, owner1, owner2 } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      const mockAddress = await mockReceiver.getAddress();
      const callData = mockReceiver.interface.encodeFunctionData("willFail");

      await multiSig.connect(owner1).submitTransaction(mockAddress, 0n, callData);
      await multiSig.connect(owner1).confirmTransaction(0n);
      await multiSig.connect(owner2).confirmTransaction(0n);

      await expect(
        multiSig.connect(owner1).executeTransaction(0n)
      ).to.be.revertedWithCustomError(multiSig, "TxExecutionFailed");

      const txn = await multiSig.getTransaction(0n);
      expect(txn.executed).to.be.false;
    });

    it("should revert if a non-owner tries to execute", async function () {
      const { multiSig, owner1, owner2, nonOwner, recipient } =
        await networkHelpers.loadFixture(deployMultiSigFixture);

      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");
      await multiSig.connect(owner1).confirmTransaction(0n);
      await multiSig.connect(owner2).confirmTransaction(0n);

      await expect(
        multiSig.connect(nonOwner).executeTransaction(0n)
      ).to.be.revertedWithCustomError(multiSig, "NotOwner");
    });

    it("should revert if executing an already executed transaction", async function () {
      const { multiSig, owner1, owner2, recipient } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );
      await multiSig.connect(owner1).submitTransaction(recipient.address, 100n, "0x");
      await multiSig.connect(owner1).confirmTransaction(0n);
      await multiSig.connect(owner2).confirmTransaction(0n);
      await multiSig.connect(owner1).executeTransaction(0n);

      await expect(multiSig.connect(owner1).executeTransaction(0n))
        .to.be.revertedWithCustomError(multiSig, "TxAlreadyExecuted")
        .withArgs(0n);
    });

    it("should revert if executing a non-existent transaction", async function () {
      const { multiSig, owner1 } = await networkHelpers.loadFixture(deployMultiSigFixture);
      await expect(multiSig.connect(owner1).executeTransaction(10n))
        .to.be.revertedWithCustomError(multiSig, "TxDoesNotExist")
        .withArgs(10n);
    });
  });

  describe("Dynamic Owner Management (via onlyWallet multi-sig proposals)", function () {
    it("should prevent direct external calls to addOwner, removeOwner, and changeThreshold", async function () {
      const { multiSig, owner1, newOwner } = await networkHelpers.loadFixture(
        deployMultiSigFixture
      );

      await expect(
        multiSig.connect(owner1).addOwner(newOwner.address)
      ).to.be.revertedWithCustomError(multiSig, "NotWallet");

      await expect(
        multiSig.connect(owner1).removeOwner(owner1.address)
      ).to.be.revertedWithCustomError(multiSig, "NotWallet");

      await expect(
        multiSig.connect(owner1).changeThreshold(1n)
      ).to.be.revertedWithCustomError(multiSig, "NotWallet");
    });

    describe("addOwner", function () {
      it("should add a new owner via multi-sig proposal and emit OwnerAdded", async function () {
        const { multiSig, owner1, owner2, newOwner, owners } =
          await networkHelpers.loadFixture(deployMultiSigFixture);
        const multiSigAddress = await multiSig.getAddress();

        const addOwnerData = multiSig.interface.encodeFunctionData("addOwner", [
          newOwner.address,
        ]);

        await multiSig.connect(owner1).submitTransaction(multiSigAddress, 0n, addOwnerData);
        await multiSig.connect(owner1).confirmTransaction(0n);
        await multiSig.connect(owner2).confirmTransaction(0n);

        await expect(multiSig.connect(owner1).executeTransaction(0n))
          .to.emit(multiSig, "OwnerAdded")
          .withArgs(newOwner.address);

        expect(await multiSig.isOwner(newOwner.address)).to.be.true;
        const currentOwners = await multiSig.getOwners();
        expect(currentOwners).to.deep.equal([...owners, newOwner.address]);
      });

      it("should revert addOwner if address is zero", async function () {
        const { multiSig, owner1, owner2 } = await networkHelpers.loadFixture(
          deployMultiSigFixture
        );
        const multiSigAddress = await multiSig.getAddress();

        const addOwnerData = multiSig.interface.encodeFunctionData("addOwner", [
          ethers.ZeroAddress,
        ]);

        await multiSig.connect(owner1).submitTransaction(multiSigAddress, 0n, addOwnerData);
        await multiSig.connect(owner1).confirmTransaction(0n);
        await multiSig.connect(owner2).confirmTransaction(0n);

        await expect(
          multiSig.connect(owner1).executeTransaction(0n)
        ).to.be.revertedWithCustomError(multiSig, "TxExecutionFailed");
      });

      it("should revert addOwner if owner already exists", async function () {
        const { multiSig, owner1, owner2, owner3 } = await networkHelpers.loadFixture(
          deployMultiSigFixture
        );
        const multiSigAddress = await multiSig.getAddress();

        const addOwnerData = multiSig.interface.encodeFunctionData("addOwner", [
          owner3.address,
        ]);

        await multiSig.connect(owner1).submitTransaction(multiSigAddress, 0n, addOwnerData);
        await multiSig.connect(owner1).confirmTransaction(0n);
        await multiSig.connect(owner2).confirmTransaction(0n);

        await expect(
          multiSig.connect(owner1).executeTransaction(0n)
        ).to.be.revertedWithCustomError(multiSig, "TxExecutionFailed");
      });
    });

    describe("removeOwner", function () {
      it("should remove an owner via swap-and-pop and emit OwnerRemoved", async function () {
        const { multiSig, owner1, owner2, owner3 } = await networkHelpers.loadFixture(
          deployMultiSigFixture
        );
        const multiSigAddress = await multiSig.getAddress();

        const removeOwnerData = multiSig.interface.encodeFunctionData("removeOwner", [
          owner2.address,
        ]);

        await multiSig.connect(owner1).submitTransaction(multiSigAddress, 0n, removeOwnerData);
        await multiSig.connect(owner1).confirmTransaction(0n);
        await multiSig.connect(owner2).confirmTransaction(0n);

        await expect(multiSig.connect(owner1).executeTransaction(0n))
          .to.emit(multiSig, "OwnerRemoved")
          .withArgs(owner2.address);

        expect(await multiSig.isOwner(owner2.address)).to.be.false;

        const currentOwners = await multiSig.getOwners();
        expect(currentOwners).to.deep.equal([owner1.address, owner3.address]);
      });

      it("should revert removeOwner if remaining owners would drop below threshold", async function () {
        const { multiSig, owner1, owner2, owner3 } = await networkHelpers.loadFixture(
          deployMultiSigFixture
        );
        const multiSigAddress = await multiSig.getAddress();

        const removeOwner3Data = multiSig.interface.encodeFunctionData("removeOwner", [
          owner3.address,
        ]);
        await multiSig.connect(owner1).submitTransaction(multiSigAddress, 0n, removeOwner3Data);
        await multiSig.connect(owner1).confirmTransaction(0n);
        await multiSig.connect(owner2).confirmTransaction(0n);
        await multiSig.connect(owner1).executeTransaction(0n);

        expect((await multiSig.getOwners()).length).to.equal(2);

        const removeOwner2Data = multiSig.interface.encodeFunctionData("removeOwner", [
          owner2.address,
        ]);
        await multiSig.connect(owner1).submitTransaction(multiSigAddress, 0n, removeOwner2Data);
        await multiSig.connect(owner1).confirmTransaction(1n);
        await multiSig.connect(owner2).confirmTransaction(1n);

        await expect(
          multiSig.connect(owner1).executeTransaction(1n)
        ).to.be.revertedWithCustomError(multiSig, "TxExecutionFailed");
      });

      it("should revert removeOwner if target is not an owner", async function () {
        const { multiSig, owner1, owner2, nonOwner } = await networkHelpers.loadFixture(
          deployMultiSigFixture
        );
        const multiSigAddress = await multiSig.getAddress();

        const removeNonOwnerData = multiSig.interface.encodeFunctionData("removeOwner", [
          nonOwner.address,
        ]);
        await multiSig.connect(owner1).submitTransaction(multiSigAddress, 0n, removeNonOwnerData);
        await multiSig.connect(owner1).confirmTransaction(0n);
        await multiSig.connect(owner2).confirmTransaction(0n);

        await expect(
          multiSig.connect(owner1).executeTransaction(0n)
        ).to.be.revertedWithCustomError(multiSig, "TxExecutionFailed");
      });
    });

    describe("changeThreshold", function () {
      it("should change threshold via multi-sig proposal and emit ThresholdChanged", async function () {
        const { multiSig, owner1, owner2 } = await networkHelpers.loadFixture(
          deployMultiSigFixture
        );
        const multiSigAddress = await multiSig.getAddress();

        const changeThresholdData = multiSig.interface.encodeFunctionData("changeThreshold", [
          3n,
        ]);

        await multiSig
          .connect(owner1)
          .submitTransaction(multiSigAddress, 0n, changeThresholdData);
        await multiSig.connect(owner1).confirmTransaction(0n);
        await multiSig.connect(owner2).confirmTransaction(0n);

        await expect(multiSig.connect(owner1).executeTransaction(0n))
          .to.emit(multiSig, "ThresholdChanged")
          .withArgs(3n);

        expect(await multiSig.numConfirmationsRequired()).to.equal(3n);
      });

      it("should revert changeThreshold if new threshold is 0", async function () {
        const { multiSig, owner1, owner2 } = await networkHelpers.loadFixture(
          deployMultiSigFixture
        );
        const multiSigAddress = await multiSig.getAddress();

        const changeThresholdData = multiSig.interface.encodeFunctionData("changeThreshold", [
          0n,
        ]);

        await multiSig
          .connect(owner1)
          .submitTransaction(multiSigAddress, 0n, changeThresholdData);
        await multiSig.connect(owner1).confirmTransaction(0n);
        await multiSig.connect(owner2).confirmTransaction(0n);

        await expect(
          multiSig.connect(owner1).executeTransaction(0n)
        ).to.be.revertedWithCustomError(multiSig, "TxExecutionFailed");
      });

      it("should revert changeThreshold if new threshold exceeds owners length", async function () {
        const { multiSig, owner1, owner2 } = await networkHelpers.loadFixture(
          deployMultiSigFixture
        );
        const multiSigAddress = await multiSig.getAddress();

        const changeThresholdData = multiSig.interface.encodeFunctionData("changeThreshold", [
          4n,
        ]);

        await multiSig
          .connect(owner1)
          .submitTransaction(multiSigAddress, 0n, changeThresholdData);
        await multiSig.connect(owner1).confirmTransaction(0n);
        await multiSig.connect(owner2).confirmTransaction(0n);

        await expect(
          multiSig.connect(owner1).executeTransaction(0n)
        ).to.be.revertedWithCustomError(multiSig, "TxExecutionFailed");
      });
    });
  });

  describe("View Helpers", function () {
    it("should revert getTransaction if index is out of bounds", async function () {
      const { multiSig } = await networkHelpers.loadFixture(deployMultiSigFixture);
      await expect(multiSig.getTransaction(0n))
        .to.be.revertedWithCustomError(multiSig, "TxDoesNotExist")
        .withArgs(0n);
    });
  });
});
