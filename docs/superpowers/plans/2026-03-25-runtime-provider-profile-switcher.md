# Runtime Provider Profile Switcher Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a startup-time profile switcher so users can launch oh-my-opencode with `copilot`, `codeplan`, or `hybrid` routing preferences without mutating their base config.

**Architecture:** Implement a new CLI subcommand that loads the base oh-my-opencode config, merges a built-in profile overlay using the same merge semantics as `src/plugin-config.ts`, writes a temporary JSON config file, and launches `opencode` with plugin config injection for the current invocation only. Keep the implementation split between a focused runner, merge helpers, and profile definitions so tests can verify each boundary independently.

**Tech Stack:** Bun, TypeScript, Commander.js, jsonc-parser, existing shared config utilities, Bun test.

---

## Chunk 1: Profile runner core

### Task 1: Add failing tests for config path discovery and overlay merge semantics

**Files:**
- Create: `src/cli/profile-runner.test.ts`
- Reference: `src/plugin-config.ts`
- Reference: `src/shared/jsonc-parser.ts`
- Reference: `src/shared/deep-merge.ts`

- [ ] **Step 1: Write a failing test for selecting the user or project base config path**

Cover:
- `.jsonc` preferred over `.json`
- project config path under `.opencode/oh-my-opencode.*`
- user config path under the OpenCode config dir

- [ ] **Step 2: Run the single test to verify it fails**

Run: `bun test src/cli/profile-runner.test.ts`
Expected: FAIL because the runner helpers do not exist yet

- [ ] **Step 3: Write a failing test for merge semantics matching plugin config behavior**

Cover:
- `agents` deep merge
- `categories` deep merge
- `claude_code` deep merge
- `disabled_*` union merge
- non-special keys override directly

- [ ] **Step 4: Run the test file again to verify the merge test also fails**

Run: `bun test src/cli/profile-runner.test.ts`
Expected: FAIL with missing exports or unimplemented logic

- [ ] **Step 5: Implement minimal helpers in a new runner module**

Create focused exports in `src/cli/profile-runner.ts` for:
- base config detection
- overlay merge
- profile name validation

- [ ] **Step 6: Run the test file to verify these tests pass**

Run: `bun test src/cli/profile-runner.test.ts`
Expected: PASS for discovery and merge cases

### Task 2: Add failing tests for temporary config writing and launch command construction

**Files:**
- Modify: `src/cli/profile-runner.test.ts`
- Modify: `src/cli/profile-runner.ts`

- [ ] **Step 1: Write a failing test for temp config generation**

Cover:
- temp file is created
- merged config content is written
- output is valid JSON

- [ ] **Step 2: Write a failing test for building the opencode launch command**

Cover:
- forwards message args
- injects the temp config path into the child process environment
- preserves caller environment

- [ ] **Step 3: Run the test file to verify these new tests fail**

Run: `bun test src/cli/profile-runner.test.ts`
Expected: FAIL in temp config or launch construction assertions

- [ ] **Step 4: Implement the minimal temp-config and command-building logic**

Keep helpers small and colocated unless a file clearly needs splitting.

- [ ] **Step 5: Run the test file to verify all profile-runner tests pass**

Run: `bun test src/cli/profile-runner.test.ts`
Expected: PASS

## Chunk 2: CLI surface and built-in profiles

### Task 3: Add failing tests for a new CLI command

**Files:**
- Modify: `src/cli/index.test.ts`
- Modify: `src/cli/cli-program.ts`
- Reference: existing CLI tests under `src/cli/*.test.ts`

- [ ] **Step 1: Write a failing CLI test for the new command shape**

Command shape:
- `oh-my-opencode profile-run --profile copilot`
- `oh-my-opencode profile-run --profile hybrid "fix this bug"`

Assertions:
- commander accepts the command
- invalid profile exits with an actionable error

- [ ] **Step 2: Run the targeted CLI test to verify it fails**

Run: `bun test src/cli/index.test.ts`
Expected: FAIL because command is not registered yet

- [ ] **Step 3: Add the new subcommand to `src/cli/cli-program.ts`**

Expose options:
- `--profile <copilot|codeplan|hybrid>` required
- optional `--directory <path>`
- optional passthrough message

- [ ] **Step 4: Re-run the targeted CLI test to verify the command is registered**

Run: `bun test src/cli/index.test.ts`
Expected: PASS for registration and validation cases

### Task 4: Add built-in overlay profile files

**Files:**
- Create: `profiles/copilot.oh-my-opencode.jsonc`
- Create: `profiles/codeplan.oh-my-opencode.jsonc`
- Create: `profiles/hybrid.oh-my-opencode.jsonc`
- Modify: `src/cli/profile-runner.test.ts`

- [ ] **Step 1: Write a failing test that loads each built-in profile file**

Assertions:
- all three files exist
- each parses as JSONC
- each contains only valid override-shaped config

- [ ] **Step 2: Run the test file to verify it fails before profile files exist**

Run: `bun test src/cli/profile-runner.test.ts`
Expected: FAIL on missing profile fixtures

- [ ] **Step 3: Add minimal but practical overlay contents for each profile**

Guidance:
- `copilot`: bias categories/agents toward `github-copilot/*`
- `codeplan`: bias toward `zai-coding-plan/*` and `opencode-go/*`
- `hybrid`: route by domain strengths rather than one provider family

- [ ] **Step 4: Re-run the profile-runner tests**

Run: `bun test src/cli/profile-runner.test.ts`
Expected: PASS with real profile files

## Chunk 3: End-to-end docs and verification

### Task 5: Document how to use the new command

**Files:**
- Modify: `docs/guide/installation.md`
- Optionally create: `docs/guide/runtime-profiles.md`

- [ ] **Step 1: Add a short usage section for profile-based launches**

Document:
- when to use `copilot`
- when to use `codeplan`
- when to use `hybrid`
- that providers remain connected and only routing preference changes

- [ ] **Step 2: Run a targeted docs sanity read**

Check that examples match the implemented CLI syntax exactly.

### Task 6: Run final verification

**Files:**
- Verify all files touched in this plan

- [ ] **Step 1: Run focused runner tests**

Run: `bun test src/cli/profile-runner.test.ts src/cli/index.test.ts`
Expected: PASS

- [ ] **Step 2: Run typecheck**

Run: `bun run typecheck`
Expected: PASS

- [ ] **Step 3: Run build**

Run: `bun run build`
Expected: PASS

- [ ] **Step 4: Do one manual command smoke test**

Run a `profile-run` command in a harmless mode or with mocked launch execution if tests already cover spawning.
Expected: confirms command wiring and temp config generation path are exercised.

- [ ] **Step 5: Summarize exact files changed and any residual limitations**

Include:
- no hot-switching after launch
- startup-time routing only
- provider availability still governed by connected-provider cache and actual authentication state
