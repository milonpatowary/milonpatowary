# Contributing

New recipes are welcome — especially ones that come from something that actually bit you in
production. Those are the ones worth writing down.

## Running things

```sh
npm install
npm start                 # list recipes
npm start 05              # run one
npm test                  # against mingo, no setup

docker compose up -d
MONGO_URL=mongodb://127.0.0.1:27017 npm test      # against a real server
```

## What a recipe needs

A recipe is one file in `recipes/`, exporting an object. The filename and `id` must match. Required:

| Field | Purpose |
|---|---|
| `id`, `title`, `summary` | `summary` is the one-liner shown in the README index |
| `level`, `tags` | `beginner` / `intermediate` / `advanced` |
| `collection`, `pipeline` | The pipeline is a plain array — no wrapper, no builder |
| `problem` | Markdown. What question this answers, and why the obvious approach is wrong |
| `check(rows, { assert, dataset })` | Assertions. See below — this is the important one |

Strongly encouraged: `walkthrough`, `indexes` (with a `why` for each), `antipattern`, `seeAlso`,
`minServerVersion`.

## Write the check as an independent recomputation

This is the bar, and it is the thing that makes this repository more than a collection of snippets.

A check that asserts `rows.length === 5` survives almost any bad edit to a pipeline. A check that
recomputes the same answer in plain JavaScript from the same fixture and compares does not:

```js
check (rows, { assert, dataset }) {
  const expected = new Map()
  for (const order of dataset.orders) {
    if (order.status !== 'paid') continue
    expected.set(order.channel, (expected.get(order.channel) || 0) + order.totalCents)
  }
  for (const row of rows) {
    assert.equal(row.revenueCents, expected.get(row._id), `${row._id} revenue`)
  }
}
```

Two rules that follow from the fixture being deterministic:

- **Assert exact values**, not ranges. That is what determinism buys.
- **Add a tiebreak to every `$sort` and `$topN`.** Ties resolve arbitrarily, and a recipe that
  passes locally and fails in CI is almost always a missing tiebreak.

## Do not edit `docs/`

Those files are generated. Edit `recipes/*.js`, then:

```sh
npm run docs          # regenerate
npm run docs:check    # what CI runs
```

Sample output is embedded in the generated docs, so regenerate with `MONGO_URL` set — the mingo
divergences documented in the README would otherwise be baked into the published output.

## Verify against a real server before you open a PR

`npm test` alone runs against mingo, which is an independent reimplementation and not the server.
Two known divergences are already documented in `engineNotes` on recipes 02 and 09; if you hit a
third, document it the same way rather than adjusting the expected value to match mingo.

If you find a genuine mingo bug, please report it upstream at
[kofrasa/mingo](https://github.com/kofrasa/mingo/issues) as well — it helps more people than a note
in this repository does.

## Style

No linter is configured. Match the surrounding code. Comments should explain *why* — the reasoning
is the product here, and a pipeline without it is just a snippet someone will copy without
understanding.
