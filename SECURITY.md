**English** · [Português](docs/pt-BR/SECURITY.md) · [Español](docs/es/SECURITY.md)

# Security policy

sCenter runs with access to servers, so security flaws are handled with
priority.

## Supported versions

Security fixes are released for the **latest version** published in
[Releases](https://github.com/silastammerik/scenter/releases). If you are on
an old version, update before reporting.

## How to report a vulnerability

**Do not open a public issue or PR, and do not comment on social media**
about a flaw that has not been fixed yet.

Send an email to **[silas@tammerik.com](mailto:silas@tammerik.com)** with
the subject starting with `[sCenter security]`.

Include, if possible:

- what the flaw allows an attacker to do (impact);
- step-by-step instructions to reproduce it, or a proof of concept;
- sCenter version and installation type (self-hosted or scenter.cloud);
- affected component (backend, frontend, agent, Docker image);
- how you would like to be credited, if you want credit.

Do not send real third-party data. Use test data in the demonstration.

## What to expect

1. Acknowledgment of receipt.
2. Assessment of the report and, if confirmed, a fix in a new version.
3. Disclosure of the flaw after the fix is published, with credit to the
   reporter (if they want it).

The project is maintained by one person, so timelines are best effort. We
ask that the flaw be kept confidential until the fix is out.

## Scope

**In scope**

- code in this repository (backend, frontend, agent, types);
- installation files (`docker-compose*.yml`, Dockerfiles, agent install
  script);
- the [scenter.cloud](https://scenter.cloud) service.

**Out of scope**

- flaws that depend on an insecure configuration made by whoever installed
  it (for example, a weak password or an exposed `JWT_SECRET`);
- vulnerabilities in dependencies with no demonstrated impact on sCenter
  (for those, a regular issue is enough);
- volumetric denial-of-service attacks, social engineering and spam.

## Testing

Test only on your own installations. On scenter.cloud, do not access data
from other accounts, do not degrade the service, and stop once you have
confirmed the flaw.

## For those who install it (self-hosted)

- Set strong, unique values for `JWT_SECRET` and `POSTGRES_PASSWORD`.
- Publish the panel over HTTPS only.
- Do not expose Postgres or Redis to the internet.
- Keep sCenter up to date with the latest version.
