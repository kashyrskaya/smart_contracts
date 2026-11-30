// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

contract MultiSigWallet {
    // Struct
    struct Transaction {
        address to;
        uint256 value;
        bytes data;
        bool executed;
        uint256 numConfirmations;
    }

    // State Variables
    address[] public owners;
    mapping(address => bool) public isOwner;
    uint256 public numConfirmationsRequired;

    Transaction[] public transactions;
    mapping(uint256 => mapping(address => bool)) public isConfirmed;

    // Custom Errors
    error NotOwner();
    error NotWallet();
    error TxDoesNotExist(uint256 txIndex);
    error TxAlreadyExecuted(uint256 txIndex);
    error TxAlreadyConfirmed(uint256 txIndex);
    error TxNotConfirmed(uint256 txIndex);
    error CannotExecuteTx(uint256 txIndex, uint256 numConfirmations, uint256 numConfirmationsRequired);
    error TxExecutionFailed(uint256 txIndex, bytes returnData);
    error InvalidOwnersCount();
    error InvalidThreshold(uint256 threshold, uint256 ownersCount);
    error InvalidOwnerAddress();
    error OwnerAlreadyExists(address owner);
    error OwnerNotFound(address owner);
    error ThresholdExceedsRemainingOwners(uint256 remainingOwners, uint256 threshold);

    // Events
    event Deposit(address indexed sender, uint256 amount, uint256 balance);
    event SubmitTransaction(
        address indexed owner,
        uint256 indexed txIndex,
        address indexed to,
        uint256 value,
        bytes data
    );
    event ConfirmTransaction(address indexed owner, uint256 indexed txIndex);
    event RevokeConfirmation(address indexed owner, uint256 indexed txIndex);
    event ExecuteTransaction(address indexed owner, uint256 indexed txIndex);
    event OwnerAdded(address indexed owner);
    event OwnerRemoved(address indexed owner);
    event ThresholdChanged(uint256 newThreshold);

    // Modifiers
    modifier onlyOwner() {
        if (!isOwner[msg.sender]) {
            revert NotOwner();
        }
        _;
    }

    modifier onlyWallet() {
        if (msg.sender != address(this)) {
            revert NotWallet();
        }
        _;
    }

    modifier txExists(uint256 _txIndex) {
        if (_txIndex >= transactions.length) {
            revert TxDoesNotExist(_txIndex);
        }
        _;
    }

    modifier notExecuted(uint256 _txIndex) {
        if (transactions[_txIndex].executed) {
            revert TxAlreadyExecuted(_txIndex);
        }
        _;
    }

    modifier notConfirmed(uint256 _txIndex) {
        if (isConfirmed[_txIndex][msg.sender]) {
            revert TxAlreadyConfirmed(_txIndex);
        }
        _;
    }

    // --- Constructor ---
    constructor(address[] memory _owners, uint256 _numConfirmationsRequired) {
        if (_owners.length == 0) {
            revert InvalidOwnersCount();
        }
        if (_numConfirmationsRequired == 0 || _numConfirmationsRequired > _owners.length) {
            revert InvalidThreshold(_numConfirmationsRequired, _owners.length);
        }

        for (uint256 i = 0; i < _owners.length; i++) {
            address owner = _owners[i];
            if (owner == address(0)) {
                revert InvalidOwnerAddress();
            }
            if (isOwner[owner]) {
                revert OwnerAlreadyExists(owner);
            }

            isOwner[owner] = true;
            owners.push(owner);
        }

        numConfirmationsRequired = _numConfirmationsRequired;
    }

    // Receive & Deposit
    receive() external payable {
        emit Deposit(msg.sender, msg.value, address(this).balance);
    }

    function depositETH() external payable {
        emit Deposit(msg.sender, msg.value, address(this).balance);
    }

    // Core Transaction Functions
    function submitTransaction(
        address _to,
        uint256 _value,
        bytes calldata _data
    ) external onlyOwner returns (uint256 txIndex) {
        txIndex = transactions.length;

        transactions.push(
            Transaction({
                to: _to,
                value: _value,
                data: _data,
                executed: false,
                numConfirmations: 0
            })
        );

        emit SubmitTransaction(msg.sender, txIndex, _to, _value, _data);
    }

    function confirmTransaction(
        uint256 _txIndex
    ) external onlyOwner txExists(_txIndex) notExecuted(_txIndex) notConfirmed(_txIndex) {
        isConfirmed[_txIndex][msg.sender] = true;
        transactions[_txIndex].numConfirmations += 1;

        emit ConfirmTransaction(msg.sender, _txIndex);
    }

    function revokeConfirmation(
        uint256 _txIndex
    ) external onlyOwner txExists(_txIndex) notExecuted(_txIndex) {
        if (!isConfirmed[_txIndex][msg.sender]) {
            revert TxNotConfirmed(_txIndex);
        }

        isConfirmed[_txIndex][msg.sender] = false;
        transactions[_txIndex].numConfirmations -= 1;

        emit RevokeConfirmation(msg.sender, _txIndex);
    }

    function executeTransaction(
        uint256 _txIndex
    ) external onlyOwner txExists(_txIndex) notExecuted(_txIndex) {
        Transaction storage txn = transactions[_txIndex];

        if (txn.numConfirmations < numConfirmationsRequired) {
            revert CannotExecuteTx(_txIndex, txn.numConfirmations, numConfirmationsRequired);
        }

        txn.executed = true;

        (bool success, bytes memory returnData) = txn.to.call{value: txn.value}(txn.data);
        if (!success) {
            revert TxExecutionFailed(_txIndex, returnData);
        }

        emit ExecuteTransaction(msg.sender, _txIndex);
    }

    // Dynamic Owner Management (onlyWallet)
    function addOwner(address _owner) external onlyWallet {
        if (_owner == address(0)) {
            revert InvalidOwnerAddress();
        }
        if (isOwner[_owner]) {
            revert OwnerAlreadyExists(_owner);
        }

        isOwner[_owner] = true;
        owners.push(_owner);

        emit OwnerAdded(_owner);
    }

    function removeOwner(address _owner) external onlyWallet {
        if (!isOwner[_owner]) {
            revert OwnerNotFound(_owner);
        }
        if (owners.length - 1 < numConfirmationsRequired) {
            revert ThresholdExceedsRemainingOwners(owners.length - 1, numConfirmationsRequired);
        }

        isOwner[_owner] = false;

        uint256 len = owners.length;
        for (uint256 i = 0; i < len; i++) {
            if (owners[i] == _owner) {
                owners[i] = owners[len - 1];
                owners.pop();
                break;
            }
        }

        emit OwnerRemoved(_owner);
    }

    function changeThreshold(uint256 _newThreshold) external onlyWallet {
        if (_newThreshold == 0 || _newThreshold > owners.length) {
            revert InvalidThreshold(_newThreshold, owners.length);
        }

        numConfirmationsRequired = _newThreshold;

        emit ThresholdChanged(_newThreshold);
    }

    // View Helpers
    function getOwners() external view returns (address[] memory) {
        return owners;
    }

    function getTransactionCount() external view returns (uint256) {
        return transactions.length;
    }

    function getTransaction(
        uint256 _txIndex
    )
        external
        view
        txExists(_txIndex)
        returns (
            address to,
            uint256 value,
            bytes memory data,
            bool executed,
            uint256 numConfirmations
        )
    {
        Transaction storage txn = transactions[_txIndex];
        return (txn.to, txn.value, txn.data, txn.executed, txn.numConfirmations);
    }
}
