# Security policy

Measurably welcomes responsible reports that help protect users and their data.
Please use the private reporting path below rather than opening a public issue.

## Supported surfaces

We accept security reports for the current production web application at
[measurably.dev](https://measurably.dev) and for source on the default branch.
Browser, terminal, SDK, and native desktop work may be present as source or an
engineering preview without a supported public package. See the
[current product status](../README.md#current-product-status) before assuming a
surface has been released.

Reports about forks, modified builds, or third-party deployments are useful
when the issue also affects upstream Measurably source. Historical versions are
not guaranteed to receive fixes.

## Report a vulnerability privately

Email `support@ashlr.ai` with the subject `[Measurably Security]`.

Include, when available:

- the affected surface, URL, version, or full commit SHA;
- the security impact and prerequisites;
- minimal reproduction steps using synthetic or redacted data;
- relevant operating system and browser versions; and
- a suggested remediation or disclosure constraint, if applicable.

Do not send real prompt content, credentials, access tokens, private keys,
customer data, or unnecessary personal information. If sensitive evidence is
required, first ask us to agree on a protected transfer method.

We will confirm receipt, assess scope, coordinate remediation, and discuss
disclosure with the reporter. Response and remediation timing depend on
severity and complexity. This policy does not promise a bounty or a particular
service-level agreement.

## Safe testing boundaries

- Test only accounts, devices, and data you own or are authorized to use.
- Do not degrade service availability, send spam, use social engineering, or
  access another person's data.
- Stop and report the issue if testing could expose prompt content, credentials,
  or personal information.
- Contact us before testing a production technique that could create persistent
  data, cost, or operational impact.

This policy does not grant permission to test third-party services or systems.
