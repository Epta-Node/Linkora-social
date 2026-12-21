# Type Alias: RawLinkoraEvent

```ts
type RawLinkoraEvent = 
  | object & TipEvent
  | object & BlockEvent
  | object & FollowEvent
  | object & PostDeleted
  | object & GovVoteEvent
  | object & UnblockEvent
  | object & LikePostEvent
  | object & UnfollowEvent
  | object & FeeUpdatedEvent
  | object & ProfileSetEvent
  | object & ContractUpgraded
  | object & PoolCreatedEvent
  | object & PoolDepositEvent
  | object & PostCreatedEvent
  | object & PoolWithdrawEvent
  | object & WithdrawalSlippageExceededEvent
  | object & DmKeyPublishedEvent
  | object & PoolAdminAddedEvent
  | object & ProposalSignedEvent
  | object & EmergencyBypassEvent
  | object & ProposalCreatedEvent
  | object & TreasuryUpdatedEvent
  | object & PoolAdminRemovedEvent
  | object & ProposalExecutedEvent
  | object & GovProposalVetoedEvent
  | object & GovProposalCreatedEvent
  | object & GovProposalExecutedEvent
  | object & PoolThresholdUpdatedEvent
  | object & PostCommittedEvent
  | object & PostRevealedEvent
  | {
  raw: xdr.ScVal;
  type: "unknown";
};
```

Raw event union type generated from the contract ABI.
Uses PascalCase type discriminators (e.g. "TipEvent", "FollowEvent").

NOTE: For most consumers, prefer the hand-written `LinkoraEvent` from
`events/types.ts` which uses snake_case discriminators and includes
rich metadata (`meta` field). This type is exported for backward
compatibility and low-level RPC consumers.
