# Changesets

Every PR that changes shipped behaviour adds a changeset:

```sh
pnpm changeset
```

Pick the affected packages and the bump type, and describe the change for users. On merge, the release workflow
opens a "Version Packages" PR that bumps versions and writes changelogs (see `docs/architecture/14-ci-cd.md`).
