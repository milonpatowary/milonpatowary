# Joining less: $lookup with a sub-pipeline

`07-lookup-with-a-pipeline` · **advanced** · `joins` `performance` · MongoDB 5.0+

> Generated from `recipes/07-lookup-with-a-pipeline.js`. Edit that file, then run `npm run docs`.

The `localField`/`foreignField` form of `$lookup` pulls **whole matching
documents** into an array on every input document. For a one-to-many join —
a customer and their orders — that array can be enormous, and the 16 MB document
limit is a real ceiling, not a theoretical one.

The sub-pipeline form lets you filter, project and aggregate *inside* the join,
so only what you need crosses over. Instead of joining 400 orders and counting
them afterwards, you join a single document containing the count.

## Run it

```sh
npm start 07-lookup-with-a-pipeline
```

## The pipeline

```js
db.customers.aggregate(
[
  {
    $match: {
      tier: "enterprise"
    }
  },
  {
    $lookup: {
      from: "orders",
      let: {
        customer: "$_id"
      },
      pipeline: [
        {
          $match: {
            $expr: {
              $and: [
                {
                  $eq: [
                    "$customerId",
                    "$$customer"
                  ]
                },
                {
                  $eq: [
                    "$status",
                    "paid"
                  ]
                },
                {
                  $gte: [
                    "$placedAt",
                    ISODate("2025-05-01T00:00:00.000Z")
                  ]
                }
              ]
            }
          }
        },
        {
          $group: {
            _id: null,
            orders: {
              $sum: 1
            },
            revenueCents: {
              $sum: "$totalCents"
            },
            lastOrderAt: {
              $max: "$placedAt"
            }
          }
        },
        {
          $project: {
            _id: 0
          }
        }
      ],
      as: "recent"
    }
  },
  {
    $set: {
      recent: {
        $ifNull: [
          {
            $first: "$recent"
          },
          {
            orders: 0,
            revenueCents: 0,
            lastOrderAt: null
          }
        ]
      }
    }
  },
  {
    $project: {
      _id: 1,
      name: 1,
      country: 1,
      recentOrders: "$recent.orders",
      recentRevenueCents: "$recent.revenueCents",
      lastOrderAt: "$recent.lastOrderAt"
    }
  },
  {
    $sort: {
      recentRevenueCents: -1,
      _id: 1
    }
  },
  {
    $limit: 10
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$match` | Only enterprise customers reach the join, so only they cost a foreign query. |
| `$lookup.let` | Binds the outer _id to $$customer for the sub-pipeline. |
| `$lookup.pipeline $match` | $expr is required to compare against a $$variable. Filtering here means unmatched orders never cross into the parent document. |
| `$lookup.pipeline $group` | Reduces potentially hundreds of orders to one summary document before it leaves the join. |
| `$set` | $first unwraps the 0-or-1 array; $ifNull supplies zeros for customers with no recent orders. |

## Sample output

10 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    _id: "c0135",
    country: "DE",
    lastOrderAt: ISODate("2025-06-17T02:36:29.000Z"),
    name: "Customer 0135",
    recentOrders: 6,
    recentRevenueCents: 416600
  },
  {
    _id: "c0020",
    country: "DE",
    lastOrderAt: ISODate("2025-06-26T00:01:49.000Z"),
    name: "Customer 0020",
    recentOrders: 7,
    recentRevenueCents: 351700
  },
  {
    _id: "c0030",
    country: "IN",
    lastOrderAt: ISODate("2025-06-21T03:00:59.000Z"),
    name: "Customer 0030",
    recentOrders: 5,
    recentRevenueCents: 276100
  },
  {
    _id: "c0047",
    country: "DE",
    lastOrderAt: ISODate("2025-06-21T00:48:39.000Z"),
    name: "Customer 0047",
    recentOrders: 4,
    recentRevenueCents: 254800
  }
]
```

## Indexes

```js
db.orders.createIndex({"customerId":1,"status":1,"placedAt":1})
```

This is the index the sub-pipeline lives or dies by. Equality on `customerId`
and `status`, then the `placedAt` range — ESR again.

A correlated `$lookup` runs its sub-pipeline once per input document. Fifty
enterprise customers means fifty executions; without this index each one scans
every order in the collection.

```js
db.customers.createIndex({"tier":1})
```

Serves the opening $match.

## Anti-pattern: Joining everything, then counting

```js
[
  { $match: { tier: "enterprise" } },
  { $lookup: { from: "orders", localField: "_id",
               foreignField: "customerId", as: "orders" } },
  { $set: { recentOrders: { $size: { $filter: {
      input: "$orders",
      cond: { $and: [ { $eq: ["$$this.status", "paid"] },
                      { $gte: ["$$this.placedAt", SINCE] } ] }
  } } } } }
]
```

Every order a customer has ever placed is copied into an array on that customer's
document, and *then* filtered down to the handful that mattered.

- **It can fail outright.** The joined document must fit in 16 MB. A customer
  with a long history will breach that, and the error arrives in production
  rather than in testing, because your test fixtures have five orders per
  customer and your best customer has nine thousand.
- **It moves data for nothing.** Whole order documents cross the join so that
  `$size` can count them.

Filter inside the join. The sub-pipeline form exists for exactly this.

## See also

- [06-lookup-basics](./06-lookup-basics.md)
- [14-array-work-without-unwind](./14-array-work-without-unwind.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
