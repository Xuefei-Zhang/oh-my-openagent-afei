import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { detectConfigFile, getOpenCodeConfigDir, parseJsonc, deepMerge } from "../shared"
import { spawnWithWindowsHide } from "../shared/spawn-with-windows-hide"
import { findWorkingOpencodeBinary } from "./run/opencode-binary-resolver"

const BUILT_IN_PROFILES = ["copilot", "codeplan", "hybrid"] as const
const DISABLED_ARRAY_KEYS = [
  "disabled_agents",
  "disabled_mcps",
  "disabled_hooks",
  "disabled_commands",
  "disabled_skills",
  "disabled_tools",
] as const

export type BuiltInProfileName = (typeof BUILT_IN_PROFILES)[number]
export type ProfileRunOptions = {
  profile: BuiltInProfileName
  directory?: string
  message?: string
  extraArgs?: string[]
}

type OmoConfigRecord = Record<string, unknown>

export function resolveProfileName(input: string): BuiltInProfileName {
  if ((BUILT_IN_PROFILES as readonly string[]).includes(input)) {
    return input as BuiltInProfileName
  }

  throw new Error(`Unknown profile "${input}". Expected one of: ${BUILT_IN_PROFILES.join(", ")}.`)
}

export function getBuiltInProfilePath(profile: BuiltInProfileName): string {
  return resolve(process.cwd(), "profiles", `${profile}.oh-my-opencode.jsonc`)
}

export function loadBuiltInProfile(profile: BuiltInProfileName): OmoConfigRecord {
  const profilePath = getBuiltInProfilePath(profile)
  if (!existsSync(profilePath)) {
    throw new Error(`Profile overlay not found: ${profilePath}`)
  }

  return readOmoConfig(profilePath)
}

export function resolveBaseOmoConfigPath(directory: string): string {
  const projectBasePath = join(directory, ".opencode", "oh-my-opencode")
  const projectDetected = detectConfigFile(projectBasePath)
  if (projectDetected.format !== "none") {
    return projectDetected.path
  }

  const configDir = getOpenCodeConfigDir({ binary: "opencode" })
  const userBasePath = join(configDir, "oh-my-opencode")
  const userDetected = detectConfigFile(userBasePath)
  if (userDetected.format !== "none") {
    return userDetected.path
  }

  throw new Error(`No oh-my-opencode config found for directory: ${directory}`)
}

export function mergeProfileConfig(base: OmoConfigRecord, overlay: OmoConfigRecord): OmoConfigRecord {
  const merged: OmoConfigRecord = {
    ...base,
    ...overlay,
  }

  const agents = deepMerge(getOptionalRecord(base.agents), getOptionalRecord(overlay.agents))
  if (agents) merged.agents = agents

  const categories = deepMerge(getOptionalRecord(base.categories), getOptionalRecord(overlay.categories))
  if (categories) merged.categories = categories

  const claudeCode = deepMerge(getOptionalRecord(base.claude_code), getOptionalRecord(overlay.claude_code))
  if (claudeCode) merged.claude_code = claudeCode

  for (const key of DISABLED_ARRAY_KEYS) {
    const combined = [
      ...new Set([...(getStringArray(base[key]) ?? []), ...(getStringArray(overlay[key]) ?? [])]),
    ]
    if (combined.length > 0) {
      merged[key] = combined
    }
  }

  return merged
}

export function createTempProfileConfigDir(config: OmoConfigRecord, directory: string): string {
  const tempDir = mkdtempSync(join(tmpdir(), "omo-profile-config-"))
  writeFileSync(join(tempDir, "oh-my-opencode.json"), JSON.stringify(config, null, 2) + "\n", "utf-8")
  writeFileSync(
    join(tempDir, "opencode.json"),
    JSON.stringify({ $schema: "./opencode.schema.json", plugin: ["oh-my-opencode"] }, null, 2) + "\n",
    "utf-8",
  )
  writeFileSync(join(tempDir, ".omo-profile-source"), `${directory}\n`, "utf-8")
  return tempDir
}

export function buildProfileRunEnv(
  baseEnv: NodeJS.ProcessEnv,
  tempConfigDir: string,
): NodeJS.ProcessEnv {
  return {
    ...baseEnv,
    OPENCODE_CONFIG_DIR: tempConfigDir,
  }
}

export function readOmoConfig(configPath: string): OmoConfigRecord {
  return parseJsonc<OmoConfigRecord>(readFileSync(configPath, "utf-8"))
}

export async function runWithProfile(options: ProfileRunOptions): Promise<number> {
  const directory = resolve(options.directory ?? process.cwd())
  const baseConfigPath = resolveBaseOmoConfigPath(directory)
  const baseConfig = readOmoConfig(baseConfigPath)
  const profileConfig = loadBuiltInProfile(options.profile)
  const mergedConfig = mergeProfileConfig(baseConfig, profileConfig)
  const tempConfigDir = createTempProfileConfigDir(mergedConfig, directory)
  const env = buildProfileRunEnv(process.env, tempConfigDir)

  const binaryPath = await findWorkingOpencodeBinary(process.env.PATH)
  if (!binaryPath) {
    throw new Error("OpenCode executable not found in PATH.")
  }

  const command = options.message
    ? [binaryPath, "run", ...(options.extraArgs ?? []), options.message]
    : [binaryPath, ...(options.extraArgs ?? [])]

  const proc = spawnWithWindowsHide(command, {
    cwd: directory,
    env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  })

  return await proc.exited
}

function getRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }

  return {}
}

function getOptionalRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }

  return undefined
}

function getStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  if (!value.every((item) => typeof item === "string")) return undefined
  return [...value]
}
