# Cohort retention without a reporting pipeline

`11-cohort-retention` · **advanced** · `joins` `dates` `reporting` · MongoDB 5.0+

> Generated from `recipes/11-cohort-retention.js`. Edit that file, then run `npm run docs`.

Cohort retention — "of the customers who signed up in January, how many were
still ordering in month 3" — is the report that most often gets exported to a
spreadsheet, because it looks like it needs a pivot table.

It needs one `$lookup` with a sub-pipeline and one `$group`. The idea: label
every customer with their signup month, label every order with how many months
after signup it happened, then count distinct customers per (cohort, month
offset).

## Run it

```sh
npm start 11-cohort-retention
```

## The pipeline

```js
db.customers.aggregate(
[
  {
    $set: {
      cohortMonth: {
        $dateTrunc: {
          date: "$signupAt",
          unit: "month",
          timezone: "Etc/UTC"
        }
      }
    }
  },
  {
    $setWindowFields: {
      partitionBy: "$cohortMonth",
      output: {
        cohortSize: {
          $count: {}
        }
      }
    }
  },
  {
    $lookup: {
      from: "orders",
      let: {
        customer: "$_id",
        signup: "$signupAt"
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
                    "$$signup"
                  ]
                }
              ]
            }
          }
        },
        {
          $project: {
            _id: 0,
            monthOffset: {
              $dateDiff: {
                startDate: {
                  $dateTrunc: {
                    date: "$$signup",
                    unit: "month",
                    timezone: "Etc/UTC"
                  }
                },
                endDate: {
                  $dateTrunc: {
                    date: "$placedAt",
                    unit: "month",
                    timezone: "Etc/UTC"
                  }
                },
                unit: "month"
              }
            }
          }
        },
        {
          $group: {
            _id: "$monthOffset"
          }
        }
      ],
      as: "activity"
    }
  },
  {
    $unwind: {
      path: "$activity",
      preserveNullAndEmptyArrays: false
    }
  },
  {
    $group: {
      _id: {
        cohort: "$cohortMonth",
        monthOffset: "$activity._id"
      },
      customers: {
        $sum: 1
      },
      cohortSize: {
        $first: "$cohortSize"
      }
    }
  },
  {
    $group: {
      _id: "$_id.cohort",
      cohortSize: {
        $first: "$cohortSize"
      },
      byOffset: {
        $push: {
          monthOffset: "$_id.monthOffset",
          customers: "$customers"
        }
      }
    }
  },
  {
    $project: {
      _id: 0,
      cohort: "$_id",
      cohortSize: 1,
      byOffset: {
        $map: {
          input: {
            $sortArray: {
              input: "$byOffset",
              sortBy: {
                monthOffset: 1
              }
            }
          },
          as: "cell",
          in: {
            monthOffset: "$$cell.monthOffset",
            customers: "$$cell.customers",
            retentionPct: {
              $round: [
                {
                  $multiply: [
                    100,
                    {
                      $divide: [
                        "$$cell.customers",
                        "$cohortSize"
                      ]
                    }
                  ]
                },
                1
              ]
            }
          }
        }
      }
    }
  },
  {
    $sort: {
      cohort: 1
    }
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$set` | Labels each customer with their cohort — the month they signed up. |
| `$lookup` | Correlated sub-pipeline. Each customer gets their own distinct set of active month-offsets, computed inside the join so only a handful of tiny documents cross over. |
| `$dateDiff` | Both dates are truncated to month first, so the offset counts calendar months rather than 30-day periods. |
| `$group (1)` | Counts customers per (cohort, offset) cell. |
| `$group (2) / $sortArray` | Pivots the cells into one row per cohort. $sortArray (6.0+) orders the nested array without unwinding and regrouping. |

## Sample output

5 document(s), first 4 shown. Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    byOffset: [
      {
        monthOffset: 0,
        customers: 23,
        retentionPct: 46
      },
      {
        monthOffset: 1,
        customers: 33,
        retentionPct: 66
      },
      {
        monthOffset: 2,
        customers: 32,
        retentionPct: 64
      },
      {
        monthOffset: 3,
        customers: 40,
        retentionPct: 80
      },
      {
        monthOffset: 4,
        customers: 36,
        retentionPct: 72
      },
      {
        monthOffset: 5,
        customers: 37,
        retentionPct: 74
      }
    ],
    cohort: ISODate("2025-01-01T00:00:00.000Z"),
    cohortSize: 50
  },
  {
    byOffset: [
      {
        monthOffset: 0,
        customers: 20,
        retentionPct: 47.6
      },
      {
        monthOffset: 1,
        customers: 29,
        retentionPct: 69
      },
      {
        monthOffset: 2,
        customers: 35,
        retentionPct: 83.3
      },
      {
        monthOffset: 3,
        customers: 34,
        retentionPct: 80.9
      },
      {
        monthOffset: 4,
        customers: 34,
        retentionPct: 80.9
      }
    ],
    cohort: ISODate("2025-02-01T00:00:00.000Z"),
    cohortSize: 42
  },
  {
    byOffset: [
      {
        monthOffset: 0,
        customers: 25,
        retentionPct: 44.6
      },
      {
        monthOffset: 1,
        customers: 44,
        retentionPct: 78.6
      },
      {
        monthOffset: 2,
        customers: 49,
        retentionPct: 87.5
      },
      {
        monthOffset: 3,
        customers: 38,
        retentionPct: 67.9
      }
    ],
    cohort: ISODate("2025-03-01T00:00:00.000Z"),
    cohortSize: 56
  },
  {
    byOffset: [
      {
        monthOffset: 0,
        customers: 18,
        retentionPct: 36.7
      },
      {
        monthOffset: 1,
        customers: 34,
        retentionPct: 69.4
      },
      {
        monthOffset: 2,
        customers: 36,
        retentionPct: 73.5
      }
    ],
    cohort: ISODate("2025-04-01T00:00:00.000Z"),
    cohortSize: 49
  }
]
```

## Indexes

```js
db.orders.createIndex({"customerId":1,"status":1,"placedAt":1})
```

The sub-pipeline runs once per customer. Without this index each run scans every order — 200 customers means 200 collection scans.

## Anti-pattern: Computing the month offset in days

```js
monthOffset: { $floor: { $divide: [
    { $subtract: ["$placedAt", "$$signup"] },
    1000 * 60 * 60 * 24 * 30            // "a month"
] } }
```

Months are not 30 days, and this drifts by roughly five days a year — so a
customer who orders every month lands in offset 11 twice and skips offset 12,
which reads as a retention cliff that does not exist.

`$dateDiff` with `unit: "month"` counts calendar month boundaries. Truncate both
endpoints to the month first, or the offset depends on the day of the month:
signing up on the 31st and ordering on the 1st is zero months by `$dateDiff`
against raw timestamps, and one month by any reasonable reading.

The general rule: never do calendar arithmetic with millisecond subtraction.
There are operators for it because the naive version is wrong in ways that take
months to notice.

## See also

- [07-lookup-with-a-pipeline](./07-lookup-with-a-pipeline.md)
- [10-conversion-funnel](./10-conversion-funnel.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
