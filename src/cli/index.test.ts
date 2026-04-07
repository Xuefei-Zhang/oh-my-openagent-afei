import { describe, it, expect } from "bun:test"
import packageJson from "../../package.json" with { type: "json" }
import { resolveProfileName } from "./profile-runner"

describe("CLI version", () => {
  it("reads version from package.json as valid semver", () => {
    // given
    const semverRegex = /^\d+\.\d+\.\d+(-[\w.]+)?$/

    // when
    const version = packageJson.version

    // then
    expect(version).toMatch(semverRegex)
    expect(typeof version).toBe("string")
    expect(version.length).toBeGreaterThan(0)
  })
})

describe("profile-run CLI helpers", () => {
  it("accepts built-in profile names used by the CLI", () => {
    expect(resolveProfileName("copilot")).toBe("copilot")
    expect(resolveProfileName("codeplan")).toBe("codeplan")
    expect(resolveProfileName("hybrid")).toBe("hybrid")
  })

  it("rejects invalid profile names with actionable error", () => {
    expect(() => resolveProfileName("bad-profile")).toThrow('Unknown profile "bad-profile"')
  })
})
