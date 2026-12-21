# Type Alias: LinkoraEvent

```ts
type LinkoraEvent = 
  | RentPaidEvent
  | ProfileSetEvent
  | FollowEvent
  | UnfollowEvent
  | BlockEvent
  | UnblockEvent
  | PostCreatedEvent
  | TipEvent
  | PoolDepositEvent
  | PoolWithdrawEvent
  | WithdrawalSlippageExceededEvent
  | PoolCreatedEvent
  | LikeEvent
  | ContractUpgradedEvent
  | PostDeletedEvent
  | ProposalCreatedEvent
  | ProposalSignedEvent
  | ProposalExecutedEvent
  | PoolAdminAddedEvent
  | PoolAdminRemovedEvent
  | PoolThresholdUpdatedEvent
  | DmKeyPublishedEvent
  | CredentialRootUpdatedEvent
  | CredentialVerifiedEvent
  | FeeUpdatedEvent
  | TreasuryUpdatedEvent
  | GovProposalCreatedEvent
  | GovVoteEvent
  | GovProposalExecutedEvent
  | GovProposalVetoedEvent
  | EmergencyBypassEvent
  | PostCommittedEvent
  | PostRevealedEvent
  | AttestationVerifiedEvent
  | PostReportedEvent
  | PostRemovedByModerationEvent
  | ReportDismissedEvent;
```

Discriminated union (on `type`) of every typed event produced by [parseContractEvent](../functions/parseContractEvent.md).
