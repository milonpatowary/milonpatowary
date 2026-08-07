# A whole dashboard in one round trip

`08-one-round-trip-dashboard` · **intermediate** · `facet` `reporting`

> Generated from `recipes/08-one-round-trip-dashboard.js`. Edit that file, then run `npm run docs`.

A dashboard usually needs six unrelated numbers over the same set of documents:
a headline total, a breakdown by channel, a top-ten list, a histogram.

The obvious implementation is six queries. `$facet` runs them as six
sub-pipelines over **one** shared input, in one round trip, against one
consistent snapshot of the data — so the totals cannot disagree with the
breakdown because something changed between queries.

## Run it

```sh
npm start 08-one-round-trip-dashboard
```

## The pipeline

```js
db.orders.aggregate(
[
  {
    $match: {
      status: "paid",
      placedAt: {
        $gte: ISODate("2025-03-01T00:00:00.000Z"),
        $lt: ISODate("2025-04-01T00:00:00.000Z")
      }
    }
  },
  {
    $facet: {
      headline: [
        {
          $group: {
            _id: null,
            orders: {
              $sum: 1
            },
            revenueCents: {
              $sum: "$totalCents"
            },
            customers: {
              $addToSet: "$customerId"
            }
          }
        },
        {
          $project: {
            _id: 0,
            orders: 1,
            revenueCents: 1,
            customers: {
              $size: "$customers"
            }
          }
        }
      ],
      byChannel: [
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
            revenueCents: -1,
            _id: 1
          }
        }
      ],
      topOrders: [
        {
          $sort: {
            totalCents: -1,
            _id: 1
          }
        },
        {
          $limit: 5
        },
        {
          $project: {
            _id: 1,
            totalCents: 1,
            channel: 1
          }
        }
      ],
      orderSizeHistogram: [
        {
          $bucket: {
            groupBy: "$totalCents",
            boundaries: [
              0,
              5000,
              20000,
              50000,
              100000
            ],
            default: "100000+",
            output: {
              count: {
                $sum: 1
              },
              revenueCents: {
                $sum: "$totalCents"
              }
            }
          }
        }
      ]
    }
  },
  {
    $set: {
      headline: {
        $first: "$headline"
      }
    }
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$match` | Shared by every branch. Work done before $facet happens once; work inside it happens per branch. |
| `$facet` | Four independent sub-pipelines over the same input documents. |
| `$bucket` | A histogram with explicit boundaries. `default` catches everything above the last boundary — without it, an out-of-range value is an error. |
| `$set` | $first unwraps the single-row headline facet, since every facet returns an array. |

## Sample output

1 document(s). Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    headline: {
      customers: 136,
      orders: 263,
      revenueCents: 15621300
    },
    byChannel: [
      {
        _id: "web",
        orders: 138,
        revenueCents: 8125500
      },
      {
        _id: "mobile",
        orders: 101,
        revenueCents: 5692800
      },
      {
        _id: "api",
        orders: 24,
        revenueCents: 1803000
      }
    ],
    topOrders: [
      {
        _id: "o01609",
        channel: "web",
        totalCents: 287500
      },
      {
        _id: "o01131",
        channel: "web",
        totalCents: 260300
      },
      {
        _id: "o01901",
        channel: "web",
        totalCents: 253000
      },
      {
        _id: "o00792",
        channel: "web",
        totalCents: 248100
      },
      {
        _id: "o00969",
        channel: "api",
        totalCents: 236600
      }
    ],
    orderSizeHistogram: [
      {
        count: 8,
        revenueCents: 15800,
        _id: 0
      },
      {
        count: 43,
        revenueCents: 600700,
        _id: 5000
      },
      {
        count: 96,
        revenueCents: 3299500,
        _id: 20000
      },
      {
        count: 73,
        revenueCents: 5167800,
        _id: 50000
      },
      {
        count: 43,
        revenueCents: 6537500,
        _id: "100000+"
      }
    ]
  }
]
```

## Indexes

```js
db.orders.createIndex({"status":1,"placedAt":1})
```

Serves the shared `$match`. This is the only stage an index can help with — once
`$facet` starts, every branch works from the same in-memory stream.

That is also the stage to keep an eye on. `$facet` buffers its input, and each
branch is subject to the 100 MB per-stage memory limit. Narrow the input first.

## Anti-pattern: Using $facet to paginate and count

```js
{ $facet: {
    rows:  [ { $skip: 200 }, { $limit: 20 } ],
    total: [ { $count: "n" } ]
} }
```

This is the most-copied `$facet` snippet on the internet and it is usually the
wrong tool.

`$facet` cannot use an index for either branch, so the `total` branch counts by
streaming every matching document through the stage. A plain
`countDocuments()` can often answer from an index alone, without touching the
documents at all — and it can run concurrently with the page query.

The `$skip` is its own problem; see recipe 12.

Use `$facet` when the branches genuinely share expensive upstream work and you
need them consistent with each other. Do not use it as a way to bundle two
unrelated queries into one call.

## See also

- [12-pagination-that-scales](./12-pagination-that-scales.md)
- [02-filter-before-you-group](./02-filter-before-you-group.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
