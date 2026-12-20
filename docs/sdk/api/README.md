# linkora-sdk

## Namespaces

- [dm](namespaces/dm/README.md)

## Enumerations

- [ContractErrorCode](enumerations/ContractErrorCode.md)
- [GovParameter](enumerations/GovParameter.md)
- [GovStatus](enumerations/GovStatus.md)
- [ProposalStatus](enumerations/ProposalStatus.md)
- [ReportStatus](enumerations/ReportStatus.md)
- [StorageKey](enumerations/StorageKey.md)

## Classes

- [CircuitBreaker](classes/CircuitBreaker.md)
- [CircuitBreakerError](classes/CircuitBreakerError.md)
- [ClassicAccountClient](classes/ClassicAccountClient.md)
- [ConnectionHealthMonitor](classes/ConnectionHealthMonitor.md)
- [ContractError](classes/ContractError.md)
- [CooldownError](classes/CooldownError.md)
- [FeeEstimator](classes/FeeEstimator.md)
- [FileCursorStore](classes/FileCursorStore.md)
- [FreighterSigner](classes/FreighterSigner.md)
- [InsufficientBalanceError](classes/InsufficientBalanceError.md)
- [~~InvalidInputError~~](classes/InvalidInputError.md)
- [InvalidManifestError](classes/InvalidManifestError.md)
- [InvalidSignedTransactionError](classes/InvalidSignedTransactionError.md)
- [LinkoraClient](classes/LinkoraClient.md)
- [LinkoraError](classes/LinkoraError.md)
- [LinkoraEventSubscriber](classes/LinkoraEventSubscriber.md)
- [LocalStorageCursorStore](classes/LocalStorageCursorStore.md)
- [MemoryCursorStore](classes/MemoryCursorStore.md)
- [NetworkError](classes/NetworkError.md)
- [NotFoundError](classes/NotFoundError.md)
- [OfflineBroadcastQueue](classes/OfflineBroadcastQueue.md)
- [RetryExhaustedError](classes/RetryExhaustedError.md)
- [RpcServerAdapter](classes/RpcServerAdapter.md)
- [SecureStoreCursorStore](classes/SecureStoreCursorStore.md)
- [SigningError](classes/SigningError.md)
- [SimulationError](classes/SimulationError.md)
- [TimeoutError](classes/TimeoutError.md)
- [TransactionQueue](classes/TransactionQueue.md)
- [UnauthorizedError](classes/UnauthorizedError.md)
- [ValidationError](classes/ValidationError.md)
- [VersionMismatchError](classes/VersionMismatchError.md)

## Interfaces

- [BatchCall](interfaces/BatchCall.md)
- [ClassicAccountConfig](interfaces/ClassicAccountConfig.md)
- [ClassicAccountInfo](interfaces/ClassicAccountInfo.md)
- [ClassicBalance](interfaces/ClassicBalance.md)
- [ClientConfig](interfaces/ClientConfig.md)
- [CommittedPost](interfaces/CommittedPost.md)
- [ContractState](interfaces/ContractState.md)
- [CredentialMerkleProof](interfaces/CredentialMerkleProof.md)
- [CursorStore](interfaces/CursorStore.md)
- [DeployCreatorTokenParams](interfaces/DeployCreatorTokenParams.md)
- [EstimateFeeOptions](interfaces/EstimateFeeOptions.md)
- [EventParserOptions](interfaces/EventParserOptions.md)
- [EventSource](interfaces/EventSource.md)
- [FeeEstimate](interfaces/FeeEstimate.md)
- [FollowedEvent](interfaces/FollowedEvent.md)
- [FreighterSignerConfig](interfaces/FreighterSignerConfig.md)
- [GovConfig](interfaces/GovConfig.md)
- [GovProposal](interfaces/GovProposal.md)
- [HealthCheckConfig](interfaces/HealthCheckConfig.md)
- [LinkoraBatchCalls](interfaces/LinkoraBatchCalls.md)
- [LinkoraEventSubscriberConfig](interfaces/LinkoraEventSubscriberConfig.md)
- [MiniAppManifest](interfaces/MiniAppManifest.md)
- [Page](interfaces/Page.md)
- [PaginationOptions](interfaces/PaginationOptions.md)
- [PersistedQueueState](interfaces/PersistedQueueState.md)
- [PersistedQueueStep](interfaces/PersistedQueueStep.md)
- [Pool](interfaces/Pool.md)
- [PoolJoinedEvent](interfaces/PoolJoinedEvent.md)
- [PoolWithdrawOptions](interfaces/PoolWithdrawOptions.md)
- [PortableSignedTransaction](interfaces/PortableSignedTransaction.md)
- [Post](interfaces/Post.md)
- [PostCreatedEvent](interfaces/PostCreatedEvent.md)
- [PostRemovedEvent](interfaces/PostRemovedEvent.md)
- [Profile](interfaces/Profile.md)
- [Proposal](interfaces/Proposal.md)
- [QueuedTransaction](interfaces/QueuedTransaction.md)
- [QueuePersistence](interfaces/QueuePersistence.md)
- [QueueSigner](interfaces/QueueSigner.md)
- [QueueStep](interfaces/QueueStep.md)
- [Report](interfaces/Report.md)
- [RetryAttemptInfo](interfaces/RetryAttemptInfo.md)
- [RetryConfig](interfaces/RetryConfig.md)
- [RetryMetrics](interfaces/RetryMetrics.md)
- [RetryPolicy](interfaces/RetryPolicy.md)
- [RpcClient](interfaces/RpcClient.md)
- [RpcHealthResult](interfaces/RpcHealthResult.md)
- [RunOptions](interfaces/RunOptions.md)
- [SecureStoreAdapter](interfaces/SecureStoreAdapter.md)
- [SetProfileWithNewTokenParams](interfaces/SetProfileWithNewTokenParams.md)
- [SimulationResult](interfaces/SimulationResult.md)
- [SorobanEvent](interfaces/SorobanEvent.md)
- [SorobanLimitReport](interfaces/SorobanLimitReport.md)
- [SourceAccountSigner](interfaces/SourceAccountSigner.md)
- [TipSentEvent](interfaces/TipSentEvent.md)
- [TransactionQueueConfig](interfaces/TransactionQueueConfig.md)
- [TxStatusEvent](interfaces/TxStatusEvent.md)
- [WalletConnectDeepLinkConfig](interfaces/WalletConnectDeepLinkConfig.md)
- [WithRetryOptions](interfaces/WithRetryOptions.md)

## Type Aliases

- [ConnectionEvent](type-aliases/ConnectionEvent.md)
- [ConnectionEventCallback](type-aliases/ConnectionEventCallback.md)
- [ConnectionStatus](type-aliases/ConnectionStatus.md)
- [ConnectionStatusCallback](type-aliases/ConnectionStatusCallback.md)
- [FollowEvent](type-aliases/FollowEvent.md)
- [KnownNetwork](type-aliases/KnownNetwork.md)
- [LikeEvent](type-aliases/LikeEvent.md)
- [LinkoraEvent](type-aliases/LinkoraEvent.md)
- [LinkoraEventHandlers](type-aliases/LinkoraEventHandlers.md)
- [RawLinkoraEvent](type-aliases/RawLinkoraEvent.md)
- [ReadResult](type-aliases/ReadResult.md)
- [ReconnectingCallback](type-aliases/ReconnectingCallback.md)
- [RetryLogger](type-aliases/RetryLogger.md)
- [RetryReason](type-aliases/RetryReason.md)
- [TipEvent](type-aliases/TipEvent.md)
- [TxStatus](type-aliases/TxStatus.md)
- [TxStatusListener](type-aliases/TxStatusListener.md)
- [WebSocketFactory](type-aliases/WebSocketFactory.md)

## Variables

- [CONTRACT\_ERROR\_MESSAGES](variables/CONTRACT_ERROR_MESSAGES.md)
- [DEFAULT\_MAX\_ATTESTATION\_BYTES](variables/DEFAULT_MAX_ATTESTATION_BYTES.md)
- [DEFAULT\_MAX\_MEDIA\_BYTES](variables/DEFAULT_MAX_MEDIA_BYTES.md)
- [DEFAULT\_RETRY\_CONFIG](variables/DEFAULT_RETRY_CONFIG.md)
- [DEFAULT\_RETRY\_POLICY](variables/DEFAULT_RETRY_POLICY.md)
- [MAX\_BATCH\_CALLS](variables/MAX_BATCH_CALLS.md)
- [NETWORK\_PASSPHRASES](variables/NETWORK_PASSPHRASES.md)
- [ParseError](variables/ParseError.md)
- [SIGNED\_TRANSACTION\_FORMAT](variables/SIGNED_TRANSACTION_FORMAT.md)
- [SIGNED\_TRANSACTION\_VERSION](variables/SIGNED_TRANSACTION_VERSION.md)
- [SOROBAN\_LIMITS](variables/SOROBAN_LIMITS.md)

## Functions

- [backoffWithJitter](functions/backoffWithJitter.md)
- [buildBatchOperation](functions/buildBatchOperation.md)
- [buildBatchTransaction](functions/buildBatchTransaction.md)
- [buildBumpSequenceTransaction](functions/buildBumpSequenceTransaction.md)
- [buildFeeBumpTransaction](functions/buildFeeBumpTransaction.md)
- [buildPortableSignedTransaction](functions/buildPortableSignedTransaction.md)
- [checkSorobanLimits](functions/checkSorobanLimits.md)
- [contractErrorCodeOf](functions/contractErrorCodeOf.md)
- [createDefaultCursorStore](functions/createDefaultCursorStore.md)
- [createRpcClient](functions/createRpcClient.md)
- [createRpcClientAdapter](functions/createRpcClientAdapter.md)
- [decodeCursor](functions/decodeCursor.md)
- [encodeBatch](functions/encodeBatch.md)
- [encodeCursor](functions/encodeCursor.md)
- [ensureAccountAddress](functions/ensureAccountAddress.md)
- [ensureAddress](functions/ensureAddress.md)
- [ensureAddressList](functions/ensureAddressList.md)
- [ensureContractAddress](functions/ensureContractAddress.md)
- [ensureNonEmptyString](functions/ensureNonEmptyString.md)
- [estimateArgsSize](functions/estimateArgsSize.md)
- [estimateXdrSize](functions/estimateXdrSize.md)
- [eventSource](functions/eventSource.md)
- [exportSignedTransaction](functions/exportSignedTransaction.md)
- [fetchPageWithCursor](functions/fetchPageWithCursor.md)
- [~~generateCredentialMerkleProof~~](functions/generateCredentialMerkleProof.md)
- [generateWalletConnectDeepLink](functions/generateWalletConnectDeepLink.md)
- [getQrCodePayload](functions/getQrCodePayload.md)
- [getRetryAfterMs](functions/getRetryAfterMs.md)
- [importSignedTransaction](functions/importSignedTransaction.md)
- [isAccountAddress](functions/isAccountAddress.md)
- [isContractAddress](functions/isContractAddress.md)
- [isMobileEnvironment](functions/isMobileEnvironment.md)
- [isRateLimited](functions/isRateLimited.md)
- [isStellarAddress](functions/isStellarAddress.md)
- [linkoraBatchCalls](functions/linkoraBatchCalls.md)
- [loadRetryConfig](functions/loadRetryConfig.md)
- [mapError](functions/mapError.md)
- [openMobileWallet](functions/openMobileWallet.md)
- [paginateList](functions/paginateList.md)
- [parseContractEvent](functions/parseContractEvent.md)
- [parseEvent](functions/parseEvent.md)
- [parseFollowedEvent](functions/parseFollowedEvent.md)
- [parsePoolJoinedEvent](functions/parsePoolJoinedEvent.md)
- [parsePostCreatedEvent](functions/parsePostCreatedEvent.md)
- [parsePostRemovedEvent](functions/parsePostRemovedEvent.md)
- [parseRawContractEvent](functions/parseRawContractEvent.md)
- [parseRetryAfter](functions/parseRetryAfter.md)
- [parseTipSentEvent](functions/parseTipSentEvent.md)
- [resolveHorizonUrl](functions/resolveHorizonUrl.md)
- [resolveRetryConfig](functions/resolveRetryConfig.md)
- [roundTripSignedTransaction](functions/roundTripSignedTransaction.md)
- [stellarAssetContractId](functions/stellarAssetContractId.md)
- [submitTransaction](functions/submitTransaction.md)
- [utf8Bytes](functions/utf8Bytes.md)
- [validateManifest](functions/validateManifest.md)
- [validateMediaSize](functions/validateMediaSize.md)
- [validateTransactionSource](functions/validateTransactionSource.md)
- [withRetry](functions/withRetry.md)

## References

### ConnectionState

Re-exports [ConnectionState](namespaces/dm/type-aliases/ConnectionState.md)

***

### ConnectionStateCallback

Re-exports [ConnectionStateCallback](namespaces/dm/type-aliases/ConnectionStateCallback.md)

***

### ConversationMessage

Re-exports [ConversationMessage](namespaces/dm/interfaces/ConversationMessage.md)

***

### createConversationId

Re-exports [createConversationId](namespaces/dm/functions/createConversationId.md)

***

### decryptDirectMessage

Re-exports [decryptDirectMessage](namespaces/dm/functions/decryptDirectMessage.md)

***

### decryptDirectMessageWithGracePeriod

Re-exports [decryptDirectMessageWithGracePeriod](namespaces/dm/functions/decryptDirectMessageWithGracePeriod.md)

***

### DecryptionError

Re-exports [DecryptionError](namespaces/dm/classes/DecryptionError.md)

***

### decryptMessage

Re-exports [decryptMessage](namespaces/dm/functions/decryptMessage.md)

***

### deriveConversationKey

Re-exports [deriveConversationKey](namespaces/dm/functions/deriveConversationKey.md)

***

### deriveNonce

Re-exports [deriveNonce](namespaces/dm/functions/deriveNonce.md)

***

### deriveSharedSecret

Re-exports [deriveSharedSecret](namespaces/dm/functions/deriveSharedSecret.md)

***

### detectKeyRotation

Re-exports [detectKeyRotation](namespaces/dm/functions/detectKeyRotation.md)

***

### DmKeyPair

Re-exports [DmKeyPair](namespaces/dm/interfaces/DmKeyPair.md)

***

### DmService

Re-exports [DmService](namespaces/dm/classes/DmService.md)

***

### encryptDirectMessage

Re-exports [encryptDirectMessage](namespaces/dm/functions/encryptDirectMessage.md)

***

### encryptMessage

Re-exports [encryptMessage](namespaces/dm/functions/encryptMessage.md)

***

### generateDmKeypair

Re-exports [generateDmKeypair](namespaces/dm/functions/generateDmKeypair.md)

***

### getConversationId

Re-exports [getConversationId](namespaces/dm/functions/getConversationId.md)

***

### GetMessagesResponse

Re-exports [GetMessagesResponse](namespaces/dm/interfaces/GetMessagesResponse.md)

***

### KeyMap

Re-exports [KeyMap](namespaces/dm/interfaces/KeyMap.md)

***

### KeyRotationEvent

Re-exports [KeyRotationEvent](namespaces/dm/interfaces/KeyRotationEvent.md)

***

### KeyRotationOptions

Re-exports [KeyRotationOptions](namespaces/dm/interfaces/KeyRotationOptions.md)

***

### KeyRotationResult

Re-exports [KeyRotationResult](namespaces/dm/interfaces/KeyRotationResult.md)

***

### OutboxItem

Re-exports [OutboxItem](namespaces/dm/interfaces/OutboxItem.md)

***

### RelayAuthError

Re-exports [RelayAuthError](namespaces/dm/classes/RelayAuthError.md)

***

### RelayClient

Re-exports [RelayClient](namespaces/dm/classes/RelayClient.md)

***

### RelayClientConfig

Re-exports [RelayClientConfig](namespaces/dm/interfaces/RelayClientConfig.md)

***

### RelayMessage

Re-exports [RelayMessage](namespaces/dm/interfaces/RelayMessage.md)

***

### rotateConversationKey

Re-exports [rotateConversationKey](namespaces/dm/functions/rotateConversationKey.md)

***

### RotatedOutboxItem

Re-exports [RotatedOutboxItem](namespaces/dm/interfaces/RotatedOutboxItem.md)

***

### SendMessageRequest

Re-exports [SendMessageRequest](namespaces/dm/interfaces/SendMessageRequest.md)
