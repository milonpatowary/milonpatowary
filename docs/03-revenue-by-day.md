# Bucketing by time without string keys

`03-revenue-by-day` · **beginner** · `dates` `grouping` · MongoDB 5.0+

> Generated from `recipes/03-revenue-by-day.js`. Edit that file, then run `npm run docs`.

Grouping by day, week or month is the most common aggregation there is, and the
most commonly done badly — usually by formatting the date into a string and
grouping on that.

`$dateTrunc` rounds a date down to a unit and returns a **date**. Keeping the
result as a date is the whole point: dates sort chronologically, survive a round
trip to your application as a real `Date`, and can be fed straight into
`$densify` to fill gaps.

## Run it

```sh
npm start 03-revenue-by-day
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
      orders: {
        $sum: 1
      },
      revenueCents: {
        $sum: "$totalCents"
      },
      uniqueCustomers: {
        $addToSet: "$customerId"
      }
    }
  },
  {
    $project: {
      _id: 0,
      day: "$_id",
      orders: 1,
      revenueCents: 1,
      uniqueCustomers: {
        $size: "$uniqueCustomers"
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
| `$match` | Bounded window, at the front, index-servable. |
| `$group` | $dateTrunc rounds each timestamp down to midnight and returns a Date, not a string. |
| `$project` | Renames _id to day and turns the set of customer ids into a count. |
| `$sort` | Chronological. Because day is a real date, this is a genuine chronological sort. |

## Sample output

31 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    day: ISODate("2025-01-01T00:00:00.000Z"),
    orders: 8,
    revenueCents: 284800,
    uniqueCustomers: 7
  },
  {
    day: ISODate("2025-01-02T00:00:00.000Z"),
    orders: 7,
    revenueCents: 339400,
    uniqueCustomers: 7
  },
  {
    day: ISODate("2025-01-03T00:00:00.000Z"),
    orders: 9,
    revenueCents: 475000,
    uniqueCustomers: 9
  },
  {
    day: ISODate("2025-01-04T00:00:00.000Z"),
    orders: 9,
    revenueCents: 413700,
    uniqueCustomers: 9
  }
]
```

## Indexes

```js
db.orders.createIndex({"status":1,"placedAt":1})
```

Same index as recipe 02 — equality on status, range on placedAt.

## Anti-pattern: Grouping on a formatted string

```js
{ $group: {
    _id: { $dateToString: { date: "$placedAt", format: "%Y-%m-%d" } },
    revenueCents: { $sum: "$totalCents" }
} }
```

This works, and it is what most tutorials show. Three problems:

1. **It sorts lexicographically.** `%Y-%m-%d` happens to sort correctly by
   accident. `%d/%m/%Y` does not, and neither does anything involving month
   names. You are relying on a coincidence of formatting.
2. **The client gets a string.** Every consumer must parse it back into a date.
3. **`$densify` cannot fill it.** Filling gaps in a time series needs real
   dates (see recipe 04). Strings force you back into application code.

Truncate to a date, and format it at the very end — or better, in the client,
which is the only place that knows the user's locale.

## See also

- [04-fill-the-gaps](./04-fill-the-gaps.md)
- [05-running-totals](./05-running-totals.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
