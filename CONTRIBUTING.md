# Contributing

## Language

Everything in this repository is written in English: code, comments, documentation, commit
messages and pull requests.

## Specification first

`docs/SPEC.md` describes the intended behaviour. A change in behaviour starts with a commit that
updates the specification (`docs(spec): ...`); the implementation follows in later commits.

## Commits

Commits follow [Conventional Commits](https://www.conventionalcommits.org/).

```
<type>(<scope>): <subject>

<body, optional>
```

- **type**: `feat`, `fix`, `docs`, `refactor`, `test`, `build`, `chore`
- **scope**: `glasses`, `bridge`, `protocol`, `spec`, `docs`, `scripts`, or omitted for
  repository-wide changes
- **subject**: imperative mood, lower case, no trailing period, at most 72 characters
- One logical change per commit. The body explains why when it is not obvious.

Examples:

```
feat(bridge): add spotify playback polling
fix(glasses): treat missing event type as a tap
docs(spec): define the audio chunk frame
```

## Branches

Work happens on short-lived branches named `<type>/<short-description>` and is merged into `main`
through a pull request.

## Checks

Before pushing:

```
npm run lint
npm run typecheck
npm test
```

## Secrets and personal data

Never commit access tokens, the Spotify client ID, your Tailscale host name, or anything from the
journal directory. `.env` and the generated `apps/glasses/app.json` are ignored for this reason.
