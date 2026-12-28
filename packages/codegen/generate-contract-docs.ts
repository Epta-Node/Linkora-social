/**
 * Contract doc-comment → markdown reference generator (Epta-Node#2104).
 *
 * For every contract crate in the `packages/contracts` workspace this script
 * parses `<crate>/src/lib.rs` and renders the contract's public surface into
 * the generated region of `docs/CONTRACT_API.md`:
 *
 * - the crate's `//!` module documentation as the section introduction;
 * - every `pub fn` declared inside a contract `impl` block, with its full
 *   signature and the joined `///` doc comment paragraphs;
 * - every `#[contractevent]` struct, with its doc comment, payload fields and
 *   the fields marked `#[topic]`.
 *
 * Generation FAILS when a public contract function or an event declaration
 * has no `///` doc comment — undocumented public signatures cannot reach the
 * reference, so the reference cannot drift from the implementation.
 *
 * No cargo build is required: the source files are the input, which keeps both
 * local regeneration and CI checking cheap.
 *
 * Usage:
 *   pnpm --filter @linkora/codegen docs          # regenerate docs/CONTRACT_API.md
 *   pnpm --filter @linkora/codegen docs:check    # fail if the committed file is stale
 *
 * `tsx generate-contract-docs.ts [--check]`
 */
import { readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const CONTRACTS_DIR = resolve(ROOT, "packages/contracts");
const TARGET_FILE = resolve(ROOT, "docs/CONTRACT_API.md");

const BEGIN_MARKER =
  "<!-- generated-contract-reference-begin — regenerate with `pnpm contract-docs` (packages/codegen/generate-contract-docs.ts) -->";
const END_MARKER = "<!-- generated-contract-reference-end -->";

interface ContractCrate {
  /** Cargo package name, e.g. `linkora-vesting`. */
  crate: string;
  /** Workspace member path relative to packages/contracts, e.g. `contracts/linkora-vesting`. */
  member: string;
}

interface ContractFunction {
  name: string;
  signature: string;
  docs: string[];
}

interface ContractEventField {
  name: string;
  type: string;
  topic: boolean;
}

interface ContractEvent {
  name: string;
  docs: string[];
  fields: ContractEventField[];
}

interface ParsedCrate {
  crate: string;
  moduleDocs: string[];
  functions: ContractFunction[];
  events: ContractEvent[];
}

/** Every workspace member built as a contract (`crate-type` includes `cdylib`). */
function discoverContracts(): ContractCrate[] {
  const workspace = readFileSync(resolve(CONTRACTS_DIR, "Cargo.toml"), "utf-8");
  const members = [
    ...(workspace.match(/members\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g),
  ]
    .map((m) => m[1]!)
    .sort();
  const crates: ContractCrate[] = [];
  for (const member of members) {
    const manifest = readFileSync(resolve(CONTRACTS_DIR, member, "Cargo.toml"), "utf-8");
    if (!/crate-type\s*=\s*\[[^\]]*"cdylib"/.test(manifest)) continue;
    const crate = manifest.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
    if (!crate) throw new Error(`No package name in ${member}/Cargo.toml`);
    crates.push({ crate, member });
  }
  return crates;
}

/** Collect consecutive `///` doc-comment lines above the item being parsed. */
function parseCrate(crate: string, member: string): ParsedCrate {
  const file = resolve(CONTRACTS_DIR, member, "src/lib.rs");
  const lines = readFileSync(file, "utf-8").split("\n");

  const moduleDocs: string[] = [];
  const functions: ContractFunction[] = [];
  const events: ContractEvent[] = [];

  let pendingDocs: string[] = [];
  let inImpl = false;
  let implIndent = 0;
  let eventPending = false;
  let eventStruct: ContractEvent | null = null;
  let lastAttrWasTopic = false;

  const clearDocs = () => {
    pendingDocs = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index]!;
    const line = raw.replace(/\r$/, "");
    const stripped = line.trim();

    // Module documentation (`//!`) only appears at the top of the file.
    if (stripped.startsWith("//!")) {
      moduleDocs.push(stripped.slice(3).replace(/^\s/, ""));
      continue;
    }

    if (stripped.startsWith("///")) {
      if (eventStruct) {
        // Field-level doc comments describe a payload field, not the event
        // itself; consume them here so they never leak into the next item.
        pendingDocs = [];
      } else {
        pendingDocs.push(stripped.slice(3).replace(/^ /, ""));
      }
      continue;
    }

    if (stripped.startsWith("#[")) {
      if (stripped.startsWith("#[contractevent")) {
        eventPending = true;
      }
      lastAttrWasTopic = stripped === "#[topic]";
      continue;
    }

    if (eventStruct) {
      if (stripped === "}") {
        events.push(eventStruct);
        eventStruct = null;
      } else {
        const field = stripped.match(/^pub\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.+?),?$/);
        if (field) {
          eventStruct.fields.push({
            name: field[1]!,
            type: field[2]!.trim(),
            topic: lastAttrWasTopic,
          });
        }
      }
      lastAttrWasTopic = false;
      continue;
    }

    const structMatch = stripped.match(/^pub struct ([A-Za-z0-9_]+)\s*\{/);
    if (eventPending && structMatch) {
      eventStruct = { name: structMatch[1]!, docs: pendingDocs, fields: [] };
      eventPending = false;
      clearDocs();
      lastAttrWasTopic = false;
      continue;
    }
    eventPending = false;

    const implMatch = line.match(/^(\s*)impl\b/);
    if (implMatch && !inImpl) {
      inImpl = true;
      implIndent = implMatch[1]!.length;
      clearDocs();
      continue;
    }

    if (inImpl && stripped === "}" && raw.length - raw.trimStart().length === implIndent) {
      inImpl = false;
      clearDocs();
      continue;
    }

    const fnMatch = stripped === "" ? null : line.match(/^\s+pub fn ([A-Za-z_][A-Za-z0-9_]*)\(/);
    if (inImpl && fnMatch) {
      const signature = readSignature(lines, index, fnMatch[1]!);
      functions.push({ name: fnMatch[1]!, signature, docs: pendingDocs });
      clearDocs();
      lastAttrWasTopic = false;
      continue;
    }

    if (stripped === "") continue;
    clearDocs();
    lastAttrWasTopic = false;
  }

  if (eventStruct) events.push(eventStruct);

  return { crate, moduleDocs, functions, events };
}

/**
 * Reassemble a (possibly multi-line) `pub fn` signature from the source text:
 * join lines from the declaration until parentheses balance and the statement
 * reaches its `{` (or `;` for a declaration-only item), then collapse runs of
 * whitespace so the rendered signature is one deterministic line.
 */
function readSignature(lines: string[], startIndex: number, name: string): string {
  const collected: string[] = [];
  let depth = 0;
  for (let i = startIndex; i < lines.length && i - startIndex < 40; i++) {
    const line = lines[i]!.replace(/\/\/.*$/, "").replace(/\r$/, "");
    collected.push(line);
    for (const ch of line) {
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
    }
    const joined = collected.join(" ");
    const bodyIndex = joined.indexOf("{");
    const semiIndex = joined.indexOf(";");
    const terminator = bodyIndex === -1 ? semiIndex : bodyIndex;
    if (depth <= 0 && terminator !== -1) {
      return collapse(joined.slice(0, terminator));
    }
  }
  throw new Error(`Could not reassemble signature for ${name}`);
}

function collapse(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/,\s*\)/g, ")")
    .trim();
}

/**
 * Render collected doc-comment lines verbatim: they are already markdown, and
 * several contract doc comments contain lists or fenced examples that
 * re-flowing into paragraphs would mangle.
 */
function renderDocLines(docs: string[]): string {
  return docs.join("\n");
}

function renderDocSingleLine(docs: string[]): string {
  return docs.join(" ").replace(/\|/g, "\\|");
}

function renderCrate(parsed: ParsedCrate): string {
  const out: string[] = [];
  out.push(`### ${parsed.crate}`, "");
  out.push(
    parsed.moduleDocs.length > 0
      ? renderDocLines(parsed.moduleDocs)
      : `Source: \`packages/contracts/contracts/${parsed.crate}/src/lib.rs\`.`
  );
  out.push("");
  out.push(`Entry points: **${parsed.functions.length}** · Events: **${parsed.events.length}**`, "");
  out.push("#### Functions", "");
  for (const fn of parsed.functions) {
    out.push(`**\`${fn.name}\`**`, "", "```rust", fn.signature, "```", "");
    out.push(renderDocLines(fn.docs), "");
  }
  out.push("#### Events", "");
  out.push("| Event | Emitted when | Payload | Topics |");
  out.push("| --- | --- | --- | --- |");
  for (const event of parsed.events) {
    const payload = event.fields.map((f) => `\`${f.name}: ${f.type}\``).join(", ");
    const topics = event.fields.filter((f) => f.topic).map((f) => `\`${f.name}\``).join(", ");
    out.push(`| \`${event.name}\` | ${renderDocSingleLine(event.docs)} | ${payload} | ${topics} |`);
  }
  out.push("");
  return out.join("\n");
}

function renderReference(crates: ParsedCrate[]): string {
  const out: string[] = [];
  out.push(BEGIN_MARKER, "");
  out.push("## Contract Functions and Events (generated)", "");
  out.push(
    "This section is generated from the Rust doc comments in `packages/contracts` by",
    "`packages/codegen/generate-contract-docs.ts`. Regenerate it with `pnpm contract-docs`;",
    "CI runs `pnpm contract-docs:check` and fails when the committed file is stale.",
    "Generation itself fails when any public contract function or `#[contractevent]`",
    "declaration lacks a doc comment, so an undocumented signature cannot ship silently.",
    ""
  );
  for (const crate of crates) out.push(renderCrate(crate));
  out.push(END_MARKER, "");
  return out.join("\n");
}

function undocumentedViolations(crates: ParsedCrate[]): string[] {
  const violations: string[] = [];
  for (const crate of crates) {
    for (const fn of crate.functions) {
      if (fn.docs.length === 0) violations.push(`${crate.crate}: function \`${fn.name}\``);
    }
    for (const event of crate.events) {
      if (event.docs.length === 0) violations.push(`${crate.crate}: event \`${event.name}\``);
    }
    if (crate.functions.length === 0) {
      violations.push(`${crate.crate}: no contract entry points were parsed from src/lib.rs`);
    }
  }
  return violations;
}

function spliceRegion(current: string, region: string): string {
  const begin = current.indexOf(BEGIN_MARKER);
  const end = current.indexOf(END_MARKER);
  if (begin === -1 || end === -1 || end < begin) {
    throw new Error(
      `docs/CONTRACT_API.md is missing the ${begin === -1 ? "begin" : "end"} marker for the generated contract reference.\n` +
        `Add both markers, keeping the hand-written content outside them:\n` +
        `${BEGIN_MARKER}\n…generated reference…\n${END_MARKER}`
    );
  }
  const before = current.slice(0, begin).replace(/\n+$/, "\n\n");
  const after = current.slice(end + END_MARKER.length).replace(/^\n+/, "\n");
  // Canonical join: region content, one blank line, then the hand-written
  // remainder. Re-running the generator therefore converges instead of
  // accumulating blank lines at the seam.
  return `${before}${region.replace(/\n+$/, "")}\n\n${after}`;
}

function main(): void {
  const check = process.argv.includes("--check");
  const crates = discoverContracts().map(({ crate, member }) => parseCrate(crate, member));

  const violations = undocumentedViolations(crates);
  if (violations.length > 0) {
    console.error(
      "Contract reference generation failed — public signatures without doc comments:"
    );
    for (const violation of violations) console.error(`  - ${violation}`);
    console.error(
      "Document each item with `///` doc comments in its contract src/lib.rs and regenerate."
    );
    process.exit(1);
  }

  const region = renderReference(crates);
  const current = readFileSync(TARGET_FILE, "utf-8");
  const next = spliceRegion(current, region);

  if (check) {
    if (next !== current) {
      console.error(
        "docs/CONTRACT_API.md is stale: the generated contract reference does not match the contract sources.\n" +
          "Run `pnpm contract-docs` and commit the result."
      );
      process.exit(1);
    }
    console.log(
      `docs/CONTRACT_API.md is up to date (${crates.reduce(
        (total, crate) => total + crate.functions.length,
        0
      )} entry points, ${crates.reduce((total, crate) => total + crate.events.length, 0)} events).`
    );
    return;
  }

  writeFileSync(TARGET_FILE, next);
  console.log(`Regenerated docs/CONTRACT_API.md (${crates.length} contract crates).`);
}

main();
