// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

contract MockReceiver {
    uint256 public valueReceived;
    uint256 public numCalls;

    error MockFailure();

    function callMe(uint256 x) external payable {
        valueReceived = msg.value;
        numCalls += x;
    }

    function willFail() external pure {
        revert MockFailure();
    }
}
