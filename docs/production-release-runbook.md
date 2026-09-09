# Production release runbook

Measurably production releases are currently owned by a local operator. GitHub
Actions is not a release gate or production owner. Every release must promote
an immutable deployment built from the exact current `main` revision, retain
the prior deployment as a rollback target, and verify the public aliases and
required routes after promotion.

## Current local-operator release path

Run this path from the repository root in one Bash or zsh session. Prerequisites
are Node.js 22 or newer (the hosted project currently uses Node.js 24), npm,
`jq`, Git access to `origin/main`, an authenticated and
linked Vercel project, and Vercel CLI 59.14.0 or a separately reviewed newer
version. Upgrading a global CLI is a real machine mutation; inspect `npm config
get prefix` before running `npm install --global vercel@59.14.0`. Never pass
secrets in command arguments, logs, or deployment metadata.

### 1. Freeze and prove the source

Freeze merges, then require a clean, exact `main` checkout:

```bash
set -euo pipefail
git fetch origin main
test "$(git branch --show-current)" = "main"
release_sha="$(git rev-parse HEAD)"
test "$release_sha" = "$(git rev-parse origin/main)"
test -z "$(git status --porcelain)"
vercel --version
vercel whoami
test -f .vercel/project.json
project_id="$(jq -r '.projectId' .vercel/project.json)"
owner_id="$(jq -r '.orgId' .vercel/project.json)"
test -n "$project_id" && test "$project_id" != "null"
test -n "$owner_id" && test "$owner_id" != "null"
```

Stop if the CLI version, account, project, owner, branch, SHA, or dirty state is
not the intended release target.

### 2. Run the local gates and package receipts

```bash
npm ci
npm run typecheck
npm test
npm run lint
npm audit --omit=dev
npm run build
node --test scripts/__tests__/package-browser-extension.test.mjs
node --test scripts/__tests__/package-local-cli.test.mjs
(cd public/downloads && shasum -a 256 -c measurably-browser-extension-0.8.0.zip.sha256)
(cd public/downloads && shasum -a 256 -c measurably-cli-0.3.0.tgz.sha256)
git diff --check
```

Record any skipped or unavailable check as a release exception; do not convert
it into a pass. `npm run build` must generate both archives, checksums, and JSON
receipts before Next.js builds the deployment.

### 3. Record the rollback deployment

```bash
previous_json="$(vercel inspect measurably.dev --json)"
previous_host="$(jq -r '.url' <<<"$previous_json")"
previous_id="$(jq -r '.id' <<<"$previous_json")"
previous_url="https://$previous_host"
previous_api="$(vercel api "/v13/deployments/$previous_id" --raw)"
test "$(jq -r '.projectId' <<<"$previous_api")" = "$project_id"
test "$(jq -r '.ownerId' <<<"$previous_api")" = "$owner_id"
test "$(jq -r '.readyState' <<<"$previous_api")" = "READY"
test "$(jq -r '.target' <<<"$previous_api")" = "production"
```

Keep `previous_id`, `previous_url`, and all three current alias targets in the
release receipt. Stop if the deployment is not an owned, ready Production
deployment.

### 4. Stage and inspect the exact build

This creates an unaliased Production-environment deployment; it must not move a
public domain:

```bash
staged_url="$(vercel deploy --prod --skip-domain --yes \
  --meta "githubCommitSha=$release_sha" \
  --meta "releaseOwner=local-operator")"
staged_json="$(vercel inspect "$staged_url" --json)"
staged_id="$(jq -r '.id' <<<"$staged_json")"
staged_host="${staged_url#https://}"
test "$(jq -r '.readyState' <<<"$staged_json")" = "READY"
test "$(jq -r '.target' <<<"$staged_json")" = "production"
staged_api="$(vercel api "/v13/deployments/$staged_id" --raw)"
test "$(jq -r '.projectId' <<<"$staged_api")" = "$project_id"
test "$(jq -r '.ownerId' <<<"$staged_api")" = "$owner_id"
test "$(jq -r '.meta.githubCommitSha' <<<"$staged_api")" = "$release_sha"
test "$(jq -r '.meta.releaseOwner' <<<"$staged_api")" = "local-operator"
```

Do not continue while Vercel reports `QUEUED`, `BUILDING`, an absent target, or
indeterminate metadata.

### 5. Smoke-test the staged deployment

Use Vercel's authenticated client so deployment protection does not turn an
authorization page into a false pass:

```bash
response_file="$(mktemp)"
trap 'rm -f "$response_file"' EXIT
for route in \
  / /download /privacy /privacy-extension /terms /methodology \
  /downloads/measurably-browser-extension-0.8.0.zip \
  /downloads/measurably-browser-extension-0.8.0.zip.sha256 \
  /downloads/measurably-browser-extension-0.8.0.json \
  /downloads/measurably-cli-0.3.0.tgz \
  /downloads/measurably-cli-0.3.0.tgz.sha256 \
  /downloads/measurably-cli-0.3.0.json; do
  : > "$response_file"
  vercel curl "$route" --deployment "$staged_url" -- \
    --fail-with-body --location --max-redirs 3 \
    --connect-timeout 10 --max-time 30 --silent --show-error \
    --output "$response_file"
  test -s "$response_file"
done
```

### 6. Revalidate immediately before promotion

```bash
git fetch origin main
test "$release_sha" = "$(git rev-parse origin/main)"
test "$(vercel inspect "$previous_id" --json | jq -r '.url')" = "$previous_host"
for domain in measurably.dev www.measurably.dev prompt-trackr.vercel.app; do
  test "$(vercel inspect "$domain" --json | jq -r '.url')" = "$previous_host"
done
```

If `main`, the rollback deployment, or any alias changed, end the attempt and
reconcile ownership before issuing a production mutation.

### 7. Promote, reconcile, and verify

```bash
vercel promote "$staged_url" --yes --timeout=10m
for domain in measurably.dev www.measurably.dev prompt-trackr.vercel.app; do
  test "$(vercel inspect "$domain" --json | jq -r '.url')" = "$staged_host"
  for route in \
    / /download /privacy /privacy-extension /terms /methodology \
    /downloads/measurably-browser-extension-0.8.0.zip \
    /downloads/measurably-browser-extension-0.8.0.zip.sha256 \
    /downloads/measurably-browser-extension-0.8.0.json \
    /downloads/measurably-cli-0.3.0.tgz \
    /downloads/measurably-cli-0.3.0.tgz.sha256 \
    /downloads/measurably-cli-0.3.0.json; do
    curl --fail-with-body --location --max-redirs 3 \
      --connect-timeout 10 --max-time 30 --silent --show-error \
      --output /dev/null "https://$domain$route"
  done
done
git fetch origin main
test "$release_sha" = "$(git rev-parse origin/main)"
```

A CLI timeout or unknown promotion result is indeterminate. Hold the release
freeze and inspect the deployment and every alias until the control plane reaches
a terminal state; do not immediately retry or roll back while a request may
still be active.

### 8. Guarded rollback

Rollback is authorized only for this release attempt and only if all managed
aliases still point to `staged_host`. Re-read them immediately before restoring
the recorded target:

```bash
for domain in measurably.dev www.measurably.dev prompt-trackr.vercel.app; do
  test "$(vercel inspect "$domain" --json | jq -r '.url')" = "$staged_host"
done
vercel promote "$previous_url" --yes --timeout=10m
for domain in measurably.dev www.measurably.dev prompt-trackr.vercel.app; do
  test "$(vercel inspect "$domain" --json | jq -r '.url')" = "$previous_host"
  for route in / /download /privacy /privacy-extension /terms /methodology; do
    curl --fail-with-body --location --max-redirs 3 \
      --connect-timeout 10 --max-time 30 --silent --show-error \
      --output /dev/null "https://$domain$route"
  done
done
```

Refuse rollback if another deployment owns any alias. After either a successful
promotion or rollback, record the verifier, timestamps, `release_sha`, CLI
version, project and owner IDs, previous and staged deployment IDs/URLs, all
artifact hashes, every passed/skipped gate, final aliases, and final public
route checks. End the merge freeze only after that receipt is complete.

## Dormant GitHub Actions design

The workflow below is retained as a reviewed future design but is not activated
or used for current releases. It must remain inert unless a separately approved
cutover explicitly transfers production ownership to GitHub Actions.

<details>
<summary>Show the dormant workflow design and historical cutover notes</summary>

### One-time cutover

The workflow remains inert. Automated promotion remains disabled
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

### Release sequence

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

### Failure and rollback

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

### Historical external prerequisites

This snapshot was recorded when the runbook was introduced on 2026-09-04. It is
not evidence of current provider state. At that time, the repository had no
Actions secret named `VERCEL_TOKEN` and no Actions variables named
`VERCEL_ORG_ID` or `VERCEL_PROJECT_ID`. The existing `Production` environment
had no protection rules or deployment-branch policy, and Vercel reported
automatic custom-domain assignment enabled. GitHub Actions was also rejecting
jobs before execution due to the account billing or Actions spending limit. The
latest locked Vercel CLI also reported 27 production dependency advisories (1
low, 12 moderate, 14 high),
so its enforced high-severity audit was red. Those are external or toolchain
gates, not application source-code failures, and the release workflow must
remain inactive until they are resolved.

</details>
