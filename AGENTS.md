# Measurably agent instructions

Follow the project guide in [CLAUDE.md](CLAUDE.md) and the privacy invariants in [README.md](README.md#privacy-invariants).

## Article 1: Full autonomy, always forward

Follow the [Ashlr Fleet Constitution, Article 1](https://github.com/ashlrai/phantom/blob/master/AGENTS.md#article-1-full-autonomy-always-forward). Keep PR and merge actions within signed standing scope and required GitHub gates. Arm GitHub auto-merge when available. Honor Security GATES v3, the fleet hold list and repository protections. No force-push to default branches, admin overrides, billing changes, secret disclosure, or making private material public.

## Production verification

Use [CI](.github/workflows/ci.yml) and the [Production Release workflow](.github/workflows/production-release.yml). The production workflow uses the completed main-branch CI run to qualify the exact revision before promotion. An authorized operator dispatch with `expected_sha` stages and smoke-tests that current main revision. Keep the workflow's environment and promotion controls in force. Report what was deployed based on the workflow's readback evidence.
