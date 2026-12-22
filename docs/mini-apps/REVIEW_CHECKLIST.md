# Mini app review checklist

The shared checklist for reviewing a mini app submission. The rules behind it are
in the [Submission Guide](./SUBMISSION_GUIDE.md); bridge behavior is in
[`BRIDGE_API.md`](./BRIDGE_API.md).

**How to use it**

1. Copy the template below into a comment on the submission pull request.
2. Check each item, or replace the box with `N/A` and a reason.
3. Items marked **[blocker]** must pass before approval. Record any other failed
   item as a finding, and decide whether it has to be fixed first.
4. For an update, redo the whole checklist if permissions, the entry-point
   origin, data handling, or signing or posting behavior changed. Otherwise
   review the sections the change touches.

---

## Template

```markdown
## Mini app review

- **App / version:**
- **Publisher / security contact:**
- **Commit or build reviewed:**
- **Entry point:**
- **Host and bridge version tested:**
- **Reviewer / date:**

### 1. Manifest

- [ ] **[blocker]** Validates against `docs/mini-apps/manifest.schema.json`, with no extra fields
- [ ] **[blocker]** `entryPoint` is a stable HTTPS URL on the publisher's own origin, and any redirect stays on it
- [ ] `name`, `description` and `icon` match what the app does and do not imitate Linkora or another app
- [ ] `version` is higher than the published version and follows the guide's versioning rules

### 2. Permissions

- [ ] **[blocker]** Every declared permission is used by a feature in the app
- [ ] **[blocker]** Every bridge method the app calls is covered by a declared permission
- [ ] The submission explains why each permission is needed
- [ ] The target host implements each method (listed by `bridge.getVersion`)
- [ ] No deprecated bridge methods are used
- [ ] The app stays usable, or explains itself, when a permission or method is unavailable

| Permission | Used for | Justified? |
| ---------- | -------- | ---------- |
|            |          |            |

### 3. Security

- [ ] **[blocker]** Never asks for, stores or transmits a seed phrase, private key, password or session token
- [ ] **[blocker]** Signing, tipping and posting start from a clear user action, and the app describes them truthfully
- [ ] **[blocker]** Only broadcasts XDR returned by a successful signing call
- [ ] **[blocker]** A rejected request is treated as cancelled: no automatic retry, no false success message
- [ ] **[blocker]** Does not imitate host UI such as confirmation sheets, or try to leave the WebView or its origin
- [ ] **[blocker]** Source is readable or the build is reproducible; no obfuscated code and no remote code outside the reviewed origin
- [ ] Untrusted text (usernames, posts, pool names) is escaped, not inserted as HTML
- [ ] Third-party scripts are listed, pinned to a version and use Subresource Integrity
- [ ] Dependencies have no known high or critical vulnerabilities

### 4. Privacy and policy

- [ ] **[blocker]** Every network destination is disclosed, and matches the traffic seen while testing
- [ ] **[blocker]** Content and purpose comply with Linkora policy and applicable law
- [ ] Collects only the data its features need, and says what is stored, where and for how long
- [ ] No undisclosed tracking, advertising or fingerprinting
- [ ] Fees, rewards and financial risks are stated before the user commits
- [ ] A reliable security contact is provided

### 5. UX and reliability

- [ ] **[blocker]** Loads and completes its main task in a supported host
- [ ] Shows distinct loading, empty and error states
- [ ] Handles offline use, bridge errors and a disconnected wallet without breaking
- [ ] Usable on a small phone (about 360 px wide) without horizontal scrolling
- [ ] Controls have labels, text contrast meets WCAG AA, and touch targets are about 44 px
- [ ] Amounts show the asset and the correct number of decimals

### Findings

| #   | Severity (blocker / should fix / note) | Finding | Status |
| --- | -------------------------------------- | ------- | ------ |
|     |                                        |         |        |

### Decision

- [ ] Approved for the version and permissions above
- [ ] Changes requested
- [ ] Rejected

**Reason:**
```
