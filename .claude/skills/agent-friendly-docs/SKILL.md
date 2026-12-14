---
name: agent-friendly-docs
description: Score how agent-friendly the live Beacon docs site is with the afdocs scorecard. Use when asked to check, score, or audit the docs for AI agents or LLMs, or to run afdocs.
---

# Check agent-friendly docs

Run the afdocs scorecard against the deployed Beacon site:

```sh
npx afdocs check https://beacon-arodoni.vercel.app/ --format scorecard
```

The check reads the live deployment, so it reflects what's on `main` after Vercel rebuilds, not your local changes.

Show the user the scorecard as afdocs prints it. Then summarize the failing or low-scoring checks, one paragraph per issue. Don't change any files based on the results unless the user asks.
