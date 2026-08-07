# Percentiles, because the average is lying to you

`09-percentiles-not-averages` · **intermediate** · `statistics` `performance` · MongoDB 7.0+

> Generated from `recipes/09-percentiles-not-averages.js`. Edit that file, then run `npm run docs`.

"Average response time: 96ms" is a comforting number and a useless one. It says
nothing about the 4% of requests taking two seconds, and those are the ones
people complain about.

MongoDB 7.0 added `$percentile` and `$median` as accumulators. Before that this
meant `$sort` plus `$arrayElemAt` on an array of every value — which works right
up until the array does not fit in memory.

Run this one and compare the `avgMs` column against `p99Ms`.

## Run it

```sh
npm start 09-percentiles-not-averages
```

## The pipeline

```js
db.requests.aggregate(
[
  {
    $match: {
      statusCode: {
        $lt: 500
      }
    }
  },
  {
    $group: {
      _id: "$route",
      requests: {
        $sum: 1
      },
      avgMs: {
        $avg: "$durationMs"
      },
      percentiles: {
        $percentile: {
          input: "$durationMs",
          p: [
            0.5,
            0.95,
            0.99
          ],
          method: "approximate"
        }
      },
      maxMs: {
        $max: "$durationMs"
      }
    }
  },
  {
    $project: {
      _id: 0,
      route: "$_id",
      requests: 1,
      avgMs: {
        $round: [
          "$avgMs",
          1
        ]
      },
      p50Ms: {
        $round: [
          {
            $arrayElemAt: [
              "$percentiles",
              0
            ]
          },
          1
        ]
      },
      p95Ms: {
        $round: [
          {
            $arrayElemAt: [
              "$percentiles",
              1
            ]
          },
          1
        ]
      },
      p99Ms: {
        $round: [
          {
            $arrayElemAt: [
              "$percentiles",
              2
            ]
          },
          1
        ]
      },
      maxMs: 1
    }
  },
  {
    $sort: {
      p99Ms: -1,
      route: 1
    }
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$match` | Server errors are excluded — a 500 that failed fast would flatter the latency numbers. |
| `$group` | $percentile returns an array in the same order as the `p` array you passed. |
| `$project` | $arrayElemAt pulls each percentile out by position. |
| `$sort` | Worst tail latency first, which is the order you want to read it in. |

## Sample output

5 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    avgMs: 211,
    maxMs: 8752,
    p50Ms: 24,
    p95Ms: 4132,
    p99Ms: 4132,
    requests: 982,
    route: "/api/search"
  },
  {
    avgMs: 310.4,
    maxMs: 8718,
    p50Ms: 24,
    p95Ms: 86,
    p99Ms: 97,
    requests: 948,
    route: "/api/auth"
  },
  {
    avgMs: 294.5,
    maxMs: 8866,
    p50Ms: 24,
    p95Ms: 85,
    p99Ms: 97,
    requests: 940,
    route: "/api/orders"
  },
  {
    avgMs: 277.6,
    maxMs: 8578,
    p50Ms: 24,
    p95Ms: 87,
    p99Ms: 96,
    requests: 1009,
    route: "/api/checkout"
  }
]
```

## Indexes

```js
db.requests.createIndex({"statusCode":1,"route":1})
```

Serves the $match. The percentile computation itself has to see every surviving value — no index avoids that.

## Anti-pattern: Sorting every value into an array to index into it

```js
[
  { $sort: { durationMs: 1 } },
  { $group: { _id: "$route", values: { $push: "$durationMs" } } },
  { $project: { p95: { $arrayElemAt: [
      "$values",
      { $floor: { $multiply: [ { $size: "$values" }, 0.95 ] } }
  ] } } }
]
```

This is how everyone did it before 7.0, and it still shows up in code today.

- **It can blow the memory limit.** `$push` accumulates every measurement into
  one array per group. A group with a few million requests exceeds the 100 MB
  per-stage limit and the pipeline fails.
- **The index arithmetic is subtly wrong.** `floor(n * 0.95)` is one of several
  competing definitions of a percentile, and it is off by one at small `n`. The
  built-in operator picks a defined method and documents it.

On `method: "approximate"`: it uses the t-digest algorithm, which is bounded in
memory and accurate at the tails — which is where you care. MongoDB 7.0 accepts
only `"approximate"`; if a future version offers an exact method, it will cost
memory proportional to the input, which is the thing this operator exists to
avoid.

## Engine note: mingo

mingo's `$percentile` is too approximate to assert against on this data.

On a uniform input of 1..100 it is close — [30, 53, 76, 94, 98] against a correct
[25, 50, 75, 95, 99]. On the long-tailed latency distribution in this dataset it
is not: it reports a p50 of 24ms where the true value is about 58ms, and for
`/api/search` it returns the same number for p95 and p99.

Skewed distributions are exactly the case percentiles exist for, so the numbers
this recipe produces under mingo should not be read as results. Run it with
`ENGINE=mongo` — the server's t-digest implementation is accurate at the tails,
which is the whole point of the operator.

The pipeline itself is unaffected; only the values differ.

## See also

- [08-one-round-trip-dashboard](./08-one-round-trip-dashboard.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
