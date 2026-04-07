import { describe, expect, test } from "bun:test"

describe("generate-test-traces helpers", () => {
  test("classifies CI isolated test targets before standard file runs", async () => {
    //#given
    const { buildExecutionPlan } = await import("./generate-test-traces")

    //#when
    const result = buildExecutionPlan({
      repoRoot: "/repo",
      testFiles: [
        "/repo/src/plugin-handlers/provider-config-handler.test.ts",
        "/repo/src/tools/delegate-task/background-task.test.ts",
        "/repo/src/hooks/atlas/prompt-length.test.ts",
        "/repo/src/features/tmux-subagent/manager.test.ts",
      ],
    })

    //#then
    expect(result.isolatedRuns).toEqual([
      {
        kind: "isolated-directory",
        target: "src/plugin-handlers",
        matchedFiles: ["src/plugin-handlers/provider-config-handler.test.ts"],
      },
      {
        kind: "isolated-directory",
        target: "src/hooks/atlas",
        matchedFiles: ["src/hooks/atlas/prompt-length.test.ts"],
      },
      {
        kind: "isolated-directory",
        target: "src/features/tmux-subagent",
        matchedFiles: ["src/features/tmux-subagent/manager.test.ts"],
      },
    ])
    expect(result.standardFiles).toEqual([
      "src/tools/delegate-task/background-task.test.ts",
    ])
  })

  test("parses junit testcase results with failure details", async () => {
    //#given
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="sample" tests="2" failures="1" time="0.030">
    <testcase classname="src/example.test.ts" name="passes" time="0.010" />
    <testcase classname="src/example.test.ts" name="fails" time="0.020">
      <failure message="expected true to be false">AssertionError: boom</failure>
    </testcase>
  </testsuite>
</testsuites>`
    const { parseJUnitTestCases } = await import("./generate-test-traces")

    //#when
    const result = parseJUnitTestCases(xml)

    //#then
    expect(result).toEqual([
      {
        className: "src/example.test.ts",
        name: "passes",
        status: "passed",
        durationMs: 10,
      },
      {
        className: "src/example.test.ts",
        name: "fails",
        status: "failed",
        durationMs: 20,
        failureMessage: "expected true to be false",
        failureText: "AssertionError: boom",
      },
    ])
  })

  test("extracts local imports from import and require statements", async () => {
    //#given
    const content = `
      import { createChatMessageHandler } from "./chat-message"
      import * as logger from "../shared/logger"
      const { executeBackgroundTask } = require("./background-task")
      const bunTest = require("bun:test")
    `
    const { extractLocalModuleReferences } = await import("./generate-test-traces")

    //#when
    const result = extractLocalModuleReferences(content)

    //#then
    expect(result).toEqual([
      "./chat-message",
      "../shared/logger",
      "./background-task",
    ])
  })

  test("builds stable artifact paths for a test file", async () => {
    //#given
    const { buildArtifactPaths } = await import("./generate-test-traces")

    //#when
    const result = buildArtifactPaths({
      runRoot: "/tmp/test-traces/run-001",
      repoRoot: "/repo",
      testFile: "/repo/src/tools/delegate-task/background-task.test.ts",
      testCaseName: "stores resolved background session model as a reusable session preference",
    })

    //#then
    expect(result.fileStem).toBe("src__tools__delegate-task__background-task.test")
    expect(result.fileDir).toBe("/tmp/test-traces/run-001/files/src__tools__delegate-task__background-task.test")
    expect(result.testCaseMarkdownPath).toContain("stores-resolved-background-session-model")
    expect(result.junitPath).toBe("/tmp/test-traces/run-001/files/src__tools__delegate-task__background-task.test/junit.xml")
  })

  test("falls back to a stable testcase slug when the name slugifies to empty", async () => {
    //#given
    const { buildArtifactPaths } = await import("./generate-test-traces")

    //#when
    const result = buildArtifactPaths({
      runRoot: "/tmp/test-traces/run-001",
      repoRoot: "/repo",
      testFile: "/repo/src/example.test.ts",
      testCaseName: "中文 ✅",
    })

    //#then
    expect(result.testCaseMarkdownPath).toBe(
      "/tmp/test-traces/run-001/files/src__example.test/cases/unnamed-testcase.md",
    )
  })

  test("renders markdown with testcase, code paths, and mermaid sections", async () => {
    //#given
    const { buildTestCaseMarkdown } = await import("./generate-test-traces")

    //#when
    const result = buildTestCaseMarkdown({
      title: "stores resolved background session model as a reusable session preference",
      testFile: "src/tools/delegate-task/background-task.test.ts",
      status: "passed",
      durationMs: 12,
      rawLogPath: "files/example/stdout.log",
      junitPath: "files/example/junit.xml",
      codePaths: [
        "src/tools/delegate-task/background-task.ts",
        "src/shared/session-model-state.ts",
      ],
      architectureMermaid: "flowchart TD\nA[Test] --> B[Implementation]",
      sequenceMermaid: "sequenceDiagram\nparticipant T as Test\nT->>I: execute",
    })

    //#then
    expect(result).toContain("# stores resolved background session model as a reusable session preference")
    expect(result).toContain("## Execution Trace")
    expect(result).toContain("files/example/stdout.log")
    expect(result).toContain("src/tools/delegate-task/background-task.ts")
    expect(result).toContain("```mermaid\nflowchart TD")
    expect(result).toContain("```mermaid\nsequenceDiagram")
  })

  test("renders file-level markdown with testcase inventory and execution artifacts", async () => {
    //#given
    const { buildFileMarkdown } = await import("./generate-test-traces")

    //#when
    const result = buildFileMarkdown({
      testFile: "src/tools/delegate-task/background-task.test.ts",
      exitCode: 0,
      stdoutPath: "files/example/stdout.log",
      stderrPath: "files/example/stderr.log",
      junitPath: "files/example/junit.xml",
      testCases: [
        {
          name: "passes",
          status: "passed",
          durationMs: 10,
          caseMarkdownPath: "files/example/cases/passes.md",
        },
        {
          name: "fails",
          status: "failed",
          durationMs: 20,
          caseMarkdownPath: "files/example/cases/fails.md",
        },
      ],
      architectureMermaid: "flowchart TD\nA[TestFile] --> B[Source]",
    })

    //#then
    expect(result).toContain("# src/tools/delegate-task/background-task.test.ts")
    expect(result).toContain("files/example/stdout.log")
    expect(result).toContain("- **passed** `passes` (10ms)")
    expect(result).toContain("files/example/cases/fails.md")
    expect(result).toContain("```mermaid\nflowchart TD")
  })

  test("resolves relative module references to concrete source files", async () => {
    //#given
    const { resolveLocalModulePaths } = await import("./generate-test-traces")

    //#when
    const result = resolveLocalModulePaths({
      repoRoot: "/repo",
      testFile: "/repo/src/hooks/write-existing-file-guard/index.test.ts",
      references: ["./index", "./hook", "../shared/logger", "./missing"],
      existingFiles: new Set([
        "/repo/src/hooks/write-existing-file-guard/index.ts",
        "/repo/src/hooks/write-existing-file-guard/hook.ts",
        "/repo/src/hooks/shared/logger.ts",
      ]),
    })

    //#then
    expect(result).toEqual([
      "src/hooks/shared/logger.ts",
      "src/hooks/write-existing-file-guard/hook.ts",
      "src/hooks/write-existing-file-guard/index.ts",
    ])
  })

  test("builds deterministic mermaid diagrams from code paths", async () => {
    //#given
    const { buildMermaidDiagrams } = await import("./generate-test-traces")

    //#when
    const result = buildMermaidDiagrams({
      testFile: "src/hooks/write-existing-file-guard/index.test.ts",
      codePaths: [
        "src/hooks/write-existing-file-guard/index.ts",
        "src/hooks/write-existing-file-guard/hook.ts",
        "src/plugin/hooks/create-tool-guard-hooks.ts",
        "src/plugin/tool-execute-before.ts",
        "src/plugin-interface.ts",
      ],
    })

    //#then
    expect(result.architecture).toContain("flowchart TD")
    expect(result.architecture).toContain("src_hooks_write_existing_file_guard_index_test_ts")
    expect(result.sequence).toContain("sequenceDiagram")
    expect(result.sequence).toContain("src_hooks_write_existing_file_guard_index_test_ts->>src_hooks_write_existing_file_guard_index_ts")
    expect(result.sequence).toContain("src_plugin_tool_execute_before_ts")
  })

  test("infers sibling source file when test has no local imports", async () => {
    //#given
    const { inferCodePathsForTest } = await import("./generate-test-traces")

    //#when
    const result = inferCodePathsForTest({
      repoRoot: "/repo",
      testFile: "/repo/src/shared/jsonc-parser.test.ts",
      testContent: "import { test } from \"bun:test\"",
      existingFiles: new Set([
        "/repo/src/shared/jsonc-parser.ts",
        "/repo/src/plugin-interface.ts",
      ]),
    })

    //#then
    expect(result).toEqual(["src/shared/jsonc-parser.ts"])
  })

  test("renders run summary markdown with isolated and standard execution counts", async () => {
    //#given
    const { buildRunSummaryMarkdown } = await import("./generate-test-traces")

    //#when
    const result = buildRunSummaryMarkdown({
      runId: "2026-04-02T10-55-00",
      totalFiles: 3,
      passedFiles: 2,
      failedFiles: 1,
      isolatedRuns: [
        { target: "src/plugin-handlers", matchedFiles: ["src/plugin-handlers/provider-config-handler.test.ts"] },
      ],
      standardFiles: [
        "src/tools/delegate-task/background-task.test.ts",
        "src/shared/jsonc-parser.test.ts",
      ],
      fileReports: [
        {
          testFile: "src/plugin-handlers/provider-config-handler.test.ts",
          status: "passed",
          markdownPath: "files/plugin-handlers/trace.md",
        },
        {
          testFile: "src/tools/delegate-task/background-task.test.ts",
          status: "failed",
          markdownPath: "files/background-task/trace.md",
        },
      ],
    })

    //#then
    expect(result).toContain("# Test Trace Run 2026-04-02T10-55-00")
    expect(result).toContain("- Total files: 3")
    expect(result).toContain("- Failed files: 1")
    expect(result).toContain("src/plugin-handlers")
    expect(result).toContain("src/tools/delegate-task/background-task.test.ts")
    expect(result).toContain("files/background-task/trace.md")
  })

  test("expands execution plan into isolated runs before standard files", async () => {
    //#given
    const { expandExecutionPlanFiles } = await import("./generate-test-traces")

    //#when
    const result = expandExecutionPlanFiles({
      executionPlan: {
        isolatedRuns: [
          {
            kind: "isolated-directory",
            target: "src/plugin-handlers",
            matchedFiles: [
              "src/plugin-handlers/provider-config-handler.test.ts",
              "src/plugin-handlers/tool-config-handler.test.ts",
            ],
          },
          {
            kind: "isolated-file",
            target: "src/cli/doctor/formatter.test.ts",
            matchedFiles: ["src/cli/doctor/formatter.test.ts"],
          },
        ],
        standardFiles: ["src/tools/delegate-task/background-task.test.ts"],
      },
    })

    //#then
    expect(result).toEqual([
      "src/plugin-handlers/provider-config-handler.test.ts",
      "src/plugin-handlers/tool-config-handler.test.ts",
      "src/cli/doctor/formatter.test.ts",
      "src/tools/delegate-task/background-task.test.ts",
    ])
  })

  test("normalizes empty testcase names into stable synthetic names", async () => {
    //#given
    const { normalizeTestCasesForArtifacts } = await import("./generate-test-traces")

    //#when
    const result = normalizeTestCasesForArtifacts([
      { className: "suite", name: "", status: "passed", durationMs: 0 },
      { className: "suite", name: "", status: "failed", durationMs: 1 },
    ])

    //#then
    expect(result.map((entry) => entry.name)).toEqual([
      "unnamed-testcase-1",
      "unnamed-testcase-2",
    ])
  })

  test("synthesizes a failure testcase when junit omits testcase entries", async () => {
    //#given
    const { ensureTraceableTestCases } = await import("./generate-test-traces")

    //#when
    const result = ensureTraceableTestCases({
      exitCode: 1,
      parsedTestCases: [],
      stderr: "Error: test process crashed",
    })

    //#then
    expect(result).toEqual([
      {
        className: "unreported",
        name: "process-level-failure",
        status: "failed",
        durationMs: 0,
        failureMessage: "Process exited before Bun reported testcase details",
        failureText: "Error: test process crashed",
      },
    ])
  })
})
