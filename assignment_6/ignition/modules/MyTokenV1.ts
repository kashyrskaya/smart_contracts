import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const MyTokenV1Module = buildModule("MyTokenV1Module", (m) => {
  const initialSupply = 1_000_000n * 10n ** 18n;

  const v1 = m.contract("MyTokenV1");

  const initData = m.encodeFunctionCall(v1, "initialize", [initialSupply]);

  const proxy = m.contract("MyTokenProxy", [v1, initData]);

  const proxyAsV1 = m.contractAt("MyTokenV1", proxy, { id: "MyTokenV1AtProxy" });

  return { v1, proxy, proxyAsV1 };
});

export default MyTokenV1Module;