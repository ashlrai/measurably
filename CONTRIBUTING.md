# Contributing to Measurably

Thanks for your interest in Measurably, a local-first prompt coach for scoring
and improving how people instruct AI systems. Measurably is part of the
[AshlrAI open-source ecosystem](https://github.com/ashlrai) alongside
[Phantom](https://github.com/ashlrai/phantom) and its companions.

Everyone who participates is expected to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- Search [existing issues](https://github.com/ashlrai/measurably/issues) before
  opening a new one. For larger changes, open an issue first so the approach can
  be discussed.
- Read the [product status table](README.md#current-product-status) and the
  [privacy invariants](README.md#privacy-invariants). Changes must preserve the
  local-first privacy boundary: baseline scoring stays deterministic and local,
  and prompt text must not enter analytics, logs, or measurement history.
- Report suspected vulnerabilities privately, following [SECURITY.md](.github/SECURITY.md).
  Never put secrets, credentials, real prompt content, or personal data in an
  issue or pull request.

## Development setup

Prerequisites: Node.js 22 or newer, npm, and (for native desktop work) the Rust
toolchain pinned in `rust-toolchain.toml`.

```bash
git clone https://github.com/<you>/measurably.git
cd measurably
npm ci
npm run dev
```

The public landing page and local scorer run without provider credentials.
Authenticated, billing, email, sync, and explicit AI features need the services
listed in `.env.local.example`; copy it to `.env.local` and never commit real
credentials.

## Verify a change

The required local gate is:

```bash
npm run typecheck
npm test
```

For release-sensitive changes, also run:

```bash
npm run lint
npm run build
npm audit --omit=dev
git diff --check
```

Native changes must also satisfy the gates in
[docs/release/native-acceptance.md](docs/release/native-acceptance.md).

## Pull requests

1. Fork the repository and create a topic branch.
2. Keep one coherent change per pull request, with tests for changed behavior.
3. Fill in the pull request template, including the checks you ran.
4. Make sure CI passes. Maintainers review and merge.

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).

## Working with coding agents

Coding agents are welcome contributors. Agents should follow
[AGENTS.md](AGENTS.md) and keep the same privacy, test, and review standards as
human contributors.
