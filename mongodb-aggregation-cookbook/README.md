# MongoDB Aggregation Cookbook

**Sixteen aggregation pipelines you can actually run, each with the index that makes it fast and
the anti-pattern it replaces.**

[![CI](https://github.com/milonpatowary/mongodb-aggregation-cookbook/actions/workflows/ci.yml/badge.svg)](https://github.com/milonpatowary/mongodb-aggregation-cookbook/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![no setup required](https://img.shields.io/badge/setup-none%20required-brightgreen.svg)](#try-it-in-ten-seconds)

Most aggregation tutorials show you a pipeline and stop. This one gives you a seeded dataset, a
runnable pipeline, the `explain()` output, the index it needs, and — the part usually missing — the
version you probably wrote first and why it will hurt you later.

Every recipe is covered by a test that recomputes the answer independently and compares. If a
recipe is wrong, CI says so.

---

## Try it in ten seconds

```sh
git clone https://github.com/milonpatowary/mongodb-aggregation-cookbook
cd mongodb-aggregation-cookbook
npm install
npm start                       # list every recipe
npm start 05                    # run one
```

**No MongoDB required for that.** The default engine is [mingo][mingo], a JavaScript
implementation of the aggregation pipeline, so you can explore without installing anything.

When you want the real thing — and for anything involving indexes, `explain()`, or exact numbers:

```sh
docker compose up -d
export MONGO_URL=mongodb://127.0.0.1:27017
npm start 05                    # same command, real server
```

---

## Recipes

<!-- RECIPES:START -->

### Beginner

| # | Recipe | What it teaches |
|---|---|---|
| 01 | [The top N in every group](./docs/01-top-n-per-group.md) | Two $group stages, and why $topN beats sorting everything. |
| 02 | [Filter before you group](./docs/02-filter-before-you-group.md) | Why $match must come first, and the ESR rule for the index behind it. |
| 03 | [Bucketing by time without string keys](./docs/03-revenue-by-day.md) | $dateTrunc keeps a date a date, instead of grouping on a formatted string. |
| 13 | [Finding duplicates before you delete them](./docs/13-find-the-duplicates.md) | Normalise the key before grouping, and stage the deletes before running them. |

### Intermediate

| # | Recipe | What it teaches |
|---|---|---|
| 04 | [Days with no data still need a row](./docs/04-fill-the-gaps.md) | $densify and $fill, so a day with no orders still gets a row. |
| 05 | [Running totals and moving averages](./docs/05-running-totals.md) | $setWindowFields for cumulative totals, moving averages and day-over-day change. |
| 06 | [$lookup, and the index you must not forget](./docs/06-lookup-basics.md) | The foreign-field index that decides whether a join is usable at all. |
| 08 | [A whole dashboard in one round trip](./docs/08-one-round-trip-dashboard.md) | $facet answers a whole dashboard from one consistent snapshot. |
| 09 | [Percentiles, because the average is lying to you](./docs/09-percentiles-not-averages.md) | $percentile, and why the mean hides the requests people complain about. |
| 12 | [Pagination that does not get slower](./docs/12-pagination-that-scales.md) | Keyset pagination, which costs the same at page 500 as at page 1. |
| 14 | [Array work without $unwind](./docs/14-array-work-without-unwind.md) | $filter, $map and $reduce instead of exploding documents and putting them back. |
| 16 | [Reading explain() without reading all of it](./docs/16-reading-explain.md) | The four numbers in explain() that matter, and the one everyone reads instead. |

### Advanced

| # | Recipe | What it teaches |
|---|---|---|
| 07 | [Joining less: $lookup with a sub-pipeline](./docs/07-lookup-with-a-pipeline.md) | Filter and aggregate inside the join with a correlated sub-pipeline. |
| 10 | [A conversion funnel from raw events](./docs/10-conversion-funnel.md) | Collapse events to sessions before counting, or the funnel lies. |
| 11 | [Cohort retention without a reporting pipeline](./docs/11-cohort-retention.md) | Cohort retention with $dateDiff, a correlated join, and the right denominator. |
| 15 | [Walking a hierarchy in one query](./docs/15-hierarchies-with-graphlookup.md) | $graphLookup walks a parent pointer recursively — with a depth bound. |

<!-- RECIPES:END -->

---

## The dataset

Seven collections, generated from a fixed seed, so every run produces byte-identical documents:

| Collection | Documents | What it is for |
|---|---|---|
| `orders` | 2,000 | Line items, statuses, channels — the workhorse |
| `customers` | 200 | Tiers, countries, signup dates for cohorts |
| `products` | 40 | Categories and prices, in integer cents |
| `events` | ~3,000 | Session funnels: view → cart → checkout → purchase |
| `requests` | 5,000 | Long-tailed latencies, for percentiles |
| `employees` | 12 | An org chart, for `$graphLookup` |
| `contacts` | 6 | Deliberately duplicated, for deduplication |

Determinism is the point. It is what lets a recipe's test assert `revenue === 48250` instead of
`revenue > 0` — and only the first of those fails when someone breaks the pipeline.

Money is stored as **integer cents** throughout. A cookbook that models money as a float teaches
the wrong lesson on page one.

---

## A note on the two engines

| | `mingo` (default) | `mongo` (`MONGO_URL` set) |
|---|---|---|
| Setup | none | Docker or a server |
| Pipeline behaviour | close | authoritative |
| Indexes, `explain()` | not available | yes |
| Numeric fidelity | good, with exceptions | authoritative |

mingo is an independent reimplementation, not a mock, and it is genuinely useful for learning the
*shape* of a pipeline. It is not the server, and this repository does not pretend otherwise — two
recipes have documented divergences where mingo is simply wrong:

- **[Recipe 02](./docs/02-filter-before-you-group.md)** — mingo's `$round` computes the fractional
  part with `.toFixed(1)`, so a value of `55839.46` rounds *up* to `55840`. Any fraction in
  `[0.45, 0.55)` with an odd integer part is affected.
- **[Recipe 09](./docs/09-percentiles-not-averages.md)** — mingo's `$percentile` is far off on
  skewed data: it reports a p50 of 24ms where the true value is ~58ms.

Both are declared in the recipe source, both are skipped loudly by the test suite rather than
quietly passing, and both are correct under `ENGINE=mongo`. **Trust `mongo`. Use `mingo` to
explore.**

---

## Running the tests

```sh
npm test                        # against mingo — no setup
MONGO_URL=mongodb://127.0.0.1:27017 npm test    # against a real server
```

Each recipe's assertions live in the recipe file next to its pipeline, because a pipeline and the
proof it is correct belong together — reading one against the other teaches more than either does
alone.

Most checks recompute the answer in plain JavaScript from the same fixture and compare the two. That
is the assertion worth writing: `returns 5 rows` survives almost any bad edit, and `matches an
independent count of the same thing` does not.

---

## Docs are generated

The files in `docs/` are produced from the recipe sources by `npm run docs`, sample output included.
CI fails if they are stale.

A cookbook whose prose has drifted from its code is worse than one with no prose at all, because the
reader cannot tell which half is lying. Generating them removes the possibility. Edit
`recipes/*.js`, never `docs/*.md`.

---

## What this does not cover

- **Atlas-only stages** — `$search`, `$vectorSearch`, `$searchMeta`. They need Atlas, so they cannot
  be run from a clone of this repository, and a recipe you cannot run is a blog post.
- **Writing stages** — `$merge` and `$out` are mentioned where relevant but never executed. Every
  recipe here is safe to run against a copy of your own data.
- **Sharding.** Pipeline behaviour on a sharded cluster differs in ways worth a repository of its
  own.
- **Schema design.** The dataset models a few things deliberately (integer money, dates as dates),
  but this is a cookbook about querying, not modelling.

---

## Contributing

New recipes are welcome, especially ones drawn from something that actually bit you in production.
A recipe needs a pipeline, an index rationale, an anti-pattern, and a `check` that recomputes the
answer independently. See [CONTRIBUTING.md](./CONTRIBUTING.md).

---

## Support this project

Free, MIT-licensed, and maintained in spare time. If it saved you an afternoon:

**[❤️ Sponsor](https://github.com/sponsors/milonpatowary)** · **[☕ Ko-fi](https://ko-fi.com/milonpatowary)** · [crypto and other ways](./DONATE.md)

Never expected, and never a condition of support — issues and PRs get the same attention from
everyone.

I also take on [retained development and platform ownership work](https://zexabit.com) for teams
building on MongoDB.

---

## License

MIT © [Milon Patowary](https://github.com/milonpatowary)

[mingo]: https://github.com/kofrasa/mingo
