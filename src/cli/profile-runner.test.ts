import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  buildProfileRunEnv,
  createTempProfileConfigDir,
  getBuiltInProfilePath,
  loadBuiltInProfile,
  mergeProfileConfig,
  resolveBaseOmoConfigPath,
  resolveProfileName,
} from "./profile-runner"

describe("profile runner", () => {
  let tempRoot = ""
  let originalConfigDir: string | undefined

  beforeEach(() => {
    tempRoot = join(tmpdir(), `omo-profile-runner-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    mkdirSync(tempRoot, { recursive: true })
    originalConfigDir = process.env.OPENCODE_CONFIG_DIR
    process.env.OPENCODE_CONFIG_DIR = join(tempRoot, "user-config")
    mkdirSync(process.env.OPENCODE_CONFIG_DIR, { recursive: true })
  })

  afterEach(() => {
    if (originalConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = originalConfigDir
    rmSync(tempRoot, { recursive: true, force: true })
  })

  describe("resolveProfileName", () => {
    it("accepts the three built-in profile names", () => {
      expect(resolveProfileName("copilot")).toBe("copilot")
      expect(resolveProfileName("codeplan")).toBe("codeplan")
      expect(resolveProfileName("hybrid")).toBe("hybrid")
    })

    it("rejects unsupported profile names", () => {
      expect(() => resolveProfileName("unknown")).toThrow('Unknown profile "unknown"')
    })
  })

  describe("resolveBaseOmoConfigPath", () => {
    it("prefers project .jsonc over user config", () => {
      const projectDir = join(tempRoot, "project")
      mkdirSync(join(projectDir, ".opencode"), { recursive: true })
      const projectConfig = join(projectDir, ".opencode", "oh-my-opencode.jsonc")
      const userConfig = join(process.env.OPENCODE_CONFIG_DIR!, "oh-my-opencode.jsonc")
      writeFileSync(projectConfig, "{}\n", "utf-8")
      writeFileSync(userConfig, "{}\n", "utf-8")

      expect(resolveBaseOmoConfigPath(projectDir)).toBe(projectConfig)
    })

    it("falls back to user config when project config does not exist", () => {
      const projectDir = join(tempRoot, "project")
      mkdirSync(projectDir, { recursive: true })
      const userConfig = join(process.env.OPENCODE_CONFIG_DIR!, "oh-my-opencode.jsonc")
      writeFileSync(userConfig, "{}\n", "utf-8")

      expect(resolveBaseOmoConfigPath(projectDir)).toBe(userConfig)
    })
  })

  describe("mergeProfileConfig", () => {
    it("deep merges agents/categories and unions disabled arrays", () => {
      const merged = mergeProfileConfig(
        {
          agents: {
            sisyphus: { model: "github-copilot/gpt-5.4", variant: "high" },
          },
          categories: {
            quick: { model: "github-copilot/gemini-3-flash-preview" },
          },
          disabled_hooks: ["alpha"],
          disabled_agents: ["oracle"],
          default_run_agent: "sisyphus",
        },
        {
          agents: {
            sisyphus: { fallback_models: ["zai-coding-plan/glm-5"] },
          },
          categories: {
            quick: { variant: "medium" },
          },
          disabled_hooks: ["beta", "alpha"],
          disabled_agents: ["atlas"],
          default_run_agent: "hephaestus",
        },
      )

      expect(merged).toEqual({
        agents: {
          sisyphus: {
            model: "github-copilot/gpt-5.4",
            variant: "high",
            fallback_models: ["zai-coding-plan/glm-5"],
          },
        },
        categories: {
          quick: {
            model: "github-copilot/gemini-3-flash-preview",
            variant: "medium",
          },
        },
        disabled_hooks: ["alpha", "beta"],
        disabled_agents: ["oracle", "atlas"],
        default_run_agent: "hephaestus",
      })
    })
  })

  describe("getBuiltInProfilePath", () => {
    it("resolves bundled profile files from repo root", () => {
      const profilePath = getBuiltInProfilePath("copilot")
      expect(profilePath.endsWith("profiles/copilot.oh-my-opencode.jsonc")).toBe(true)
    })

    it("loads all built-in profile files as valid config objects", () => {
      expect(loadBuiltInProfile("copilot")).toBeTruthy()
      expect(loadBuiltInProfile("codeplan")).toBeTruthy()
      expect(loadBuiltInProfile("hybrid")).toBeTruthy()
    })
  })

  describe("createTempProfileConfigDir", () => {
    it("writes a merged temporary config directory with oh-my-opencode.json", () => {
      const projectDir = join(tempRoot, "project")
      mkdirSync(projectDir, { recursive: true })

      const configDir = createTempProfileConfigDir(
        { agents: { sisyphus: { model: "github-copilot/gpt-5.4" } } },
        projectDir,
      )

      const omoConfigPath = join(configDir, "oh-my-opencode.json")
      expect(existsSync(omoConfigPath)).toBe(true)

      const saved = JSON.parse(readFileSync(omoConfigPath, "utf-8")) as Record<string, unknown>
      expect(saved.agents).toBeDefined()
    })
  })

  describe("buildProfileRunEnv", () => {
    it("points child process to the temporary config dir while preserving existing env", () => {
      const env = buildProfileRunEnv({ FOO: "bar" }, "/tmp/omo-profile-config")

      expect(env.FOO).toBe("bar")
      expect(env.OPENCODE_CONFIG_DIR).toBe("/tmp/omo-profile-config")
    })
  })
})
