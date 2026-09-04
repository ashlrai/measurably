import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(
  new URL("../../.github/workflows/production-release.yml", import.meta.url),
  "utf8",
);
const runbook = readFileSync(
  new URL("../../docs/production-release-runbook.md", import.meta.url),
  "utf8",
);
const releaseToolchain = JSON.parse(
  readFileSync(
    new URL("../../.github/release-toolchain/package-lock.json", import.meta.url),
    "utf8",
  ),
);

const stepBlocks = workflow
  .split(/(?=^      - name:)/mu)
  .filter((block) => block.startsWith("      - name:"));

function stepBlock(id) {
  const block = stepBlocks.find((candidate) =>
    candidate.includes(`\n        id: ${id}\n`),
  );
  expect(block, `missing workflow step id ${id}`).toBeDefined();
  return block;
}

function classifyAliases(
  mode,
  previous,
  staged,
  apex,
  www,
  projectAlias,
  requestType = "",
  requestStatus = "",
  requestTarget = "",
  requestFreshness = "",
  expectedRequestTarget = "",
) {
  return execFileSync(
    "bash",
    [
      new URL("../release/classify-release-aliases.sh", import.meta.url).pathname,
      mode,
      previous,
      staged,
      apex,
      www,
      projectAlias,
      requestType,
      requestStatus,
      requestTarget,
      requestFreshness,
      expectedRequestTarget,
    ],
    { encoding: "utf8" },
  ).trim();
}

describe("production release workflow", () => {
  it("gates automatic promotion on tested main and explicit release ownership", () => {
    expect(workflow).toContain("workflows: [CI]");
    expect(workflow).toContain("permissions:\n  actions: read\n  contents: read");
    expect(workflow).toContain("workflow_run.conclusion == 'success'");
    expect(workflow).toContain("workflow_run.event == 'push'");
    expect(workflow).toContain("workflow_run.head_branch == 'main'");
    expect(workflow).toContain(
      "workflow_run.head_repository.full_name == github.repository",
    );
    expect(workflow).toContain(
      "vars.PRODUCTION_RELEASE_OWNER == 'github-actions'",
    );
    expect(workflow).toContain(
      "vars.PRODUCTION_RELEASE_APPROVED_SHA == github.event.workflow_run.head_sha",
    );
    expect(workflow).toContain(
      "github.event.workflow_run.path == '.github/workflows/ci.yml'",
    );
    expect(workflow).toContain(
      "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'",
    );
    const validation = stepBlock("validate_sha");
    expect(validation).toContain("actions/runs/$WORKFLOW_RUN_ID");
    expect(validation).toContain(".github/workflows/ci.yml");
  });

  it("checks out and revalidates the exact tested SHA", () => {
    expect(workflow).toContain(
      "github.event.workflow_run.head_sha || inputs.expected_sha",
    );
    expect(workflow).toContain("ref: ${{ env.EXPECTED_SHA }}");
    expect(workflow).toContain('test "$(git rev-parse HEAD)" = "$EXPECTED_SHA"');
    expect(stepBlock("validate_sha")).toContain(
      'test "$current_main" = "$EXPECTED_SHA"',
    );
    expect(stepBlock("revalidate")).toContain(
      'test "$current_main" = "$EXPECTED_SHA"',
    );
    expect(stepBlock("reconcile")).toContain(
      'if [ "$current_main" != "$EXPECTED_SHA" ]',
    );
    expect(workflow.indexOf("Revalidate main immediately before promotion")).toBeLessThan(
      workflow.indexOf("Promote the verified artifact"),
    );
  });

  it("stages without a domain, verifies, and only then promotes", () => {
    const stage = workflow.indexOf("--skip-domain");
    const stagedVerification = workflow.indexOf(
      "Verify the staged artifact before promotion",
    );
    const promote = workflow.indexOf("Promote the verified artifact");

    expect(stage).toBeGreaterThan(-1);
    expect(stagedVerification).toBeGreaterThan(stage);
    expect(promote).toBeGreaterThan(stagedVerification);
    const stageBlock = stepBlock("stage");
    const promoteBlock = stepBlock("promote");
    expect(workflow).toContain("timeout-minutes: 360");
    expect(stageBlock).toContain('timeout 45m "$VERCEL_CLI" deploy');
    expect(stageBlock).toContain(
      'test "$(jq -r \'.target\' <<<"$inspection")" = "production"',
    );
    expect(stageBlock).toContain(".meta.githubCommitSha");
    expect(stageBlock).toContain(".meta.releaseOwner");
    expect(stageBlock).toContain(".projectId");
    expect(stageBlock).toContain(".ownerId");
    expect(workflow).not.toContain("--public");
    expect(workflow).not.toContain("--force");
    expect(promoteBlock).toContain(
      'timeout 11m "$VERCEL_CLI" promote "$STAGED_URL"',
    );
  });

  it("reserves time to reconcile and roll back after bounded staging", () => {
    const jobBudgetMinutes = 360;
    const maximumPrePromotionMinutes = 120;
    const boundedStageMinutes = 45;
    const promotionRequestMinutes = 10;
    const reconciliationMinutes = 60;
    const rollbackRequestMinutes = 10;
    const rollbackReconciliationMinutes = 10;
    const observerAndReceiptReserveMinutes = 20;

    expect(workflow).toContain("reconcile_deadline=$(( $(date +%s) + 3600 ))");
    expect(workflow).toContain("restore_deadline=$(( $(date +%s) + 600 ))");
    expect(workflow).not.toContain("promote status");
    expect(workflow.match(/--timeout=10m/gu)).toHaveLength(2);
    expect(stepBlock("release_clock")).toContain("date +%s");
    expect(stepBlock("revalidate")).toContain(
      'test "$elapsed_seconds" -le 7200',
    );

    expect(
      maximumPrePromotionMinutes +
        promotionRequestMinutes +
        reconciliationMinutes +
        rollbackRequestMinutes +
        rollbackReconciliationMinutes +
        observerAndReceiptReserveMinutes,
    ).toBeLessThan(jobBudgetMinutes);
    expect(boundedStageMinutes).toBeLessThan(maximumPrePromotionMinutes);
  });

  it("supports an exact-main manual dry run that cannot promote", () => {
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("expected_sha:");
    expect(stepBlock("promote")).toContain(
      "if: github.event_name == 'workflow_run'",
    );
    expect(stepBlock("rollback")).toContain(
      "github.event_name == 'workflow_run'",
    );
    expect(stepBlock("stage")).toContain("--skip-domain");
    expect(workflow).toContain(
      "Promotion: not attempted (manual validation is stage-only)",
    );
  });

  it("locks tooling, scopes secrets, and fails closed on release ownership", () => {
    expect(releaseToolchain.packages["node_modules/vercel"].version).toBe(
      "59.11.2",
    );
    expect(releaseToolchain.packages["node_modules/tar"].version).toBe("7.5.22");
    expect(workflow).toContain("VERCEL_TOKEN is not configured");
    expect(workflow).toContain("VERCEL_ORG_ID is not configured");
    expect(workflow).toContain("VERCEL_PROJECT_ID is not configured");
    expect(workflow.slice(0, workflow.indexOf("    steps:"))).not.toContain(
      "secrets.VERCEL_TOKEN",
    );
    expect(stepBlock("install_toolchain")).not.toContain("VERCEL_TOKEN");
    expect(stepBlock("install_toolchain")).toContain(
      "npm audit --prefix .github/release-toolchain --omit=dev --audit-level=high",
    );
    expect(workflow).not.toContain('--token "$VERCEL_TOKEN"');
    expect(stepBlock("release_owner")).toContain(
      ".autoAssignCustomDomains",
    );
    expect(stepBlock("release_owner")).toContain('echo "verified=true"');
    expect(stepBlock("release_owner")).toContain(".rollingRelease");
    expect(stepBlock("release_owner")).toContain(
      "/v9/projects/$VERCEL_PROJECT_ID/domains",
    );
  });

  it("requires final 200 responses, reconciles timeouts, and verifies rollback", () => {
    const stagedSmoke = stepBlock("smoke_staged");
    const reconcile = stepBlock("reconcile");
    const rollback = stepBlock("rollback");

    expect(stagedSmoke).toContain("--max-redirs 3");
    expect(stagedSmoke).toContain("--connect-timeout 10");
    expect(stagedSmoke).toContain("--max-time 30");
    expect(stagedSmoke).toContain('test "$status" = "200"');
    expect(reconcile).toContain(".lastAliasRequest.jobStatus");
    expect(reconcile).toContain(".lastAliasRequest.toDeploymentId");
    expect(reconcile).toContain(
      "/v9/projects/$VERCEL_PROJECT_ID?rollbackInfo=true",
    );
    expect(reconcile).toContain("PROMOTE_REQUESTED_AT_MS");
    expect(reconcile).toContain("$STAGED_ID");
    expect(reconcile).toContain("promotion_state_unknown");
    expect(reconcile).toContain('timeout 60s "$VERCEL_CLI"');
    expect(reconcile).toContain(
      "for domain in measurably.dev www.measurably.dev prompt-trackr.vercel.app",
    );
    expect(reconcile).toContain("/v9/projects/$VERCEL_PROJECT_ID/domains");
    expect(reconcile).toContain("classify-release-aliases.sh");
    expect(reconcile).toContain("stale_promoted");
    expect(reconcile).toContain("promoted_verified");
    expect(rollback).toContain("rollback_refused_concurrent_change");
    expect(rollback).toContain("$PREVIOUS_ID");
    expect(rollback.match(/\?rollbackInfo=true/gu)).toHaveLength(2);
    expect(rollback).toContain('baseline_request="$(jq -c');
    expect(rollback).toContain(
      '[ "$current_request" != "$baseline_request" ]',
    );
    expect(rollback).toContain("project_exit=$?");
    expect(rollback).toContain('timeout 60s "$VERCEL_CLI"');
    expect(rollback).toContain("classify-release-aliases.sh");
    expect(rollback).toContain("rollback_verified");
    expect(rollback).toContain(".autoAssignCustomDomains");
    expect(rollback).toContain(
      'timeout 11m "$VERCEL_CLI" promote "$PREVIOUS_URL"',
    );
    expect(rollback).not.toContain(
      "steps.reconcile.outputs.state == 'control_plane_drift'",
    );
    expect(workflow).toContain(
      "Release ownership: not changed or asserted by this stage-only run",
    );
    expect(stepBlock("final_owner")).toContain(
      'if [ "$GITHUB_EVENT_NAME" = "workflow_run" ]',
    );
    expect(stepBlock("final_owner")).toContain(
      "steps.validate_sha.outcome == 'success'",
    );
    expect(stepBlock("final_owner")).toContain(
      'test "$final_state" = "disabled"',
    );
    expect(stepBlock("final_owner")).toContain(".rollingRelease");
    expect(stepBlock("final_owner")).toContain(
      "measurably.dev,prompt-trackr.vercel.app,www.measurably.dev",
    );
  });

  it.each([
    ["fresh pending beyond three minutes", "reconcile", "prior", "new", "prior", "prior", "prior", "promote", "pending", "staged-id", "fresh", "staged-id", "pending"],
    ["stale request awaiting propagation", "reconcile", "prior", "new", "prior", "prior", "prior", "promote", "succeeded", "staged-id", "stale", "staged-id", "awaiting"],
    ["failed with all prior", "reconcile", "prior", "new", "prior", "prior", "prior", "promote", "failed", "staged-id", "fresh", "staged-id", "not_promoted"],
    ["succeeded with all staged", "reconcile", "prior", "new", "new", "new", "new", "promote", "succeeded", "staged-id", "fresh", "staged-id", "promoted"],
    ["terminal partial aliases", "reconcile", "prior", "new", "prior", "new", "new", "promote", "succeeded", "staged-id", "fresh", "staged-id", "promoted_unverified"],
    ["failed with partial aliases", "reconcile", "prior", "new", "prior", "new", "new", "promote", "failed", "staged-id", "fresh", "staged-id", "promoted_unverified"],
    ["unknown promotion status", "reconcile", "prior", "new", "prior", "prior", "prior", "promote", "mystery", "staged-id", "fresh", "staged-id", "unknown"],
    ["different request target", "reconcile", "prior", "new", "prior", "prior", "prior", "promote", "pending", "third-id", "fresh", "staged-id", "concurrent_change"],
    ["third custom alias target", "reconcile", "prior", "new", "third", "new", "new", "promote", "pending", "staged-id", "fresh", "staged-id", "concurrent_change"],
    ["default alias target differs", "reconcile", "prior", "new", "new", "new", "third", "promote", "pending", "staged-id", "fresh", "staged-id", "concurrent_change"],
    ["rollback unnecessary", "rollback", "prior", "new", "prior", "prior", "prior", "", "", "", "", "", "not_required"],
    ["rollback all staged", "rollback", "prior", "new", "new", "new", "new", "", "", "", "", "", "allowed"],
    ["rollback partial", "rollback", "prior", "new", "prior", "new", "new", "", "", "", "", "", "allowed"],
    ["rollback refuses third", "rollback", "prior", "new", "third", "new", "new", "", "", "", "", "", "refuse_concurrent_change"],
    ["restore pending", "restore", "prior", "new", "new", "new", "new", "promote", "in-progress", "prior-id", "fresh", "prior-id", "pending"],
    ["restore awaits request propagation", "restore", "prior", "new", "new", "new", "new", "promote", "succeeded", "staged-id", "stale", "prior-id", "awaiting"],
    ["restore completed", "restore", "prior", "new", "prior", "prior", "prior", "promote", "succeeded", "prior-id", "fresh", "prior-id", "restored"],
    ["restore skipped after aliases restored", "restore", "prior", "new", "prior", "prior", "prior", "promote", "skipped", "prior-id", "fresh", "prior-id", "restored"],
    ["restore failed", "restore", "prior", "new", "new", "new", "new", "promote", "failed", "prior-id", "fresh", "prior-id", "failed"],
    ["restore succeeded with partial aliases", "restore", "prior", "new", "prior", "new", "prior", "promote", "succeeded", "prior-id", "fresh", "prior-id", "unknown"],
    ["restore wrong request type", "restore", "prior", "new", "new", "new", "new", "rollback", "pending", "prior-id", "fresh", "prior-id", "concurrent_change"],
    ["restore wrong request target", "restore", "prior", "new", "new", "new", "new", "promote", "pending", "third-id", "fresh", "prior-id", "concurrent_change"],
    ["restore third domain target differs", "restore", "prior", "new", "prior", "prior", "third", "promote", "pending", "prior-id", "fresh", "prior-id", "concurrent_change"],
    ["restore unknown status", "restore", "prior", "new", "new", "new", "new", "promote", "mystery", "prior-id", "fresh", "prior-id", "unknown"],
  ])(
    "classifies %s alias state",
    (
      _name,
      mode,
      previous,
      staged,
      apex,
      www,
      projectAlias,
      requestType,
      requestStatus,
      requestTarget,
      requestFreshness,
      expectedRequestTarget,
      expected,
    ) => {
      expect(
        classifyAliases(
          mode,
          previous,
          staged,
          apex,
          www,
          projectAlias,
          requestType,
          requestStatus,
          requestTarget,
          requestFreshness,
          expectedRequestTarget,
        ),
      ).toBe(expected);
    },
  );

  it("documents the two-owner cutover and database boundary", () => {
    expect(runbook).toContain("neither path can release or both paths can");
    expect(runbook).toContain("race to update the domain");
    expect(runbook).toContain("disable Vercel automatic assignment");
    expect(runbook).toContain("with required");
    expect(runbook).toContain("reviewers, prevent administrators");
    expect(runbook).toContain("merge and release freeze");
    expect(runbook).toContain("This is the durable");
    expect(runbook).toContain("interlock that prevents a later release");
    expect(runbook).toContain("CLI promotion timeout is indeterminate");
    expect(runbook).toContain("Instant Rollback can change");
    expect(runbook).toContain("Do not apply database migrations from this workflow");
    expect(runbook).toContain("Those are external or toolchain");
    expect(runbook).toContain("gates, not application source-code failures");
    expect(runbook).toContain("remain inactive until they are resolved");
  });
});
