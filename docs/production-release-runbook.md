# Production release runbook

Measurably production releases must promote the exact `main` revision whose
GitHub CI completed successfully. A successful Vercel build is not a substitute
for CI, and a successful CI run does not prove that a deployment was promoted.

## One-time cutover

The workflow can be merged while inert. Automated promotion remains disabled
unless `PRODUCTION_RELEASE_OWNER` is exactly `github-actions`; manual dispatches
from `main` always stop after staging and smoke tests.

Complete the cutover in this order:

1. Restore GitHub Actions billing and prove a normal CI run executes steps.
   Update the locked Vercel toolchain until its high-severity production audit
   is clean; the workflow deliberately refuses to continue while it is not.
2. Configure the existing GitHub `Production` environment with required
   reviewers, prevent administrators from bypassing approval, and restrict its
   selected deployment branch to `main`. If the repository plan cannot enforce
   those controls, do not activate this workflow or add the token.
3. Add `VERCEL_TOKEN` as an environment secret on `Production`, not as a
   repository secret. Scope and rotate it according to Vercel team policy;
   never commit it.
4. Add repository variables `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` from the
   linked Vercel project. These identifiers are not credentials.
5. Merge the workflow with `PRODUCTION_RELEASE_OWNER` unset. From the default
   branch, manually dispatch it with the exact current `main` SHA. Retain the
   receipt and confirm that it staged and smoke-tested a Production-environment
   deployment without changing any domain.
6. Start a merge and release freeze. Record the current production deployment,
   all three promotion-managed domains (`measurably.dev`, `www.measurably.dev`,
   and `prompt-trackr.vercel.app`), `autoAssignCustomDomains`, and the unset
   owner variable.
7. In one bounded maintenance window, disable Vercel automatic assignment to
   custom Production domains and immediately set repository variable
   `PRODUCTION_RELEASE_OWNER` to `github-actions`. For the first controlled
   release, set `PRODUCTION_RELEASE_APPROVED_SHA` to its exact current `main`
   SHA, then rerun that unchanged SHA's successful push CI so its new completed
   `workflow_run` event can enter the release job. Keep Preview deployments
   enabled for pull requests.
8. Re-read both owner states and all three domains before ending the freeze. If either
   change failed, unset `PRODUCTION_RELEASE_OWNER` before restoring Vercel's
   automatic assignment, then verify all three domains still target the recorded
   deployment.
9. End the freeze and prove the next controlled `main` release is promoted only
   by the successful exact-SHA workflow before treating the migration as
   complete.

For every later production release, a reviewer must set
`PRODUCTION_RELEASE_APPROVED_SHA` to the exact current `main` SHA before its push
CI finishes. If CI is already green, set the variable and explicitly rerun that
unchanged SHA's push CI; changing the variable alone does not emit a new
`workflow_run` event. A different SHA cannot enter the automatic job. Clear the
approved-SHA variable after every terminal release receipt. If an attempt is
pending, cancelled, or indeterminate, clear it immediately, freeze releases,
and reconcile before approving or rerunning anything. This is the durable
interlock that prevents a later release from racing an unresolved server-side
promotion.

Repository-variable values are admission-time controls for a workflow run; the
built-in `GITHUB_TOKEN` does not provide the separate repository Variables-read
permission needed for a trustworthy live requery. Clearing either variable
revokes future runs, not a run that has already passed its required Production
environment review. Treat that review as the final authorization boundary. If
authorization changes afterward, hold the merge/release freeze and reconcile
the run and all managed domains rather than assuming a variable edit cancelled
the admitted attempt.

Until step 9 is accepted, do not treat the new path as the proven production
owner. Do not create a state where neither path can release or both paths can
race to update the domain. If cutover cannot be completed, unset
`PRODUCTION_RELEASE_OWNER` before restoring Vercel's automatic Git promotion.

## Release sequence

The automatic workflow:

1. Accepts only a successful `push` run from `.github/workflows/ci.yml` for this
   repository's current, explicitly approved `main` SHA, then re-queries that
   run through GitHub's API before accessing release credentials.
2. Checks out that immutable SHA and revalidates `main` before any deployment.
3. Requires Vercel automatic custom-domain assignment to be disabled and binds
   the current production deployment to the configured owner and project.
4. Records the current production URL as the rollback target.
5. Creates a Production-environment deployment with `--skip-domain`, so failed
   builds or smoke tests cannot move `measurably.dev`.
6. Verifies its project, owner, SHA, release-owner metadata, `READY` state, and
   Production target. It then requires a final HTTP 200, expected host, and
   non-empty body for `/`, `/privacy`, `/terms`, and `/methodology` through
   Vercel's protected-deployment client.
7. Revalidates `main` and all three unchanged production domains immediately before
   requesting promotion. It also refuses Rolling Releases because gradual
   traffic movement is incompatible with this exact three-domain state machine.
   If pre-promotion work consumed more than two hours, it
   refuses to mutate production so the six-hour job still retains at least four
   hours for reconciliation, guarded rollback, and final observation.
8. Reconciles the server-side promotion even when the requesting CLI times out.
   It polls the project control plane's rollback-information view directly and requires a fresh
   `lastAliasRequest` for the exact staged deployment to reach a terminal state;
   it does not trust the CLI's short recent-request heuristic as completion
   evidence. It then verifies the apex, `www`, and default Vercel domains and public routes,
   revalidates `main`, and confirms Vercel automatic assignment remains disabled.
9. If the staged deployment reached production but content verification or the
   final SHA check fails, restores the recorded deployment unless production
   changed concurrently. An ownership, Rolling Releases, or domain-allowlist
   change stops automatic recovery and requires operator reconciliation. The
   attempted rollback receives the same domain, route,
   and owner-state verification and remains a failed release requiring review.

A manual dispatch applies the same current-main, staging, and smoke-test gates,
but deliberately skips revalidation-for-promotion, promotion, and public-alias
verification. It is the credential and pipeline proof used before cutover.

The Vercel CLI and its transitive graph are locked in
`.github/release-toolchain/package-lock.json`; lifecycle scripts are disabled
during installation. Upgrade the lock in a reviewed pull request rather than
using `latest` in the release job. Secrets are scoped only to steps that need
them and are supplied through environment variables, not command arguments.

## Failure and rollback

- A failure before promotion leaves the existing production domains untouched.
- A stale SHA is refused even when its earlier CI run was green.
- A Vercel CLI promotion timeout is indeterminate, not a safe pre-promotion
  failure. The workflow polls server-side promotion state and aliases before
  deciding what happened.
- A missing, malformed, or still-pending promotion observation remains unknown.
  The workflow does not start a rollback while the original request may still
  be active; operators must hold releases and reconcile it under the freeze.
- Never cancel an active production-release run. If cancellation or runner loss
  occurs after a promotion request, freeze releases and reconcile the Vercel
  promotion state and all three managed domains before taking another action.
- The activated workflow is authorized to restore its recorded prior deployment
  after a stale or unverified promotion, but refuses to overwrite a concurrent
  production change. A failed or unknown rollback requires an operator to hold
  releases and reconcile the aliases before any further promotion.
- Vercel Instant Rollback can change automatic domain-assignment behavior. After
  any operator-initiated rollback or later promotion, explicitly verify
  `autoAssignCustomDomains` remains disabled; if it does not, hold releases and
  restore the single-owner configuration before proceeding.
- Do not apply database migrations from this workflow. Schema changes require a
  separate authorization, compatibility plan, and rollback gate.
- Do not print environment values, access tokens, prompt content, or request
  bodies into Actions logs or deployment metadata.

## Current external prerequisites

At the time this runbook was introduced, the repository had no Actions secret
named `VERCEL_TOKEN` and no Actions variables named `VERCEL_ORG_ID` or
`VERCEL_PROJECT_ID`. The existing `Production` environment had no protection
rules or deployment-branch policy, and Vercel reported automatic custom-domain
assignment enabled. GitHub Actions was also rejecting jobs before execution due
to the account billing or Actions spending limit. The latest locked Vercel CLI
also reported 27 production dependency advisories (1 low, 12 moderate, 14 high),
so its enforced high-severity audit was red. Those are external or toolchain
gates, not application source-code failures, and the release workflow must
remain inactive until they are resolved.
