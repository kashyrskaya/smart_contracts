import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const defaultOwners: string[] = [
  "0x9Eb23e63e2333640cB54Eb8aFD3FEbF13716D4aB", // Account 1
  "0xCE4BF61d536952F62260a0137b7a69646a64ff3d", // Account 2
  "0x7BFA62914400703EE97643A74F077bCF607c8a52", // Account 3
];

const MultiSigWalletModule = buildModule("MultiSigWalletModule", (m) => {
  const owners = m.getParameter("owners", defaultOwners);
  const numConfirmationsRequired = m.getParameter("numConfirmationsRequired", 2n);

  const multiSigWallet = m.contract("MultiSigWallet", [
    owners,
    numConfirmationsRequired,
  ]);

  return { multiSigWallet };
});

export default MultiSigWalletModule;
