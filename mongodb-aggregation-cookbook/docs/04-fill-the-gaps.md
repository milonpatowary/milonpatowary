# Days with no data still need a row

`04-fill-the-gaps` · **intermediate** · `dates` `time-series` · MongoDB 5.1+

> Generated from `recipes/04-fill-the-gaps.js`. Edit that file, then run `npm run docs`.

`$group` can only produce a bucket for data that exists. A day with no orders
produces no row — so the chart drawn from it silently connects Tuesday to
Thursday, and the seven-day average computed from it divides by six.

`$densify` invents the missing documents. `$fill` gives them values.

This is the pair that removes the "generate a date range in the application and
left-join it" step that most reporting code still carries around.

## Run it

```sh
npm start 04-fill-the-gaps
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
        $lt: ISODate("2025-01-15T00:00:00.000Z")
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
      },
      orders: {
        $sum: 1
      }
    }
  },
  {
    $project: {
      _id: 0,
      day: "$_id",
      revenueCents: 1,
      orders: 1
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
        },
        orders: {
          value: 0
        }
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
| `$match / $group / $project` | The ordinary daily rollup from recipe 03. |
| `$sort` | $densify needs its input ordered by the field it is densifying. |
| `$densify` | Adds one document per missing day. Generated documents carry only the densified field. |
| `$fill` | Supplies values for the fields the generated documents lack. `value: 0` is a constant; `method: "locf"` would carry the previous value forward instead. |

## Sample output

14 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    day: ISODate("2025-01-01T00:00:00.000Z"),
    orders: 8,
    revenueCents: 284800
  },
  {
    day: ISODate("2025-01-02T00:00:00.000Z"),
    orders: 7,
    revenueCents: 339400
  },
  {
    day: ISODate("2025-01-03T00:00:00.000Z"),
    orders: 9,
    revenueCents: 475000
  },
  {
    day: ISODate("2025-01-04T00:00:00.000Z"),
    orders: 9,
    revenueCents: 413700
  }
]
```

## Indexes

```js
db.orders.createIndex({"status":1,"placedAt":1})
```

Serves the opening $match. $densify and $fill run over the grouped result, so no index applies to them.

## Anti-pattern: Generating the calendar in application code

```js
// in Node, after the aggregation returns
const byDay = new Map(rows.map(r => [r.day.toISOString(), r]))
for (let d = start; d < end; d = addDays(d, 1)) {
  if (!byDay.has(d.toISOString())) rows.push({ day: d, revenueCents: 0 })
}
rows.sort((a, b) => a.day - b.day)
```

This is not *wrong*, and for a single chart it is fine. It becomes a problem when
the gap-filling has to happen **before** something else in the pipeline.

A seven-day moving average over a series with holes is not a seven-day moving
average — `$setWindowFields` with a `documents` window counts documents, so a
missing Tuesday shifts every subsequent window. To compute that correctly on the
server you must densify first, which means the calendar has to exist inside the
pipeline. See recipe 05.

There is also the ordinary cost: this reimplements date arithmetic, timezone
handling and DST in every service that draws a chart.

**A note on `locf`.** `$fill` also offers `method: "locf"` (last observation
carried forward) and `method: "linear"`. For revenue, carrying forward would be
a lie — no orders means no money, not "the same as yesterday". For a gauge
reading, carrying forward is exactly right. The choice is about what the missing
data *means*, and it is yours to make.

## See also

- [03-revenue-by-day](./03-revenue-by-day.md)
- [05-running-totals](./05-running-totals.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
