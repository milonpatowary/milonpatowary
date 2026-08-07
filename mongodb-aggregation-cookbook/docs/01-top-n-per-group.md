# The top N in every group

`01-top-n-per-group` · **beginner** · `grouping` `sorting` `arrays` · MongoDB 5.2+

> Generated from `recipes/01-top-n-per-group.js`. Edit that file, then run `npm run docs`.

"The three best-selling products in each category" is the shape of question that
sends people back to the application layer — fetch everything, group it in
JavaScript, sort each bucket. It is one pipeline.

The trick is that it takes **two** `$group` stages. The first collapses order
line items down to one document per product. The second collapses those into one
document per category, keeping only the best few.

## Run it

```sh
npm start 01-top-n-per-group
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
    $unwind: "$items"
  },
  {
    $group: {
      _id: {
        category: "$items.category",
        productId: "$items.productId"
      },
      unitsSold: {
        $sum: "$items.quantity"
      },
      revenueCents: {
        $sum: {
          $multiply: [
            "$items.quantity",
            "$items.unitPriceCents"
          ]
        }
      }
    }
  },
  {
    $group: {
      _id: "$_id.category",
      topProducts: {
        $topN: {
          n: 3,
          sortBy: {
            unitsSold: -1,
            _id.productId: 1
          },
          output: {
            productId: "$_id.productId",
            unitsSold: "$unitsSold",
            revenueCents: "$revenueCents"
          }
        }
      },
      categoryUnits: {
        $sum: "$unitsSold"
      }
    }
  },
  {
    $sort: {
      _id: 1
    }
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$match` | Drop non-sales before doing any work. With an index on status this never touches the other documents. |
| `$unwind` | Each order holds an array of line items. Unwinding gives one document per item so products can be totalled independently. |
| `$group (1)` | Totals per (category, product). The compound _id is how you group by more than one field. |
| `$group (2)` | $topN keeps only the best three per category. It sorts within the group, so the server never has to sort every product globally. |
| `$sort` | Group output order is not defined. If you want a stable order, ask for it. |

## Sample output

5 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    _id: "audio",
    topProducts: [
      {
        productId: "p038",
        unitsSold: 123,
        revenueCents: 3505500
      },
      {
        productId: "p033",
        unitsSold: 120,
        revenueCents: 1872000
      },
      {
        productId: "p018",
        unitsSold: 111,
        revenueCents: 4206900
      }
    ],
    categoryUnits: 846
  },
  {
    _id: "cables",
    topProducts: [
      {
        productId: "p015",
        unitsSold: 117,
        revenueCents: 3077100
      },
      {
        productId: "p005",
        unitsSold: 116,
        revenueCents: 4292000
      },
      {
        productId: "p025",
        unitsSold: 104,
        revenueCents: 3754400
      }
    ],
    categoryUnits: 816
  },
  {
    _id: "keyboards",
    topProducts: [
      {
        productId: "p011",
        unitsSold: 112,
        revenueCents: 4121600
      },
      {
        productId: "p021",
        unitsSold: 96,
        revenueCents: 3628800
      },
      {
        productId: "p006",
        unitsSold: 95,
        revenueCents: 1662500
      }
    ],
    categoryUnits: 722
  },
  {
    _id: "monitors",
    topProducts: [
      {
        productId: "p012",
        unitsSold: 109,
        revenueCents: 697600
      },
      {
        productId: "p017",
        unitsSold: 109,
        revenueCents: 4207400
      },
      {
        productId: "p007",
        unitsSold: 100,
        revenueCents: 1380000
      }
    ],
    categoryUnits: 754
  }
]
```

## Indexes

```js
db.orders.createIndex({"status":1})
```

Lets the opening $match seek instead of scanning. Everything after it is unavoidable work on the surviving documents.

## Anti-pattern: Sorting everything, then slicing

```js
[
  { $unwind: "$items" },
  { $group: { _id: { category: "$items.category", productId: "$items.productId" },
              unitsSold: { $sum: "$items.quantity" } } },
  { $sort: { unitsSold: -1 } },                       // sorts every product, globally
  { $group: { _id: "$_id.category",
              topProducts: { $push: "$$ROOT" } } },   // buffers every product per category
  { $project: { topProducts: { $slice: ["$topProducts", 3] } } }
]
```

This is the version most people write first, and it works — until it does not.

`$sort` before `$group` orders *every* product across *every* category to find
three per category. Worse, `$push: "$$ROOT"` accumulates every product document
into an array in memory, and only then throws almost all of it away. A group
whose accumulated array exceeds 100 MB fails outright with
`QueryExceededMemoryLimitNoDiskUseAllowed`.

`$topN` does the same job with a bounded buffer of n per group.

The `$match` is missing too — this counts refunded orders as sales.

## See also

- [02-filter-before-you-group](./02-filter-before-you-group.md)
- [14-array-work-without-unwind](./14-array-work-without-unwind.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
