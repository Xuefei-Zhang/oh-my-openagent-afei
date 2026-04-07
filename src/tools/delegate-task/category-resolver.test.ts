declare const require: (name: string) => any
const { describe, test, expect, beforeEach, afterEach, spyOn, mock } = require("bun:test")
import { resolveCategoryExecution } from "./category-resolver"
import type { ExecutorContext } from "./executor-types"
import * as connectedProvidersCache from "../../shared/connected-providers-cache"

describe("resolveCategoryExecution", () => {
	let connectedProvidersSpy: ReturnType<typeof spyOn> | undefined
	let providerModelsSpy: ReturnType<typeof spyOn> | undefined

	beforeEach(() => {
		mock.restore()
		connectedProvidersSpy = spyOn(connectedProvidersCache, "readConnectedProvidersCache").mockReturnValue(null)
		providerModelsSpy = spyOn(connectedProvidersCache, "readProviderModelsCache").mockReturnValue(null)
	})

	afterEach(() => {
		connectedProvidersSpy?.mockRestore()
		providerModelsSpy?.mockRestore()
	})

	const createMockExecutorContext = (): ExecutorContext => ({
		client: {} as any,
		manager: {} as any,
		directory: "/tmp/test",
		userCategories: {},
		sisyphusJuniorModel: undefined,
	})

	test("uses session provider preference when category falls back without an explicit model", async () => {
		//#given
		const args = {
			category: "quick",
			prompt: "test prompt",
			description: "Test task",
			run_in_background: false,
			load_skills: [],
		}
		const executorCtx = createMockExecutorContext()
		executorCtx.userCategories = {
			quick: {
				fallback_models: ["zai-coding-plan/qwen-max"],
			},
		}
		providerModelsSpy?.mockReturnValue({
			models: {
				"github-copilot": ["gpt-5.4"],
				"zai-coding-plan": ["qwen-max"],
			},
			connected: ["github-copilot", "zai-coding-plan"],
			updatedAt: "2026-04-01T00:00:00.000Z",
		})

		//#when
		const result = await resolveCategoryExecution(
			args,
			executorCtx,
			undefined,
			"anthropic/claude-sonnet-4-6",
			{ providerID: "zai-coding-plan", modelID: "qwen-max" },
		)

		//#then
		expect(result.error).toBeUndefined()
		expect(result.categoryModel).toEqual({
			providerID: "zai-coding-plan",
			modelID: "qwen-max",
		})
		expect(result.fallbackChain).toEqual([
			{ providers: ["zai-coding-plan"], model: "qwen-max", variant: undefined },
		])
	})

	test("keeps explicit category model when it conflicts with session provider preference", async () => {
		//#given
		const args = {
			category: "quick",
			prompt: "test prompt",
			description: "Test task",
			run_in_background: false,
			load_skills: [],
		}
		const executorCtx = createMockExecutorContext()
		executorCtx.userCategories = {
			quick: {
				model: "github-copilot/gpt-5.4",
				fallback_models: ["zai-coding-plan/qwen-max"],
			},
		}
		providerModelsSpy?.mockReturnValue({
			models: {
				"github-copilot": ["gpt-5.4"],
				"zai-coding-plan": ["qwen-max"],
			},
			connected: ["github-copilot", "zai-coding-plan"],
			updatedAt: "2026-04-01T00:00:00.000Z",
		})

		//#when
		const result = await resolveCategoryExecution(
			args,
			executorCtx,
			undefined,
			"anthropic/claude-sonnet-4-6",
			{ providerID: "zai-coding-plan", modelID: "qwen-max" },
		)

		//#then
		expect(result.error).toBeUndefined()
		expect(result.categoryModel).toEqual({
			providerID: "github-copilot",
			modelID: "gpt-5.4",
		})
		expect(result.fallbackChain).toEqual([
			{ providers: ["zai-coding-plan"], model: "qwen-max", variant: undefined },
		])
	})

	test("returns clear error when category exists but required model is not available", async () => {
		//#given
		const args = {
			category: "deep",
			prompt: "test prompt",
			description: "Test task",
			run_in_background: false,
			load_skills: [],
			blockedBy: undefined,
			enableSkillTools: false,
		}
		const executorCtx = createMockExecutorContext()
		const inheritedModel = undefined
		const systemDefaultModel = "anthropic/claude-sonnet-4-6"

		//#when
		const result = await resolveCategoryExecution(args, executorCtx, inheritedModel, systemDefaultModel)

		//#then
		expect(result.error).toBeDefined()
		expect(result.error).toContain("deep")
		expect(result.error).toMatch(/model.*not.*available|requires.*model/i)
		expect(result.error).not.toContain("Unknown category")
	})

	test("returns 'unknown category' error for truly unknown categories", async () => {
		//#given
		const args = {
			category: "definitely-not-a-real-category-xyz123",
			prompt: "test prompt",
			description: "Test task",
			run_in_background: false,
			load_skills: [],
			blockedBy: undefined,
			enableSkillTools: false,
		}
		const executorCtx = createMockExecutorContext()
		const inheritedModel = undefined
		const systemDefaultModel = "anthropic/claude-sonnet-4-6"

		//#when
		const result = await resolveCategoryExecution(args, executorCtx, inheritedModel, systemDefaultModel)

		//#then
		expect(result.error).toBeDefined()
		expect(result.error).toContain("Unknown category")
		expect(result.error).toContain("definitely-not-a-real-category-xyz123")
	})

	test("uses category fallback_models for background/runtime fallback chain", async () => {
		//#given
		const args = {
			category: "deep",
			prompt: "test prompt",
			description: "Test task",
			run_in_background: false,
			load_skills: [],
			blockedBy: undefined,
			enableSkillTools: false,
		}
		const executorCtx = createMockExecutorContext()
		executorCtx.userCategories = {
			deep: {
				model: "quotio/claude-opus-4-6",
				fallback_models: ["quotio/kimi-k2.5", "openai/gpt-5.2(high)"],
			},
		}

		//#when
		const result = await resolveCategoryExecution(args, executorCtx, undefined, "anthropic/claude-sonnet-4-6")

		//#then
		expect(result.error).toBeUndefined()
		expect(result.fallbackChain).toEqual([
			{ providers: ["quotio"], model: "kimi-k2.5", variant: undefined },
			{ providers: ["openai"], model: "gpt-5.2", variant: "high" },
		])
	})
})
