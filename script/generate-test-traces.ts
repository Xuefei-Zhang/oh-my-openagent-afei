#!/usr/bin/env bun

import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"

const CI_ISOLATED_TARGETS = [
  "src/plugin-handlers",
  "src/hooks/atlas",
  "src/hooks/compaction-context-injector",
  "src/features/tmux-subagent",
  "src/cli/doctor/formatter.test.ts",
  "src/cli/doctor/format-default.test.ts",
  "src/tools/call-omo-agent/sync-executor.test.ts",
  "src/tools/call-omo-agent/session-creator.test.ts",
  "src/tools/session-manager",
  "src/features/opencode-skill-loader/loader.test.ts",
  "src/hooks/anthropic-context-window-limit-recovery/recovery-hook.test.ts",
  "src/hooks/anthropic-context-window-limit-recovery/executor.test.ts",
] as const

export type ParsedJUnitTestCase = {
  className: string
  name: string
  status: "passed" | "failed"
  durationMs: number
  failureMessage?: string
  failureText?: string
}

export type ExecutionPlan = {
  isolatedRuns: Array<{
    kind: "isolated-directory" | "isolated-file"
    target: string
    matchedFiles: string[]
  }>
  standardFiles: string[]
}

export function expandExecutionPlanFiles(input: {
  executionPlan: ExecutionPlan
}): string[] {
  return [
    ...input.executionPlan.isolatedRuns.flatMap((run) => run.matchedFiles),
    ...input.executionPlan.standardFiles,
  ]
}

export function buildExecutionPlan(input: {
  repoRoot: string
  testFiles: string[]
}): ExecutionPlan {
  const relativeFiles = input.testFiles
    .map((testFile) => relative(input.repoRoot, testFile).replace(/\\/g, "/"))
    .sort()

  const isolatedRuns = CI_ISOLATED_TARGETS.reduce<ExecutionPlan["isolatedRuns"]>((runs, target) => {
    const matchedFiles = relativeFiles.filter((testFile) =>
      target.endsWith(".test.ts") ? testFile === target : testFile.startsWith(`${target}/`),
    )

    if (matchedFiles.length === 0) {
      return runs
    }

    runs.push({
      kind: target.endsWith(".test.ts") ? "isolated-file" as const : "isolated-directory" as const,
      target,
      matchedFiles,
    })

    return runs
  }, [])

  const isolatedFileSet = new Set(isolatedRuns.flatMap((run) => run.matchedFiles))
  const standardFiles = relativeFiles.filter((testFile) => !isolatedFileSet.has(testFile))

  return {
    isolatedRuns,
    standardFiles,
  }
}

export function parseJUnitTestCases(xml: string): ParsedJUnitTestCase[] {
  const testCases: ParsedJUnitTestCase[] = []
  const testCasePattern = /<testcase\b[\s\S]*?(?:\/\>|<\/testcase>)/g

  for (const match of xml.matchAll(testCasePattern)) {
    const element = match[0]
    const selfClosingMatch = element.match(/^<testcase\b([^>]*)\/>$/)
    const blockMatch = element.match(/^<testcase\b([^>]*)>([\s\S]*?)<\/testcase>$/)

    const attributes = selfClosingMatch?.[1] ?? blockMatch?.[1] ?? ""
    const body = blockMatch?.[2] ?? ""
    const className = readXmlAttribute(attributes, "classname") ?? ""
    const name = readXmlAttribute(attributes, "name") ?? ""
    const timeSeconds = Number(readXmlAttribute(attributes, "time") ?? "0")
    const failureMatch = body.match(/<failure\b([^>]*)>([\s\S]*?)<\/failure>/)

    testCases.push({
      className,
      name,
      status: failureMatch ? "failed" : "passed",
      durationMs: Math.round(timeSeconds * 1000),
      failureMessage: failureMatch ? readXmlAttribute(failureMatch[1] ?? "", "message") : undefined,
      failureText: failureMatch ? decodeXmlEntities((failureMatch[2] ?? "").trim()) : undefined,
    })
  }

  return testCases
}

export function normalizeTestCasesForArtifacts(testCases: ParsedJUnitTestCase[]): ParsedJUnitTestCase[] {
  let unnamedCount = 0

  return testCases.map((testCase) => {
    if (testCase.name.trim().length > 0) {
      return testCase
    }

    unnamedCount += 1
    return {
      ...testCase,
      name: `unnamed-testcase-${unnamedCount}`,
    }
  })
}

export function ensureTraceableTestCases(input: {
  exitCode: number
  parsedTestCases: ParsedJUnitTestCase[]
  stderr: string
}): ParsedJUnitTestCase[] {
  const normalized = normalizeTestCasesForArtifacts(input.parsedTestCases)
  if (normalized.length > 0 || input.exitCode === 0) {
    return normalized
  }

  return [
    {
      className: "unreported",
      name: "process-level-failure",
      status: "failed",
      durationMs: 0,
      failureMessage: "Process exited before Bun reported testcase details",
      failureText: input.stderr.trim() || "No stderr captured",
    },
  ]
}

export function extractLocalModuleReferences(content: string): string[] {
  const matches = new Set<string>()
  const importPattern = /from\s+["'](\.{1,2}\/[^"']+)["']/g
  const requirePattern = /require\(["'](\.{1,2}\/[^"']+)["']\)/g

  for (const match of content.matchAll(importPattern)) {
    matches.add(match[1])
  }

  for (const match of content.matchAll(requirePattern)) {
    matches.add(match[1])
  }

  return Array.from(matches)
}

export function buildArtifactPaths(input: {
  runRoot: string
  repoRoot: string
  testFile: string
  testCaseName: string
}): {
  fileStem: string
  fileDir: string
  junitPath: string
  stdoutPath: string
  stderrPath: string
  fileMarkdownPath: string
  testCaseMarkdownPath: string
} {
  const relativePath = relative(input.repoRoot, input.testFile)
  const normalizedRelativePath = relativePath.replace(/\\/g, "/")
  const withoutExtension = normalizedRelativePath.replace(/\.[^.]+$/, "")
  const fileStem = withoutExtension.replace(/\//g, "__")
  const fileDir = `${input.runRoot}/files/${fileStem}`
  const testCaseSlug = slugify(input.testCaseName)

  return {
    fileStem,
    fileDir,
    junitPath: `${fileDir}/junit.xml`,
    stdoutPath: `${fileDir}/stdout.log`,
    stderrPath: `${fileDir}/stderr.log`,
    fileMarkdownPath: `${fileDir}/trace.md`,
    testCaseMarkdownPath: `${fileDir}/cases/${testCaseSlug || "unnamed-testcase"}.md`,
  }
}

export function buildTestCaseMarkdown(input: {
  title: string
  testFile: string
  status: "passed" | "failed"
  durationMs: number
  rawLogPath: string
  junitPath: string
  codePaths: string[]
  architectureMermaid: string
  sequenceMermaid: string
  failureMessage?: string
  failureText?: string
}): string {
  const codePathLines = input.codePaths.map((codePath) => `- \`${codePath}\``).join("\n")
  const failureSection = input.failureMessage || input.failureText
    ? [
        "",
        "## Failure Details",
        ...(input.failureMessage ? [`- Message: ${input.failureMessage}`] : []),
        ...(input.failureText ? ["", "```text", input.failureText, "```"] : []),
      ].join("\n")
    : ""

  return [
    `# ${input.title}`,
    "",
    "## Execution Trace",
    `- Test file: \`${input.testFile}\``,
    `- Status: **${input.status}**`,
    `- Duration: ${input.durationMs}ms`,
    `- Raw log: \`${input.rawLogPath}\``,
    `- JUnit: \`${input.junitPath}\``,
    "",
    "## Code Paths",
    codePathLines,
    "",
    "## Architecture",
    "```mermaid",
    input.architectureMermaid,
    "```",
    "",
    "## Call Sequence",
    "```mermaid",
    input.sequenceMermaid,
    "```",
    failureSection,
    "",
  ].join("\n")
}

export function buildFileMarkdown(input: {
  testFile: string
  stdoutPath: string
  stderrPath: string
  junitPath: string
  exitCode: number
  testCases: Array<{
    name: string
    status: "passed" | "failed"
    durationMs: number
    caseMarkdownPath: string
  }>
  architectureMermaid: string
}): string {
  const testCaseLines = input.testCases
    .map((testCase) =>
      `- **${testCase.status}** \`${testCase.name}\` (${testCase.durationMs}ms) -> \`${testCase.caseMarkdownPath}\``,
    )
    .join("\n")

  return [
    `# ${input.testFile}`,
    "",
    "## Execution Artifacts",
    `- Exit code: ${input.exitCode}`,
    `- Stdout: \`${input.stdoutPath}\``,
    `- Stderr: \`${input.stderrPath}\``,
    `- JUnit: \`${input.junitPath}\``,
    "",
    "## Test Cases",
    testCaseLines,
    "",
    "## File Architecture",
    "```mermaid",
    input.architectureMermaid,
    "```",
    "",
  ].join("\n")
}

export function resolveLocalModulePaths(input: {
  repoRoot: string
  testFile: string
  references: string[]
  existingFiles: Set<string>
}): string[] {
  const resolved = new Set<string>()
  const testDir = dirname(input.testFile)

  for (const reference of input.references) {
    const basePath = join(testDir, reference)
    const candidates = [
      `${basePath}.ts`,
      `${basePath}.tsx`,
      join(basePath, "index.ts"),
      join(basePath, "index.tsx"),
    ]

    for (const candidate of candidates) {
      if (!input.existingFiles.has(candidate)) {
        continue
      }

      resolved.add(relative(input.repoRoot, candidate).replace(/\\/g, "/"))
      break
    }
  }

  return Array.from(resolved).sort()
}

export function buildMermaidDiagrams(input: {
  testFile: string
  codePaths: string[]
}): {
  architecture: string
  sequence: string
} {
  const orderedPaths = [input.testFile, ...input.codePaths.filter((codePath) => codePath !== input.testFile)]
  const nodeIds = orderedPaths.map((filePath) => toMermaidNodeId(filePath))

  const architectureLines = ["flowchart TD"]
  for (let index = 0; index < orderedPaths.length; index += 1) {
    architectureLines.push(`  ${nodeIds[index]}[\"${orderedPaths[index]}\"]`)
    if (index > 0) {
      architectureLines.push(`  ${nodeIds[index - 1]} --> ${nodeIds[index]}`)
    }
  }

  const sequenceLines = ["sequenceDiagram"]
  for (let index = 0; index < orderedPaths.length; index += 1) {
    sequenceLines.push(`  participant ${nodeIds[index]} as ${orderedPaths[index]}`)
  }
  for (let index = 1; index < orderedPaths.length; index += 1) {
    sequenceLines.push(`  ${nodeIds[index - 1]}->>${nodeIds[index]}: invoke`)
  }

  return {
    architecture: architectureLines.join("\n"),
    sequence: sequenceLines.join("\n"),
  }
}

export function inferCodePathsForTest(input: {
  repoRoot: string
  testFile: string
  testContent: string
  existingFiles: Set<string>
}): string[] {
  const references = extractLocalModuleReferences(input.testContent)
  const resolvedFromImports = resolveLocalModulePaths({
    repoRoot: input.repoRoot,
    testFile: input.testFile,
    references,
    existingFiles: input.existingFiles,
  })

  if (resolvedFromImports.length > 0) {
    return resolvedFromImports
  }

  const siblingCandidates = buildSiblingSourceCandidates(input.testFile)
    .filter((candidate) => input.existingFiles.has(candidate))
    .map((candidate) => relative(input.repoRoot, candidate).replace(/\\/g, "/"))

  return Array.from(new Set(siblingCandidates)).sort()
}

export function buildRunSummaryMarkdown(input: {
  runId: string
  totalFiles: number
  passedFiles: number
  failedFiles: number
  isolatedRuns: Array<{ target: string; matchedFiles: string[] }>
  standardFiles: string[]
  fileReports: Array<{ testFile: string; status: "passed" | "failed"; markdownPath: string }>
}): string {
  const isolatedLines = input.isolatedRuns
    .map((run) => `- \`${run.target}\` (${run.matchedFiles.length} files)`)
    .join("\n") || "- None"

  const standardLines = input.standardFiles
    .map((testFile) => `- \`${testFile}\``)
    .join("\n") || "- None"

  const reportLines = input.fileReports
    .map((report) => `- **${report.status}** \`${report.testFile}\` -> \`${report.markdownPath}\``)
    .join("\n") || "- None"

  return [
    `# Test Trace Run ${input.runId}`,
    "",
    "## Totals",
    `- Total files: ${input.totalFiles}`,
    `- Passed files: ${input.passedFiles}`,
    `- Failed files: ${input.failedFiles}`,
    "",
    "## Isolated Runs",
    isolatedLines,
    "",
    "## Standard File Runs",
    standardLines,
    "",
    "## File Reports",
    reportLines,
    "",
  ].join("\n")
}

type FileTraceReport = {
  testFile: string
  status: "passed" | "failed"
  markdownPath: string
  stdoutPath: string
  stderrPath: string
  junitPath: string
  exitCode: number
  testCases: ParsedJUnitTestCase[]
  codePaths: string[]
}

async function main() {
  const repoRoot = process.cwd()
  const runId = createRunId(new Date())
  const outputRoot = process.argv[2] ?? join(repoRoot, "docs", "test-traces", runId)
  const runRoot = outputRoot.startsWith("/") ? outputRoot : join(repoRoot, outputRoot)

  mkdirSync(runRoot, { recursive: true })

  const testFiles = collectFiles(repoRoot, (filePath) => filePath.endsWith(".test.ts"), [
    "node_modules",
    "dist",
    ".git",
    "docs/test-traces",
  ])
  const sourceFiles = new Set(
    collectFiles(repoRoot, (filePath) => /\.(ts|tsx)$/.test(filePath), [
      "node_modules",
      "dist",
      ".git",
      "docs/test-traces",
    ]),
  )
  const executionPlan = buildExecutionPlan({ repoRoot, testFiles })
  const orderedTestFiles = expandExecutionPlanFiles({ executionPlan })
  const reports: FileTraceReport[] = []

  for (const relativeTestFile of orderedTestFiles) {
    const report = await runTraceForTestFile({
      repoRoot,
      runRoot,
      runId,
      testFile: join(repoRoot, relativeTestFile),
      existingFiles: sourceFiles,
    })
    reports.push(report)
    console.log(`[test-traces] ${report.status.toUpperCase()} ${report.testFile}`)
  }

  const summaryMarkdown = buildRunSummaryMarkdown({
    runId,
    totalFiles: reports.length,
    passedFiles: reports.filter((report) => report.status === "passed").length,
    failedFiles: reports.filter((report) => report.status === "failed").length,
    isolatedRuns: executionPlan.isolatedRuns,
    standardFiles: executionPlan.standardFiles,
    fileReports: reports.map((report) => ({
      testFile: report.testFile,
      status: report.status,
      markdownPath: relative(runRoot, report.markdownPath).replace(/\\/g, "/"),
    })),
  })

  const summaryPath = join(runRoot, "README.md")
  await Bun.write(summaryPath, summaryMarkdown)
  await Bun.write(
    join(runRoot, "summary.json"),
    JSON.stringify(
      {
        runId,
        totalFiles: reports.length,
        passedFiles: reports.filter((report) => report.status === "passed").length,
        failedFiles: reports.filter((report) => report.status === "failed").length,
        isolatedRuns: executionPlan.isolatedRuns,
        standardFiles: executionPlan.standardFiles,
        files: reports,
      },
      null,
      2,
    ),
  )

  console.log(`[test-traces] summary: ${summaryPath}`)

  if (reports.some((report) => report.status === "failed")) {
    process.exit(1)
  }
}

async function runTraceForTestFile(input: {
  repoRoot: string
  runRoot: string
  runId: string
  testFile: string
  existingFiles: Set<string>
}): Promise<FileTraceReport> {
  const relativeTestFile = relative(input.repoRoot, input.testFile).replace(/\\/g, "/")
  const artifactPaths = buildArtifactPaths({
    runRoot: input.runRoot,
    repoRoot: input.repoRoot,
    testFile: input.testFile,
    testCaseName: "overview",
  })

  mkdirSync(join(artifactPaths.fileDir, "cases"), { recursive: true })

  const proc = Bun.spawn(
    [
      "bun",
      "test",
      relativeTestFile,
      "--reporter=junit",
      `--reporter-outfile=${artifactPaths.junitPath}`,
    ],
    {
      cwd: input.repoRoot,
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    },
  )

  const stdout = await new Response(proc.stdout).text()
  const stderr = await new Response(proc.stderr).text()
  const exitCode = await proc.exited

  await Bun.write(artifactPaths.stdoutPath, stdout)
  await Bun.write(artifactPaths.stderrPath, stderr)

  const junitXml = existsSync(artifactPaths.junitPath)
    ? await Bun.file(artifactPaths.junitPath).text()
    : ""
  const parsedTestCases = ensureTraceableTestCases({
    exitCode,
    parsedTestCases: junitXml ? parseJUnitTestCases(junitXml) : [],
    stderr,
  })
  const testContent = readFileSync(input.testFile, "utf-8")
  const codePaths = inferCodePathsForTest({
    repoRoot: input.repoRoot,
    testFile: input.testFile,
    testContent,
    existingFiles: input.existingFiles,
  })
  const diagrams = buildMermaidDiagrams({
    testFile: relativeTestFile,
    codePaths,
  })

  const caseMarkdownPaths = parsedTestCases.map((testCase) => {
    const casePaths = buildArtifactPaths({
      runRoot: input.runRoot,
      repoRoot: input.repoRoot,
      testFile: input.testFile,
      testCaseName: testCase.name,
    })

    const caseMarkdown = buildTestCaseMarkdown({
      title: testCase.name,
      testFile: relativeTestFile,
      status: testCase.status,
      durationMs: testCase.durationMs,
      rawLogPath: relative(input.runRoot, artifactPaths.stdoutPath).replace(/\\/g, "/"),
      junitPath: relative(input.runRoot, artifactPaths.junitPath).replace(/\\/g, "/"),
      codePaths,
      architectureMermaid: diagrams.architecture,
      sequenceMermaid: diagrams.sequence,
      failureMessage: testCase.failureMessage,
      failureText: testCase.failureText,
    })

    return {
      ...testCase,
      caseMarkdownPath: casePaths.testCaseMarkdownPath,
      relativeCaseMarkdownPath: relative(input.runRoot, casePaths.testCaseMarkdownPath).replace(/\\/g, "/"),
      promise: Bun.write(casePaths.testCaseMarkdownPath, caseMarkdown),
    }
  })

  await Promise.all(caseMarkdownPaths.map((entry) => entry.promise))

  const fileMarkdown = buildFileMarkdown({
    testFile: relativeTestFile,
    exitCode,
    stdoutPath: relative(input.runRoot, artifactPaths.stdoutPath).replace(/\\/g, "/"),
    stderrPath: relative(input.runRoot, artifactPaths.stderrPath).replace(/\\/g, "/"),
    junitPath: relative(input.runRoot, artifactPaths.junitPath).replace(/\\/g, "/"),
    testCases: caseMarkdownPaths.map((entry) => ({
      name: entry.name,
      status: entry.status,
      durationMs: entry.durationMs,
      caseMarkdownPath: entry.relativeCaseMarkdownPath,
    })),
    architectureMermaid: diagrams.architecture,
  })

  await Bun.write(artifactPaths.fileMarkdownPath, fileMarkdown)
  await Bun.write(
    join(artifactPaths.fileDir, "manifest.json"),
    JSON.stringify(
      {
        runId: input.runId,
        testFile: relativeTestFile,
        exitCode,
        status: exitCode === 0 ? "passed" : "failed",
        stdoutPath: artifactPaths.stdoutPath,
        stderrPath: artifactPaths.stderrPath,
        junitPath: artifactPaths.junitPath,
        codePaths,
        testCases: caseMarkdownPaths.map((entry) => ({
          name: entry.name,
          status: entry.status,
          durationMs: entry.durationMs,
          failureMessage: entry.failureMessage,
          failureText: entry.failureText,
          markdownPath: entry.caseMarkdownPath,
        })),
      },
      null,
      2,
    ),
  )

  return {
    testFile: relativeTestFile,
    status: exitCode === 0 ? "passed" : "failed",
    markdownPath: artifactPaths.fileMarkdownPath,
    stdoutPath: artifactPaths.stdoutPath,
    stderrPath: artifactPaths.stderrPath,
    junitPath: artifactPaths.junitPath,
    exitCode,
    testCases: parsedTestCases,
    codePaths,
  }
}

function readXmlAttribute(attributes: string, name: string): string | undefined {
  const match = attributes.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))
  return match?.[1] ? decodeXmlEntities(match[1]) : undefined
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function toMermaidNodeId(filePath: string): string {
  return filePath
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
}

function buildSiblingSourceCandidates(testFile: string): string[] {
  const testDir = dirname(testFile)
  const testBaseName = testFile.replace(/\.test\.[^.]+$/, "")
  const baseName = testBaseName.endsWith("/index") ? testBaseName.slice(0, -"/index".length) : testBaseName

  return [
    `${testBaseName}.ts`,
    `${testBaseName}.tsx`,
    `${baseName}.ts`,
    `${baseName}.tsx`,
    join(baseName, "index.ts"),
    join(baseName, "index.tsx"),
    join(testDir, "index.ts"),
  ]
}

function collectFiles(
  rootDir: string,
  predicate: (filePath: string) => boolean,
  excludedFragments: string[],
): string[] {
  const collected: string[] = []
  const visit = (currentDir: string) => {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = join(currentDir, entry.name)
      const normalized = fullPath.replace(/\\/g, "/")
      if (excludedFragments.some((fragment) => normalized.includes(fragment))) {
        continue
      }

      if (entry.isDirectory()) {
        visit(fullPath)
        continue
      }

      if (predicate(fullPath)) {
        collected.push(fullPath)
      }
    }
  }

  visit(rootDir)
  return collected.sort()
}

function createRunId(date: Date): string {
  return date.toISOString().replace(/[:]/g, "-").replace(/\..+$/, "")
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
