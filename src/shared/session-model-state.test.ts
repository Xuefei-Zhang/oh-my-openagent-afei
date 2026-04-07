import { beforeEach, describe, expect, test } from "bun:test"
import {
  clearSessionModel,
  getSessionModel,
  getSessionModelPreference,
  setSessionModel,
  setSessionModelPreference,
} from "./session-model-state"

describe("session-model-state", () => {
  beforeEach(() => {
    clearSessionModel("ses_test")
    clearSessionModel("ses_clear")
    clearSessionModel("ses_preference")
  })

  test("stores and retrieves a session model", () => {
    //#given
    const sessionID = "ses_test"

    //#when
    setSessionModel(sessionID, { providerID: "github-copilot", modelID: "gpt-4.1" })

    //#then
    expect(getSessionModel(sessionID)).toEqual({
      providerID: "github-copilot",
      modelID: "gpt-4.1",
    })
  })

  test("clears a session model", () => {
    //#given
    const sessionID = "ses_clear"
    setSessionModel(sessionID, { providerID: "anthropic", modelID: "gpt-5.3-codex" })

    //#when
    clearSessionModel(sessionID)

    //#then
    expect(getSessionModel(sessionID)).toBeUndefined()
  })

  test("stores and retrieves a preferred session model separately", () => {
    //#given
    const sessionID = "ses_preference"

    //#when
    setSessionModelPreference(sessionID, {
      providerID: "zai-coding-plan",
      modelID: "qwen-max",
    })

    //#then
    expect(getSessionModelPreference(sessionID)).toEqual({
      providerID: "zai-coding-plan",
      modelID: "qwen-max",
    })
  })

  test("clears preferred session model along with observed session model", () => {
    //#given
    const sessionID = "ses_preference"
    setSessionModel(sessionID, { providerID: "github-copilot", modelID: "gpt-5.4" })
    setSessionModelPreference(sessionID, {
      providerID: "zai-coding-plan",
      modelID: "qwen-max",
    })

    //#when
    clearSessionModel(sessionID)

    //#then
    expect(getSessionModel(sessionID)).toBeUndefined()
    expect(getSessionModelPreference(sessionID)).toBeUndefined()
  })
})
