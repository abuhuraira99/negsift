# Contributing

Thank you for looking at this. Bug reports with a small example file are the most useful thing you can send. Remove real client data first.

## Setting up

You need Node 22.18 or newer. Nothing else.

```sh
npm install
npm run dev          # the app at http://localhost:5180/app/, with everything in the browser
npm run check        # lint, types and tests
npx playwright install chromium
npm run test:browser # the weekly routine and accessibility, in a real browser
```

In Windows PowerShell, write `npm.cmd` instead of `npm` if scripts are blocked.

## Changing things

- A new report layout goes in `packages/formats/src/platforms`. Record its source and the date in `docs/formats` first, and add a test with a made-up file.
- A change to the analysis needs `npm run accuracy` before and after. Put both results in the pull request. Don't tune on seeds 1001 to 1040, because those are the ones we publish.
- A database change is a new step at the end of `packages/api/src/schema.ts`. Released steps never change.
- A new route needs a line in the separation test that tries it as another agency.
- Interface text is plain and short. Say what happened and what to do next.
- Colours come from `tokens.css`. Please don't add one.

Commits follow [Conventional Commits](https://www.conventionalcommits.org).

By contributing you agree that your work is licensed under AGPL-3.0.
