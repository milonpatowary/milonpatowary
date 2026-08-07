# Filter before you group

`02-filter-before-you-group` · **beginner** · `performance` `indexes` `grouping`

> Generated from `recipes/02-filter-before-you-group.js`. Edit that file, then run `npm run docs`.

The single highest-value habit in aggregation: **put `$match` first, and make an
index serve it.**

Only a `$match` (or `$sort`) at the very front of a pipeline can use an index.
Once any other stage runs, the documents flowing through are no longer the
documents on disk, and the query planner has nothing left to seek with. A
`$match` in the middle is a filter over a stream; a `$match` at the front is an
index seek.

The same query, with the same result, can differ by orders of magnitude on that
detail alone.

## Run it

```sh
npm start 02-filter-before-you-group
```

## The pipeline

```js
db.orders.aggregate(
[
  {
    $match: {
      status: "paid",
      placedAt: {
        $gte: ISODate("2025-04-01T00:00:00.000Z"),
        $lt: ISODate("2025-07-01T00:00:00.000Z")
      }
    }
  },
  {
    $group: {
      _id: "$channel",
      orders: {
        $sum: 1
      },
      revenueCents: {
        $sum: "$totalCents"
      },
      averageOrderCents: {
        $avg: "$totalCents"
      }
    }
  },
  {
    $set: {
      averageOrderCents: {
        $round: [
          "$averageOrderCents",
          0
        ]
      }
    }
  },
  {
    $sort: {
      revenueCents: -1
    }
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$match` | First, so it can use an index. Both predicates are in one stage — splitting them into two $match stages would leave the second one un-indexed. |
| `$group` | Runs over the surviving documents only. On this dataset that is roughly a quarter of the collection. |
| `$set` | Rounds the average after it has been computed. |
| `$sort` | Sorts three grouped rows, not the collection. |

## Sample output

3 document(s). Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    _id: "web",
    orders: 446,
    revenueCents: 24904400,
    averageOrderCents: 55840
  },
  {
    _id: "mobile",
    orders: 293,
    revenueCents: 15915100,
    averageOrderCents: 54318
  },
  {
    _id: "api",
    orders: 89,
    revenueCents: 4236000,
    averageOrderCents: 47596
  }
]
```

## Indexes

```js
db.orders.createIndex({"status":1,"placedAt":1})
```

Equality first, then range — the "ESR" rule (Equality, Sort, Range).

`status` is an equality match, so it goes first and narrows the index scan to a
contiguous span. `placedAt` is a range, so it goes last, where it can be walked
in order. Reverse them and the index still gets used, but the server scans every
order in the date range and discards the non-paid ones instead of never reading
them at all.

## Anti-pattern: Grouping first, filtering after

```js
[
  { $group: { _id: { channel: "$channel", status: "$status" },
              revenueCents: { $sum: "$totalCents" } } },
  { $match: { "_id.status": "paid" } }        // too late to use an index
]
```

This reads and groups **every order in the collection**, then throws most of the
result away. The `$match` cannot use an index because `$group` has already
replaced the documents with synthesised ones.

It is easy to write this by accident when a filter is added to an existing
pipeline: appending a `$match` is the smallest diff, and it is the wrong one.
When you add a filter, move it as far forward as it can correctly go.

Verify rather than assume — run `explain("executionStats")` and compare
`totalDocsExamined` against `nReturned`. If the first is far larger than the
second, the server is reading documents to throw them away. See recipe 16.

---

**Aside: `$round` is not `Math.round`.**

`$round` rounds a value that sits exactly halfway to the nearest **even**
number, which is the IEEE 754 default and the convention most financial systems
specify — rounding every half upwards biases a large set of values upwards.

| value | `$round` | `Math.round` |
|---|---|---|
| 0.5 | 0 | 1 |
| 1.5 | 2 | 2 |
| 2.5 | **2** | **3** |

They agree on nearly every input, which is what makes this worth knowing: a
test that predicts `$round` output with `Math.round` passes until one row lands
exactly on a half. This recipe's own test was written that way first, and this
dataset was the thing that caught it.

## Engine note: mingo

mingo's `$round` disagrees with the server on this data.

Its implementation computes the fractional part as
`parseFloat((num - Math.trunc(num)).toFixed(precision + 1))`. At precision 0
that is `.toFixed(1)`, so a fraction of 0.4619 becomes 0.5 — and the
round-half-to-even branch then rounds *up* because the integer part is odd.
This channel's average is 55839.46, which mingo returns as 55840.

Any value whose fraction falls in [0.45, 0.55) with an odd integer part is
affected. The pipeline is correct and the expected value in `check` is correct;
only the mingo run is wrong, so its assertions are skipped and the recipe is
verified under `ENGINE=mongo`.

## See also

- [16-reading-explain](./16-reading-explain.md)
- [03-revenue-by-day](./03-revenue-by-day.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
