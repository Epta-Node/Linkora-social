# Enumeration: ContractErrorCode

Stable numeric codes of the on-chain `ContractError` enum. A failed
invocation surfaces as `Error(Contract, #<code>)`; [mapError](../functions/mapError.md) turns
it into the matching typed SDK error.

## Enumeration Members

### AlreadyFollowing

```ts
AlreadyFollowing: 122;
```

***

### AlreadyInitialized

```ts
AlreadyInitialized: 100;
```

***

### AlreadyMember

```ts
AlreadyMember: 156;
```

***

### AlreadyPaused

```ts
AlreadyPaused: 119;
```

***

### AlreadyReported

```ts
AlreadyReported: 176;
```

***

### AlreadyVoted

```ts
AlreadyVoted: 136;
```

***

### AmountExceedsBond

```ts
AmountExceedsBond: 188;
```

***

### AppealAlreadyFiled

```ts
AppealAlreadyFiled: 183;
```

***

### AppealAlreadyResolved

```ts
AppealAlreadyResolved: 185;
```

***

### AppealNotFound

```ts
AppealNotFound: 184;
```

***

### AppealNotResolved

```ts
AppealNotResolved: 193;
```

***

### AppealsInProgress

```ts
AppealsInProgress: 186;
```

***

### AppealsNotConfigured

```ts
AppealsNotConfigured: 196;
```

***

### AppealWindowClosed

```ts
AppealWindowClosed: 182;
```

***

### AttestationReplayed

```ts
AttestationReplayed: 172;
```

***

### Blocked

```ts
Blocked: 107;
```

***

### BondNotFound

```ts
BondNotFound: 187;
```

***

### CannotRemoveLastAdmin

```ts
CannotRemoveLastAdmin: 141;
```

***

### CannotRemoveLastUpgrader

```ts
CannotRemoveLastUpgrader: 142;
```

***

### ContentEmpty

```ts
ContentEmpty: 106;
```

***

### ContentHashMismatch

```ts
ContentHashMismatch: 149;
```

***

### ContentTooLong

```ts
ContentTooLong: 105;
```

***

### ContractPaused

```ts
ContractPaused: 121;
```

***

### CredentialAuthorityNotSet

```ts
CredentialAuthorityNotSet: 197;
```

***

### DeadlineExpired

```ts
DeadlineExpired: 157;
```

***

### DuplicateSigner

```ts
DuplicateSigner: 158;
```

***

### EmptyList

```ts
EmptyList: 205;
```

***

### EpochStillActive

```ts
EpochStillActive: 201;
```

***

### GateBalanceTooLow

```ts
GateBalanceTooLow: 155;
```

***

### GovernanceNotConfigured

```ts
GovernanceNotConfigured: 161;
```

***

### GraphEntryExpired

```ts
GraphEntryExpired: 128;
```

***

### IndexCorrupted

```ts
IndexCorrupted: 211;
```

***

### InsufficientSigners

```ts
InsufficientSigners: 115;
```

Fewer valid signers than the pool's M-of-N threshold requires.

***

### InvalidAmount

```ts
InvalidAmount: 125;
```

***

### InvalidAttestationWindow

```ts
InvalidAttestationWindow: 171;
```

***

### InvalidBatchSize

```ts
InvalidBatchSize: 152;
```

***

### InvalidBps

```ts
InvalidBps: 160;
```

***

### InvalidCooldown

```ts
InvalidCooldown: 127;
```

***

### InvalidCredentialRoot

```ts
InvalidCredentialRoot: 199;
```

***

### InvalidPageLimit

```ts
InvalidPageLimit: 151;
```

***

### InvalidPostId

```ts
InvalidPostId: 139;
```

***

### InvalidProposalId

```ts
InvalidProposalId: 165;
```

***

### InvalidProposalMetadata

```ts
InvalidProposalMetadata: 164;
```

***

### InvalidProposalValue

```ts
InvalidProposalValue: 162;
```

***

### InvalidPublicKey

```ts
InvalidPublicKey: 198;
```

***

### InvalidQuorum

```ts
InvalidQuorum: 207;
```

***

### InvalidQuorumFloor

```ts
InvalidQuorumFloor: 208;
```

***

### InvalidReason

```ts
InvalidReason: 153;
```

***

### InvalidReportExpiry

```ts
InvalidReportExpiry: 178;
```

***

### InvalidRevealTime

```ts
InvalidRevealTime: 146;
```

***

### InvalidSignature

```ts
InvalidSignature: 202;
```

***

### InvalidThreshold

```ts
InvalidThreshold: 114;
```

***

### InvalidTimeLock

```ts
InvalidTimeLock: 209;
```

***

### InvalidUsernameFormat

```ts
InvalidUsernameFormat: 203;
```

***

### InvalidVerdict

```ts
InvalidVerdict: 138;
```

***

### InvalidVoteWindow

```ts
InvalidVoteWindow: 210;
```

***

### InvalidWasmHash

```ts
InvalidWasmHash: 173;
```

***

### LowBalance

```ts
LowBalance: 117;
```

***

### MathOverflow

```ts
MathOverflow: 143;
```

***

### MissingProposalAddress

```ts
MissingProposalAddress: 163;
```

***

### NoModerationDecision

```ts
NoModerationDecision: 181;
```

***

### NotBlocked

```ts
NotBlocked: 108;
```

***

### NotDeleted

```ts
NotDeleted: 150;
```

***

### NotFollowing

```ts
NotFollowing: 123;
```

***

### NotInitialized

```ts
NotInitialized: 101;
```

***

### NotPaused

```ts
NotPaused: 120;
```

***

### NotPostAuthor

```ts
NotPostAuthor: 145;
```

***

### NoVotesCast

```ts
NoVotesCast: 167;
```

***

### NoVotingPower

```ts
NoVotingPower: 192;
```

***

### OracleAlreadyRegistered

```ts
OracleAlreadyRegistered: 169;
```

***

### OracleNotRegistered

```ts
OracleNotRegistered: 170;
```

***

### PartyCannotVote

```ts
PartyCannotVote: 191;
```

***

### PoolAdminExists

```ts
PoolAdminExists: 131;
```

***

### PoolAdminNotFound

```ts
PoolAdminNotFound: 130;
```

***

### PoolExists

```ts
PoolExists: 113;
```

***

### PoolNotFound

```ts
PoolNotFound: 112;
```

***

### PostNotCommitted

```ts
PostNotCommitted: 147;
```

***

### PostNotFound

```ts
PostNotFound: 110;
```

***

### ProfileNotFound

```ts
ProfileNotFound: 111;
```

***

### ProofTooDeep

```ts
ProofTooDeep: 200;
```

***

### ProposalExpired

```ts
ProposalExpired: 133;
```

The proposal's vote window has closed; it can no longer be acted on.

***

### ProposalNotActive

```ts
ProposalNotActive: 166;
```

***

### ProposalNotFound

```ts
ProposalNotFound: 132;
```

***

### QuorumNotMet

```ts
QuorumNotMet: 135;
```

***

### RateLimited

```ts
RateLimited: 144;
```

***

### ReportAlreadyResolved

```ts
ReportAlreadyResolved: 179;
```

***

### ReportNotExpired

```ts
ReportNotExpired: 180;
```

***

### ReportNotFound

```ts
ReportNotFound: 137;
```

***

### RevealTimeNotReached

```ts
RevealTimeNotReached: 148;
```

***

### SelfInteractionNotAllowed

```ts
SelfInteractionNotAllowed: 124;
```

***

### SlippageExceeded

```ts
SlippageExceeded: 159;
```

***

### TimeLockNotExpired

```ts
TimeLockNotExpired: 134;
```

***

### TipCooldownActive

```ts
TipCooldownActive: 126;
```

The per-tipper tip cooldown window is still active.

***

### TooManyOpenReports

```ts
TooManyOpenReports: 177;
```

***

### TooManyPoolAdmins

```ts
TooManyPoolAdmins: 206;
```

***

### TreasuryNotSet

```ts
TreasuryNotSet: 154;
```

***

### Unauthorized

```ts
Unauthorized: 109;
```

***

### UnauthorizedRole

```ts
UnauthorizedRole: 129;
```

Caller does not hold the role required for this entry-point.

***

### UnauthorizedSigner

```ts
UnauthorizedSigner: 116;
```

A signer address is not a member of the pool's admin set.

***

### UpgradeHashMismatch

```ts
UpgradeHashMismatch: 174;
```

***

### UpgradeNotProposed

```ts
UpgradeNotProposed: 175;
```

***

### UsernameReserved

```ts
UsernameReserved: 204;
```

***

### UsernameTaken

```ts
UsernameTaken: 102;
```

***

### UsernameTooLong

```ts
UsernameTooLong: 104;
```

***

### UsernameTooShort

```ts
UsernameTooShort: 103;
```

***

### VetoWindowClosed

```ts
VetoWindowClosed: 168;
```

***

### VoteAlreadyWithdrawn

```ts
VoteAlreadyWithdrawn: 195;
```

***

### VoteNotFound

```ts
VoteNotFound: 194;
```

***

### VotingClosed

```ts
VotingClosed: 189;
```

***

### VotingStillOpen

```ts
VotingStillOpen: 190;
```

***

### WrongToken

```ts
WrongToken: 118;
```

***

### ZeroAddress

```ts
ZeroAddress: 140;
```
