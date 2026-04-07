# Runtime Provider Profile Switcher Design

## Summary

Add a startup-time profile switcher for this repo's OpenCode + oh-my-opencode setup so a user can launch with `copilot`, `codeplan`, or `hybrid` routing preferences without modifying the base configuration files.

The system should keep multiple providers connected at the same time and only switch the preferred `agents`, `categories`, and fallback ordering for the current launch.

## Problem

This repo already supports multi-provider model resolution at runtime, including connected-provider discovery, per-agent overrides, per-category overrides, and fallback chains. However, the user experience is still centered around a relatively static installed configuration.

That is a mismatch for users who actively maintain two useful subscriptions at once, such as:

- GitHub Copilot for GPT, Gemini, Grok, and Claude-family access
- Alibaba CodePlan Lite or adjacent providers for Qwen, GLM, MiniMax, and Kimi-family access

The user does not want to re-run installation or hand-edit the main config every time they want a different provider preference. They want startup-time selection that affects only the current invocation.

## Goals

- Support startup-time selection of routing preference profiles
- Preserve existing base config files as the source of truth
- Avoid requiring users to disconnect providers or rewrite provider registration
- Reuse existing oh-my-opencode merge semantics and runtime model resolution behavior
- Work well in a cross-platform bootstrap repo

## Non-Goals

- No in-session hot switching after OpenCode is already running
- No rewrite of provider registration or authentication flow
- No custom model resolver fork just for this feature
- No permanent mutation of the user's main config files during launch

## Existing Architecture Constraints

The design must fit the current implementation realities:

1. `src/plugin-config.ts` already defines the merge contract:
   - `agents`, `categories`, and `claude_code` are deep-merged
   - `disabled_*` arrays are union-merged
   - other fields override directly

2. Runtime selection already supports multiple connected providers:
   - `src/shared/connected-providers-cache.ts` records connected providers and provider-model inventory
   - `src/shared/model-resolution-pipeline.ts` chooses models using available models, connected providers, user fallback models, category defaults, and hardcoded fallback chains

3. The current system already understands multiple non-native providers such as:
   - `github-copilot`
   - `zai-coding-plan`
   - `opencode-go`
   - `opencode`
   - `kimi-for-coding`

Because of that, the right extension point is not the provider layer. The right extension point is a launch-time config overlay layer.

## Proposed Solution

Implement a wrapper-based runtime profile switcher with temporary config overlays.

### Core Idea

Keep the user's normal base configuration intact. At startup:

1. Select a profile: `copilot`, `codeplan`, or `hybrid`
2. Load a profile overlay file containing only the fields that differ from the base config
3. Merge base config plus profile overlay using the same semantics as `mergeConfigs()` in `src/plugin-config.ts`
4. Write the merged result to a temporary config file
5. Launch OpenCode using that temporary config for this invocation only

This turns provider preference switching into a routing-policy problem rather than an installation problem.

## Profiles

### 1. `copilot`

Purpose: prefer GitHub Copilot backed models whenever possible.

Expected tendencies:

- `ultrabrain`, `oracle`: GPT / Gemini / Claude via Copilot or native providers if present
- `visual-engineering`: Gemini-family preference if available
- `quick`: fast Copilot-friendly defaults
- codeplan providers remain available only as fallback

### 2. `codeplan`

Purpose: prefer CodePlan-adjacent providers such as `zai-coding-plan` and `opencode-go`.

Expected tendencies:

- `quick`: Qwen, MiniMax, or light GLM where available
- `writing`: Kimi-family preference
- `unspecified-*`: GLM / Kimi / MiniMax first, Copilot second
- Copilot remains available only as fallback

### 3. `hybrid`

Purpose: route by task strength instead of provider loyalty.

Suggested default routing:

- `writing` -> Kimi-family
- `quick` -> Qwen or MiniMax
- `ultrabrain` -> GPT-5.4 or strongest available reasoning model
- `visual-engineering` -> Gemini or GLM depending on availability
- `deep` -> Codex-style or strongest code-focused model

This profile is the most aligned with users who hold both subscriptions because it captures complementary strengths.

## File Layout

Recommended repo layout for this feature:

```text
profiles/
  copilot.oh-my-opencode.jsonc
  codeplan.oh-my-opencode.jsonc
  hybrid.oh-my-opencode.jsonc

scripts/
  omo-run.ts
  lib/
    load-jsonc.ts
    merge-omo-config.ts
    profile-resolver.ts
    temp-config.ts
```

Notes:

- Profile files should contain only diffs, not full config copies
- The merge helper should mirror `src/plugin-config.ts:mergeConfigs()` closely so behavior stays predictable
- Temporary config generation should live in a focused helper instead of being embedded into the CLI entrypoint

## Command UX

Primary interface:

```bash
omo-run --profile copilot
omo-run --profile codeplan
omo-run --profile hybrid
omo-run --profile hybrid "fix this bug"
```

Secondary shorthand aliases can be added later if desired:

```bash
omo-copilot
omo-codeplan
omo-hybrid
```

But the first implementation should prefer one explicit wrapper command because it is easier to document and test.

## Launch Flow

```text
user command
  -> parse profile argument
  -> locate base oh-my-opencode config
  -> locate selected profile overlay
  -> parse both as JSONC
  -> merge with oh-my-opencode-compatible semantics
  -> write temp merged config
  -> launch opencode with temp config path
  -> cleanup temp file on exit if safe
```

## Configuration Semantics

The overlay layer must follow the same rules users already rely on:

- `agents`: deep merge
- `categories`: deep merge
- `claude_code`: deep merge
- `disabled_*`: set union
- all other fields: profile value overrides base

This is important because users already understand those semantics from the main product. A different merge contract in the wrapper would be surprising and brittle.

## Profile Content Strategy

Profile files should mainly override:

- `agents.<name>.model`
- `agents.<name>.fallback_models`
- `categories.<name>.model`
- `categories.<name>.fallback_models`
- maybe `variant` where appropriate

They should generally not redefine unrelated fields.

Example shape:

```jsonc
{
  "categories": {
    "quick": {
      "model": "opencode-go/minimax-m2.5"
    },
    "writing": {
      "model": "opencode-go/kimi-k2.5"
    },
    "ultrabrain": {
      "fallback_models": [
        "github-copilot/gpt-5.4",
        "zai-coding-plan/glm-5"
      ]
    }
  }
}
```

## Why Wrapper Instead of Direct Config Mutation

Directly rewriting the active config file before launch is tempting but inferior.

Problems with direct mutation:

- concurrent terminals can stomp each other
- crashes can leave the wrong profile behind
- difficult to reason about what the true base config is
- harder to test safely

Wrapper plus temp config avoids all of those problems while preserving the user's stable config state.

## Error Handling

The wrapper should fail clearly when:

- the selected profile name is unknown
- base config file cannot be found
- profile overlay file cannot be found
- either file contains invalid JSONC
- temp config file cannot be written
- `opencode` executable is missing

Errors should be actionable, for example:

- `Unknown profile "codeplna". Expected one of: copilot, codeplan, hybrid.`
- `Profile overlay not found: profiles/hybrid.oh-my-opencode.jsonc`
- `OpenCode executable not found in PATH.`

## Cross-Platform Considerations

This repo is explicitly cross-platform, so the wrapper design should avoid shell-fragile behavior.

Preferred implementation choices:

- implement in TypeScript or Bun, not bash-only
- avoid shell-specific JSON tools such as `jq` as a hard dependency
- use platform-neutral temp file creation
- avoid symlink-only approaches as the primary path

## Testing Plan

### Unit Tests

- parse profile argument correctly
- merge overlay with base config using current merge semantics
- preserve unrelated base config fields
- union `disabled_*` arrays correctly
- reject unknown profiles

### Integration Tests

- generate temp config for each profile successfully
- launch command receives expected config path
- profile-specific merged output contains expected agent/category overrides
- cleanup behavior works on normal exit

### Manual Verification

With both Copilot and CodePlan-related providers authenticated:

1. run `omo-run --profile copilot`
2. run `omo-run --profile codeplan`
3. run `omo-run --profile hybrid`
4. inspect generated config or logs to verify effective model preferences
5. run doctor or provider cache inspection to confirm connected providers remain unchanged

## Open Questions

These are implementation details, not design blockers:

1. What exact OpenCode flag or config path injection mechanism should the wrapper use?
2. Should temp config files be deleted eagerly on exit, or retained under a debug flag?
3. Should the wrapper support both message-passing mode and interactive mode in v1?

The recommended v1 answer is:

- use the simplest supported config-path injection mechanism already available in the user's launcher flow
- delete temp files by default
- support both interactive launch and optional message argument if straightforward

## Recommended First Iteration

V1 should include only:

- one wrapper command: `omo-run`
- three built-in profiles: `copilot`, `codeplan`, `hybrid`
- one merge helper compatible with oh-my-opencode config semantics
- one temp-config writer
- tests for merge behavior and profile selection
- short documentation section showing how to use it

V1 should not include:

- hot switching after process start
- dynamic profile editing UI
- automatic benchmarking-based routing
- per-command heuristic route inference beyond the selected profile

## Recommendation

Implement the runtime switcher as a wrapper command with temporary config overlays.

That gives the user exactly what they asked for:

- both provider ecosystems stay configured and connected
- startup-time selection of preferred routing behavior
- no mutation of the base config
- alignment with existing runtime fallback and provider cache behavior

It is the smallest change that matches the current architecture instead of fighting it.
