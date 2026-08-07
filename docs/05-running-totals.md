# Running totals and moving averages

`05-running-totals` · **intermediate** · `time-series` `windows` · MongoDB 5.0+

> Generated from `recipes/05-running-totals.js`. Edit that file, then run `npm run docs`.

Cumulative revenue, a seven-day moving average, "how does today compare with
yesterday" — all three are window functions, and before MongoDB 5.0 all three
meant pulling the series into the application.

`$setWindowFields` computes a value for each document from a *window* of the
documents around it, without collapsing them the way `$group` does. Every row
survives; each one just gains a field that knows about its neighbours.

## Run it

```sh
npm start 05-running-totals
```

## The pipeline

```js
db.orders.aggregate(
[
  {
    $match: {
      status: "paid",
      placedAt: {
        $gte: ISODate("2025-01-01T00:00:00.000Z"),
        $lt: ISODate("2025-02-01T00:00:00.000Z")
      }
    }
  },
  {
    $group: {
      _id: {
        $dateTrunc: {
          date: "$placedAt",
          unit: "day",
          timezone: "Etc/UTC"
        }
      },
      revenueCents: {
        $sum: "$totalCents"
      }
    }
  },
  {
    $project: {
      _id: 0,
      day: "$_id",
      revenueCents: 1
    }
  },
  {
    $sort: {
      day: 1
    }
  },
  {
    $densify: {
      field: "day",
      range: {
        step: 1,
        unit: "day",
        bounds: "full"
      }
    }
  },
  {
    $fill: {
      sortBy: {
        day: 1
      },
      output: {
        revenueCents: {
          value: 0
        }
      }
    }
  },
  {
    $setWindowFields: {
      sortBy: {
        day: 1
      },
      output: {
        cumulativeCents: {
          $sum: "$revenueCents",
          window: {
            documents: [
              "unbounded",
              "current"
            ]
          }
        },
        sevenDayAvgCents: {
          $avg: "$revenueCents",
          window: {
            documents: [
              -6,
              "current"
            ]
          }
        },
        previousDayCents: {
          $shift: {
            output: "$revenueCents",
            by: -1,
            default: 0
          }
        }
      }
    }
  },
  {
    $set: {
      sevenDayAvgCents: {
        $round: [
          "$sevenDayAvgCents",
          0
        ]
      },
      changeVsPreviousCents: {
        $subtract: [
          "$revenueCents",
          "$previousDayCents"
        ]
      }
    }
  },
  {
    $sort: {
      day: 1
    }
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$group / $project` | Daily revenue, as in recipe 03. |
| `$densify / $fill` | Guarantees one document per calendar day, so a document-counted window is also a day-counted window. |
| `$setWindowFields` | Three windows over the same sorted series: cumulative from the start, a trailing seven, and the single previous row. |
| `$set` | Rounds the average and derives the day-over-day change. |

## Sample output

31 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    day: ISODate("2025-01-01T00:00:00.000Z"),
    revenueCents: 284800,
    cumulativeCents: 284800,
    sevenDayAvgCents: 284800,
    previousDayCents: 0,
    changeVsPreviousCents: 284800
  },
  {
    day: ISODate("2025-01-02T00:00:00.000Z"),
    revenueCents: 339400,
    cumulativeCents: 624200,
    sevenDayAvgCents: 312100,
    previousDayCents: 284800,
    changeVsPreviousCents: 54600
  },
  {
    day: ISODate("2025-01-03T00:00:00.000Z"),
    revenueCents: 475000,
    cumulativeCents: 1099200,
    sevenDayAvgCents: 366400,
    previousDayCents: 339400,
    changeVsPreviousCents: 135600
  },
  {
    day: ISODate("2025-01-04T00:00:00.000Z"),
    revenueCents: 413700,
    cumulativeCents: 1512900,
    sevenDayAvgCents: 378225,
    previousDayCents: 475000,
    changeVsPreviousCents: -61300
  }
]
```

## Indexes

```js
db.orders.createIndex({"status":1,"placedAt":1})
```

Serves the opening $match. Window stages operate on the grouped series, so no index applies.

## Anti-pattern: A range window when you meant a document window

```js
window: { range: [-6, "current"], unit: "day" }   // 7 days of *time*
window: { documents: [-6, "current"] }            // 7 *documents*
```

Both are correct; they answer different questions, and picking the wrong one
produces a plausible number that is quietly wrong.

- `documents` counts **rows**. Seven rows is seven days *only if* every day has
  a row — which is exactly why this recipe densifies first.
- `range` counts **values of the sort field**. With `unit: "day"` it spans seven
  calendar days regardless of how many documents fall inside, so it is correct
  on a sparse series without densifying.

If you are not densifying, use `range`. If you have densified, either works and
`documents` is cheaper.

The off-by-one is worth stating too: `[-6, "current"]` is seven documents.
`[-7, "current"]` is eight.

## See also

- [04-fill-the-gaps](./04-fill-the-gaps.md)
- [03-revenue-by-day](./03-revenue-by-day.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
