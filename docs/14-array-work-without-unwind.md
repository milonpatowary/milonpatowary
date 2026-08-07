# Array work without $unwind

`14-array-work-without-unwind` · **intermediate** · `arrays` `performance`

> Generated from `recipes/14-array-work-without-unwind.js`. Edit that file, then run `npm run docs`.

`$unwind` followed by `$group` on `_id` is the most common shape in aggregation
pipelines, and often the most wasteful. It explodes each document into one per
array element, then painstakingly puts it back together — multiplying the
document count by the average array length in between.

When the answer is *per document* rather than *across documents*, the array
operators — `$filter`, `$map`, `$reduce`, `$sum` over an array — do it in place,
with no explosion and no reassembly.

## Run it

```sh
npm start 14-array-work-without-unwind
```

## The pipeline

```js
db.orders.aggregate(
[
  {
    $match: {
      status: "paid"
    }
  },
  {
    $set: {
      itemCount: {
        $sum: "$items.quantity"
      },
      distinctProducts: {
        $size: "$items"
      },
      audioItems: {
        $filter: {
          input: "$items",
          as: "item",
          cond: {
            $eq: [
              "$$item.category",
              "audio"
            ]
          }
        }
      },
      computedTotalCents: {
        $reduce: {
          input: "$items",
          initialValue: 0,
          in: {
            $add: [
              "$$value",
              {
                $multiply: [
                  "$$this.quantity",
                  "$$this.unitPriceCents"
                ]
              }
            ]
          }
        }
      },
      largestLineCents: {
        $max: {
          $map: {
            input: "$items",
            as: "item",
            in: {
              $multiply: [
                "$$item.quantity",
                "$$item.unitPriceCents"
              ]
            }
          }
        }
      }
    }
  },
  {
    $set: {
      audioSpendCents: {
        $reduce: {
          input: "$audioItems",
          initialValue: 0,
          in: {
            $add: [
              "$$value",
              {
                $multiply: [
                  "$$this.quantity",
                  "$$this.unitPriceCents"
                ]
              }
            ]
          }
        }
      },
      totalsAgree: {
        $eq: [
          "$computedTotalCents",
          "$totalCents"
        ]
      }
    }
  },
  {
    $match: {
      audioSpendCents: {
        $gt: 0
      }
    }
  },
  {
    $project: {
      _id: 1,
      itemCount: 1,
      distinctProducts: 1,
      totalCents: 1,
      computedTotalCents: 1,
      totalsAgree: 1,
      audioSpendCents: 1,
      largestLineCents: 1
    }
  },
  {
    $sort: {
      audioSpendCents: -1,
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
| `$sum: "$items.quantity"` | A field path into an array yields an array; $sum over it adds the elements. No $unwind. |
| `$filter` | Selects elements, keeping them nested. `cond` refers to each element as $$item — the `as` name you chose. |
| `$reduce` | A fold. $$value is the accumulator, $$this the current element. |
| `$map + $max` | $map computes a per-element value; $max collapses the resulting array. |

## Sample output

10 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    _id: "o01637",
    audioSpendCents: 266100,
    computedTotalCents: 302200,
    distinctProducts: 4,
    itemCount: 9,
    largestLineCents: 197000,
    totalCents: 302200,
    totalsAgree: true
  },
  {
    _id: "o01807",
    audioSpendCents: 228700,
    computedTotalCents: 228700,
    distinctProducts: 2,
    itemCount: 6,
    largestLineCents: 189500,
    totalCents: 228700,
    totalsAgree: true
  },
  {
    _id: "o00175",
    audioSpendCents: 197000,
    computedTotalCents: 197000,
    distinctProducts: 1,
    itemCount: 5,
    largestLineCents: 197000,
    totalCents: 197000,
    totalsAgree: true
  },
  {
    _id: "o00969",
    audioSpendCents: 197000,
    computedTotalCents: 236600,
    distinctProducts: 2,
    itemCount: 6,
    largestLineCents: 197000,
    totalCents: 236600,
    totalsAgree: true
  }
]
```

## Indexes

```js
db.orders.createIndex({"status":1})
```

Serves the opening `$match`. The array work is computed per document and cannot
be indexed.

If you filtered on the array *contents* — say `items.category: "audio"` — a
multikey index on `items.category` would help, and would let the server discard
non-matching orders before any of this ran.

## Anti-pattern: Unwinding and regrouping to compute a per-document value

```js
[
  { $match: { status: "paid" } },
  { $unwind: "$items" },
  { $group: {
      _id: "$_id",
      itemCount:  { $sum: "$items.quantity" },
      totalCents: { $sum: { $multiply: ["$items.quantity", "$items.unitPriceCents"] } },
      channel:    { $first: "$channel" },      // every other field must be carried
      placedAt:   { $first: "$placedAt" },     // through by hand, one at a time
      customerId: { $first: "$customerId" }
  } }
]
```

This produces the right answer and does far more work to get there.

- **It multiplies the document count.** 2,000 orders averaging 1.6 line items
  become 3,200 documents, then collapse back to 2,000. Every one of those is
  allocated and copied.
- **It loses every field you forget.** `$group` keeps only what you list, so each
  top-level field needs a `$first`. Add a field to the schema later and it
  silently vanishes from this pipeline.
- **It cannot be filtered per element.** Computing audio spend *and* total spend
  in the same pass needs two `$group` accumulators with `$cond` guards, where
  `$filter` just expresses it.

**`$unwind` is still the right tool** when you need to aggregate *across*
documents at element granularity — "total units sold per product across all
orders" genuinely needs one row per line item, which is exactly what recipe 01
does. The rule: unwind when the final grouping key comes from inside the array;
use array operators when the answer belongs to the document.

## See also

- [01-top-n-per-group](./01-top-n-per-group.md)
- [07-lookup-with-a-pipeline](./07-lookup-with-a-pipeline.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
