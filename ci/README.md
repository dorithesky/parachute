# Optional GitHub Actions definitions

These two workflows are the CI version of the keeper and the Pages deploy.

They are **not active in this repository** because the GitHub App this project was pushed with
does not have the `workflows` permission (GitHub rejects pushes that create or update files under
`.github/workflows/`). The deployed app and the live keeper run without them:

- the app is built locally and served by GitHub Pages from the `gh-pages` branch,
- the keeper runs on a schedule (`resolve-markets.cjs` then `create-markets.cjs`) and commits the
  market catalogue and `docs/resolutions.json`.

To switch to Actions, copy the files into place from an account that can push workflows:

```bash
mkdir -p .github/workflows && cp ci/deploy-pages.yml ci/keeper.yml .github/workflows/
```

Then add the `BUILDER_KEYPAIR` repository secret and set Pages → Source → GitHub Actions.
