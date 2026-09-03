## Summary

Describe the user or operator outcome and the smallest material change.

## Verification

List the exact commands run and their results. Call out skipped or externally
blocked checks rather than treating them as passed.

## Privacy and security

- [ ] Automatic measurement remains free of raw prompts, completions, files,
      screenshots, keystrokes, credentials, and tokens.
- [ ] Prompt content, if required, is processed only within a documented,
      user-invoked boundary.
- [ ] Logs, fixtures, screenshots, and examples contain only synthetic or
      redacted data.
- [ ] Untrusted input is bounded before expensive scoring or model processing.
- [ ] Not applicable; the explanation below identifies why.

Privacy/security explanation:

## Evidence boundary

Mark every layer established by this change and link immutable evidence where
available.

- [ ] Implemented in source
- [ ] Verified by automated tests
- [ ] Built as an artifact
- [ ] Deployed to an environment
- [ ] Enabled with an external provider
- [ ] Accepted on a physical device or real user workflow
- [ ] Documentation-only change

Do not infer that one checked layer proves the next.

## Release and external state

List migrations, credentials, provider activation, package publication,
signing/notarization, deployment, or other external state required. Write
`None` when the change requires none.

## Documentation

Link updated documentation, or explain why no documentation change is needed.
