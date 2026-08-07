# $lookup, and the index you must not forget

`06-lookup-basics` · **intermediate** · `joins`

> Generated from `recipes/06-lookup-basics.js`. Edit that file, then run `npm run docs`.

`$lookup` joins another collection. The mechanics are simple; the failure mode
is not.

For **every** document arriving at the stage, the server runs a query against the
foreign collection. Without an index on the foreign field, that is one collection
scan per input document. A join that is instant against 100 orders and unusable
against 100,000 is almost always this.

The other half of the recipe is remembering that `$lookup` always produces an
**array**, even when you know there is at most one match.

## Run it

```sh
npm start 06-lookup-basics
```

## The pipeline

```js
db.orders.aggregate(
[
  {
    $match: {
      status: "paid",
      totalCents: {
        $gte: 80000
      }
    }
  },
  {
    $lookup: {
      from: "customers",
      localField: "customerId",
      foreignField: "_id",
      as: "customer"
    }
  },
  {
    $unwind: {
      path: "$customer",
      preserveNullAndEmptyArrays: true
    }
  },
  {
    $project: {
      _id: 1,
      placedAt: 1,
      totalCents: 1,
      customerName: {
        $ifNull: [
          "$customer.name",
          "(deleted customer)"
        ]
      },
      country: {
        $ifNull: [
          "$customer.country",
          null
        ]
      },
      tier: {
        $ifNull: [
          "$customer.tier",
          null
        ]
      }
    }
  },
  {
    $sort: {
      totalCents: -1,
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
| `$match` | Cut the input down *before* the join. Every document that reaches $lookup costs a foreign query, so this stage directly controls the cost of the next one. |
| `$lookup` | Joins customers on _id. Produces an array field named by `as`. |
| `$unwind` | Flattens the single-element array. preserveNullAndEmptyArrays keeps orders whose customer is missing. |
| `$project` | Selects the few fields wanted and names the orphan case explicitly. |

## Sample output

10 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    _id: "o01071",
    country: "GB",
    customerName: "Customer 0157",
    placedAt: ISODate("2025-01-26T10:47:14.000Z"),
    tier: "free",
    totalCents: 346900
  },
  {
    _id: "o00311",
    country: "DE",
    customerName: "Customer 0057",
    placedAt: ISODate("2025-02-27T01:42:12.000Z"),
    tier: "free",
    totalCents: 309200
  },
  {
    _id: "o01637",
    country: "US",
    customerName: "Customer 0096",
    placedAt: ISODate("2025-01-19T06:19:27.000Z"),
    tier: "pro",
    totalCents: 302200
  },
  {
    _id: "o00370",
    country: "GB",
    customerName: "Customer 0195",
    placedAt: ISODate("2025-05-24T00:26:23.000Z"),
    tier: "free",
    totalCents: 290700
  }
]
```

## Indexes

```js
db.orders.createIndex({"status":1,"totalCents":-1})
```

Serves the opening $match and its range.

```js
db.customers.createIndex({"_id":1})
```

Already there — `_id` is indexed automatically. That is precisely why joining on
`_id` is fast and why joining on anything else needs a deliberate index.

If this joined on `customers.email`, an index on `email` would be **mandatory**,
not an optimisation. Check the foreign field every time you write a `$lookup`.

## Anti-pattern: Joining first and filtering after

```js
[
  { $lookup: { from: "customers", localField: "customerId",
               foreignField: "_id", as: "customer" } },
  { $unwind: "$customer" },
  { $match: { status: "paid", totalCents: { $gte: 80000 } } }   // after the join
]
```

Same result, wildly more work: this joins **every order in the collection** and
then discards the ones it did not want. The `$match` also cannot use an index
any more, because `$lookup` has already reshaped the documents.

The rule is the same one as recipe 02, with more at stake — here each surplus
document costs a whole extra query.

Note also the bare `$unwind: "$customer"`. That form defaults
`preserveNullAndEmptyArrays` to false, so any order whose customer row is
missing vanishes. If you meant an inner join, write it deliberately; if you did
not, this is a silent data-loss bug that only appears once something gets
deleted in production.

## See also

- [07-lookup-with-a-pipeline](./07-lookup-with-a-pipeline.md)
- [02-filter-before-you-group](./02-filter-before-you-group.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
