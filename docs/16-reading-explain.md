# Reading explain() without reading all of it

`16-reading-explain` · **intermediate** · `performance` `indexes` `explain`

> Generated from `recipes/16-reading-explain.js`. Edit that file, then run `npm run docs`.

`explain("executionStats")` returns several hundred lines of nested JSON, and
almost all of it is noise for the question you actually have: *is this query
using an index, and is it reading more than it returns?*

Four numbers answer that. This recipe is the pipeline; the value is in knowing
where to look.

## Run it

```sh
npm start 16-reading-explain
```

## The pipeline

```js
db.orders.aggregate(
[
  {
    $match: {
      status: "paid",
      placedAt: {
        $gte: ISODate("2025-02-01T00:00:00.000Z"),
        $lt: ISODate("2025-03-01T00:00:00.000Z")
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
| `Run it` | db.orders.aggregate(pipeline).explain("executionStats") |
| `stage / inputStage.stage` | IXSCAN means an index was used. COLLSCAN means every document was read. This is the first thing to look at, and often the last. |
| `nReturned vs totalDocsExamined` | The ratio you care about. Equal is ideal. Ten times larger means the server read ten documents for every one it kept. |
| `totalKeysExamined` | Index entries scanned. Much larger than nReturned means the index is being used but is not selective — usually the wrong key order. |
| `executionTimeMillis` | Read it last. It varies with cache state; the document counts do not. |

## Sample output

> This recipe needs ENGINE=mongo; no sample output was generated.

## Indexes

```js
db.orders.createIndex({"status":1,"placedAt":1})
```

Equality, then range. With this index in place the `$match` becomes an IXSCAN
over a contiguous span and `totalDocsExamined` drops to roughly `nReturned`.

Try it both ways. `db.orders.dropIndexes()`, explain, then create the index and
explain again — the difference in `totalDocsExamined` is the entire lesson, and
seeing it on your own data is worth more than reading about it.

## Anti-pattern: Trusting executionTimeMillis

```js
// run twice, get two different answers
executionTimeMillis: 143   // cold cache
executionTimeMillis: 11    // warm cache, same query, same plan
```

Timing is the number everyone reads first and the least stable thing in the
output. It reflects cache state, concurrent load, and what the machine was doing
a second ago. A query can look fine in staging purely because the whole
collection fits in RAM there.

`totalDocsExamined` and `nReturned` are properties of the *plan*. They do not
move between runs, they do not depend on hardware, and they are what will still
be true when the collection is a hundred times larger.

Two more things worth knowing:

- **`explain()` does not always execute the pipeline.** With `"queryPlanner"`
  verbosity nothing runs, so there are no execution stats at all. Ask for
  `"executionStats"` when you want the counts.
- **Look at the `$group` stage too.** If it reports `usedDisk: true`, the stage
  exceeded its 100 MB budget and spilled. That is a correctness-adjacent
  performance cliff, and it will not show up in a small test dataset.

## See also

- [02-filter-before-you-group](./02-filter-before-you-group.md)
- [12-pagination-that-scales](./12-pagination-that-scales.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
