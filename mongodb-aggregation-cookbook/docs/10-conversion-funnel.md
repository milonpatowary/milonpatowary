# A conversion funnel from raw events

`10-conversion-funnel` · **advanced** · `events` `reporting` `arrays`

> Generated from `recipes/10-conversion-funnel.js`. Edit that file, then run `npm run docs`.

A funnel is not four counts. Counting how many `checkout` events exist tells you
nothing about how many sessions *reached* checkout **after** viewing — and those
are different numbers whenever a session can enter partway through.

The shape that works: collapse each session to the set of steps it reached, then
count sessions per step, then compare adjacent steps.

## Run it

```sh
npm start 10-conversion-funnel
```

## The pipeline

```js
db.events.aggregate(
[
  {
    $match: {
      type: {
        $in: [
          "view",
          "add_to_cart",
          "checkout",
          "purchase"
        ]
      }
    }
  },
  {
    $group: {
      _id: "$sessionId",
      steps: {
        $addToSet: "$type"
      },
      startedAt: {
        $min: "$at"
      }
    }
  },
  {
    $project: {
      reached: {
        $map: {
          input: [
            "view",
            "add_to_cart",
            "checkout",
            "purchase"
          ],
          as: "step",
          in: {
            $in: [
              "$$step",
              "$steps"
            ]
          }
        }
      }
    }
  },
  {
    $group: {
      _id: null,
      sessions: {
        $sum: 1
      },
      counts: {
        $push: {
          $map: {
            input: "$reached",
            as: "hit",
            in: {
              $cond: [
                "$$hit",
                1,
                0
              ]
            }
          }
        }
      }
    }
  },
  {
    $project: {
      _id: 0,
      sessions: 1,
      totals: {
        $reduce: {
          input: "$counts",
          initialValue: [
            0,
            0,
            0,
            0
          ],
          in: {
            $map: {
              input: {
                $range: [
                  0,
                  4
                ]
              },
              as: "i",
              in: {
                $add: [
                  {
                    $arrayElemAt: [
                      "$$value",
                      "$$i"
                    ]
                  },
                  {
                    $arrayElemAt: [
                      "$$this",
                      "$$i"
                    ]
                  }
                ]
              }
            }
          }
        }
      }
    }
  },
  {
    $project: {
      sessions: 1,
      funnel: {
        $map: {
          input: {
            $range: [
              0,
              4
            ]
          },
          as: "i",
          in: {
            step: {
              $arrayElemAt: [
                [
                  "view",
                  "add_to_cart",
                  "checkout",
                  "purchase"
                ],
                "$$i"
              ]
            },
            sessions: {
              $arrayElemAt: [
                "$totals",
                "$$i"
              ]
            },
            conversionFromPreviousPct: {
              $cond: [
                {
                  $eq: [
                    "$$i",
                    0
                  ]
                },
                null,
                {
                  $round: [
                    {
                      $multiply: [
                        100,
                        {
                          $divide: [
                            {
                              $arrayElemAt: [
                                "$totals",
                                "$$i"
                              ]
                            },
                            {
                              $max: [
                                1,
                                {
                                  $arrayElemAt: [
                                    "$totals",
                                    {
                                      $subtract: [
                                        "$$i",
                                        1
                                      ]
                                    }
                                  ]
                                }
                              ]
                            }
                          ]
                        }
                      ]
                    },
                    1
                  ]
                }
              ]
            }
          }
        }
      }
    }
  }
]
)
```

## Stage by stage

| Stage | Why |
|---|---|
| `$match` | Only funnel events. Other event types would pollute the per-session sets. |
| `$group (session)` | $addToSet deduplicates — a session that viewed five products reached "view" once. |
| `$project (reached)` | A fixed-width boolean vector per session, so every step gets a column even if nobody reached it. |
| `$group / $reduce` | Sums the vectors position-wise. $reduce is the fold; $map inside it does the element-wise addition. |
| `$project (funnel)` | Expands the totals into labelled rows and computes step-to-step conversion. |

## Sample output

1 document(s). Produced with mingo (no server available — see the note on engines in the README).

```js
[
  {
    funnel: [
      {
        step: "view",
        sessions: 1200,
        conversionFromPreviousPct: null
      },
      {
        step: "add_to_cart",
        sessions: 744,
        conversionFromPreviousPct: 62
      },
      {
        step: "checkout",
        sessions: 385,
        conversionFromPreviousPct: 51.7
      },
      {
        step: "purchase",
        sessions: 272,
        conversionFromPreviousPct: 70.6
      }
    ],
    sessions: 1200
  }
]
```

## Indexes

```js
db.events.createIndex({"type":1,"sessionId":1})
```

Serves the `$match` and helps the `$group` that follows: with `sessionId` as the
second key, documents arrive already clustered by session, so grouping can
stream rather than build a hash table over the whole input.

## Anti-pattern: Counting events instead of sessions

```js
{ $group: { _id: "$type", count: { $sum: 1 } } }
```

Two independent errors, both of which produce a chart that looks plausible.

1. **It counts events, not sessions.** One session that viewed six products
   contributes six to `view`. The funnel's top is inflated by however
   enthusiastically people browse.
2. **It ignores ordering.** A session that somehow logged `purchase` without
   `checkout` is counted in both. Funnels are about progression; a bare
   `$group` knows nothing about progression.

Collapse to sessions first. If your funnel must be strictly ordered — step *n*
only counts when steps 1..*n* all happened, in time order — group per session
with `$push` sorted by time and check the prefix, rather than using
`$addToSet` as this recipe does.

## See also

- [11-cohort-retention](./11-cohort-retention.md)
- [14-array-work-without-unwind](./14-array-work-without-unwind.md)

---

[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)
