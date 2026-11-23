import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import MyTokenV1Module from "./MyTokenV1.js";

const MyTokenV2Module = buildModule("MyTokenV2Module", (m) => {
  const { proxy, proxyAsV1 } = m.useModule(MyTokenV1Module);

  const v2 = m.contract("MyTokenV2");

  const upgrade =m.call(proxyAsV1, "upgradeToAndCall", [v2, "0x"]);

  const proxyAsV2 = m.contractAt("MyTokenV2", proxy, { 
    id: "MyTokenV2AtProxy",
    after: [upgrade],});

  return { v2, proxy, proxyAsV2 };
});

export default MyTokenV2Module;