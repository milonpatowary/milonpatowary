'use strict'

const STEPS = ['view', 'add_to_cart', 'checkout', 'purchase']

module.exports = {
  id: '10-conversion-funnel',
  title: 'A conversion funnel from raw events',
  summary: 'Collapse events to sessions before counting, or the funnel lies.',
  level: 'advanced',
  tags: ['events', 'reporting', 'arrays'],
  collection: 'events',

  problem: `
A funnel is not four counts. Counting how many \`checkout\` events exist tells you
nothing about how many sessions *reached* checkout **after** viewing — and those
are different numbers whenever a session can enter partway through.

The shape that works: collapse each session to the set of steps it reached, then
count sessions per step, then compare adjacent steps.
`.trim(),

  pipeline: [
    { $match: { type: { $in: STEPS } } },

    // One document per session, holding the distinct steps it reached.
    {
      $group: {
        _id: '$sessionId',
        steps: { $addToSet: '$type' },
        startedAt: { $min: '$at' }
      }
    },

    // Turn the set into a fixed-width row of booleans. Doing it here means the
    // next $group can just sum them, and the output has a column per step
    // whether or not any session reached it.
    {
      $project: {
        reached: {
          $map: {
            input: STEPS,
            as: 'step',
            in: { $in: ['$$step', '$steps'] }
          }
        }
      }
    },

    {
      $group: {
        _id: null,
        sessions: { $sum: 1 },
        // $cond turns each boolean into 1 or 0 so it can be summed.
        counts: {
          $push: {
            $map: {
              input: '$reached',
              as: 'hit',
              in: { $cond: ['$$hit', 1, 0] }
            }
          }
        }
      }
    },

    // Sum the per-session vectors position-wise into one total vector.
    {
      $project: {
        _id: 0,
        sessions: 1,
        totals: {
          $reduce: {
            input: '$counts',
            initialValue: STEPS.map(() => 0),
            in: {
              $map: {
                input: { $range: [0, STEPS.length] },
                as: 'i',
                in: {
                  $add: [
                    { $arrayElemAt: ['$$value', '$$i'] },
                    { $arrayElemAt: ['$$this', '$$i'] }
                  ]
                }
              }
            }
          }
        }
      }
    },

    // Expand the vector into one row per funnel step, with the drop-off.
    {
      $project: {
        sessions: 1,
        funnel: {
          $map: {
            input: { $range: [0, STEPS.length] },
            as: 'i',
            in: {
              step: { $arrayElemAt: [STEPS, '$$i'] },
              sessions: { $arrayElemAt: ['$totals', '$$i'] },
              // Conversion from the step before. The first step has no previous
              // step, so it is null rather than a misleading 100%.
              conversionFromPreviousPct: {
                $cond: [
                  { $eq: ['$$i', 0] },
                  null,
                  {
                    $round: [
                      {
                        $multiply: [
                          100,
                          {
                            $divide: [
                              { $arrayElemAt: ['$totals', '$$i'] },
                              // $max guards the divide: a step nobody reached
                              // would otherwise be a division by zero.
                              {
                                $max: [
                                  1,
                                  { $arrayElemAt: ['$totals', { $subtract: ['$$i', 1] }] }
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
  ],

  walkthrough: [
    { stage: '$match', why: 'Only funnel events. Other event types would pollute the per-session sets.' },
    { stage: '$group (session)', why: '$addToSet deduplicates — a session that viewed five products reached "view" once.' },
    { stage: '$project (reached)', why: 'A fixed-width boolean vector per session, so every step gets a column even if nobody reached it.' },
    { stage: '$group / $reduce', why: 'Sums the vectors position-wise. $reduce is the fold; $map inside it does the element-wise addition.' },
    { stage: '$project (funnel)', why: 'Expands the totals into labelled rows and computes step-to-step conversion.' }
  ],

  indexes: [
    {
      collection: 'events',
      keys: { type: 1, sessionId: 1 },
      why: `
Serves the \`$match\` and helps the \`$group\` that follows: with \`sessionId\` as the
second key, documents arrive already clustered by session, so grouping can
stream rather than build a hash table over the whole input.
`.trim()
    }
  ],

  antipattern: {
    title: 'Counting events instead of sessions',
    code: `{ $group: { _id: "$type", count: { $sum: 1 } } }`,
    why: `
Two independent errors, both of which produce a chart that looks plausible.

1. **It counts events, not sessions.** One session that viewed six products
   contributes six to \`view\`. The funnel's top is inflated by however
   enthusiastically people browse.
2. **It ignores ordering.** A session that somehow logged \`purchase\` without
   \`checkout\` is counted in both. Funnels are about progression; a bare
   \`$group\` knows nothing about progression.

Collapse to sessions first. If your funnel must be strictly ordered — step *n*
only counts when steps 1..*n* all happened, in time order — group per session
with \`$push\` sorted by time and check the prefix, rather than using
\`$addToSet\` as this recipe does.
`.trim()
  },

  seeAlso: ['11-cohort-retention', '14-array-work-without-unwind'],

  check (rows, { assert, dataset }) {
    assert.equal(rows.length, 1)
    const [result] = rows

    assert.equal(result.funnel.length, STEPS.length, 'one row per step')
    assert.deepEqual(result.funnel.map((f) => f.step), STEPS, 'steps in declared order')

    // Recompute the funnel independently from the raw events.
    const bySession = new Map()
    for (const event of dataset.events) {
      if (!STEPS.includes(event.type)) continue
      if (!bySession.has(event.sessionId)) bySession.set(event.sessionId, new Set())
      bySession.get(event.sessionId).add(event.type)
    }

    assert.equal(result.sessions, bySession.size, 'session count')

    for (let i = 0; i < STEPS.length; i++) {
      const expected = [...bySession.values()].filter((s) => s.has(STEPS[i])).length
      assert.equal(result.funnel[i].sessions, expected, `${STEPS[i]} session count`)
    }

    // A funnel must narrow. If it widens, the pipeline is counting the wrong thing.
    for (let i = 1; i < result.funnel.length; i++) {
      assert.ok(
        result.funnel[i].sessions <= result.funnel[i - 1].sessions,
        `${result.funnel[i].step} cannot exceed ${result.funnel[i - 1].step}`
      )
    }

    assert.equal(result.funnel[0].conversionFromPreviousPct, null, 'the first step has no previous step')
    for (let i = 1; i < result.funnel.length; i++) {
      const pct = result.funnel[i].conversionFromPreviousPct
      assert.ok(pct > 0 && pct <= 100, `${result.funnel[i].step} conversion is a sane percentage`)
    }
  }
}
