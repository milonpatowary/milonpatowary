'use strict'

module.exports = {
  id: '11-cohort-retention',
  title: 'Cohort retention without a reporting pipeline',
  summary: 'Cohort retention with $dateDiff, a correlated join, and the right denominator.',
  level: 'advanced',
  tags: ['joins', 'dates', 'reporting'],
  collection: 'customers',
  minServerVersion: '5.0',

  problem: `
Cohort retention — "of the customers who signed up in January, how many were
still ordering in month 3" — is the report that most often gets exported to a
spreadsheet, because it looks like it needs a pivot table.

It needs one \`$lookup\` with a sub-pipeline and one \`$group\`. The idea: label
every customer with their signup month, label every order with how many months
after signup it happened, then count distinct customers per (cohort, month
offset).
`.trim(),

  pipeline: [
    {
      $set: {
        cohortMonth: { $dateTrunc: { date: '$signupAt', unit: 'month', timezone: 'Etc/UTC' } }
      }
    },

    // The cohort's size is how many people *signed up* that month — not how
    // many were active in month 0. Someone who signs up in January and first
    // orders in February belongs to the January cohort but contributes nothing
    // to offset 0, so counting month-0 activity understates the denominator and
    // makes later months look like they retained more than 100%.
    //
    // Capturing it here, before the join, is the only place every customer is
    // still present — the $unwind below drops customers who never ordered.
    {
      $setWindowFields: {
        partitionBy: '$cohortMonth',
        output: { cohortSize: { $count: {} } }
      }
    },

    {
      $lookup: {
        from: 'orders',
        let: { customer: '$_id', signup: '$signupAt' },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$customerId', '$$customer'] },
                  { $eq: ['$status', 'paid'] },
                  // Orders before signup would be a data bug, but guard anyway:
                  // a negative offset would silently create phantom cohorts.
                  { $gte: ['$placedAt', '$$signup'] }
                ]
              }
            }
          },
          {
            $project: {
              _id: 0,
              // Whole months between signup and order. $dateDiff counts
              // boundaries crossed, so truncating both to the month first is
              // what makes "month 1" mean "the month after signup".
              monthOffset: {
                $dateDiff: {
                  startDate: { $dateTrunc: { date: '$$signup', unit: 'month', timezone: 'Etc/UTC' } },
                  endDate: { $dateTrunc: { date: '$placedAt', unit: 'month', timezone: 'Etc/UTC' } },
                  unit: 'month'
                }
              }
            }
          },
          // Distinct offsets per customer: ordering twice in month 2 is still
          // one retained customer.
          { $group: { _id: '$monthOffset' } }
        ],
        as: 'activity'
      }
    },

    { $unwind: { path: '$activity', preserveNullAndEmptyArrays: false } },

    {
      $group: {
        _id: { cohort: '$cohortMonth', monthOffset: '$activity._id' },
        customers: { $sum: 1 },
        // Constant within the partition, so $first just carries it through.
        cohortSize: { $first: '$cohortSize' }
      }
    },

    // Reassemble into one row per cohort, with the offsets as a nested array.
    {
      $group: {
        _id: '$_id.cohort',
        cohortSize: { $first: '$cohortSize' },
        byOffset: {
          $push: { monthOffset: '$_id.monthOffset', customers: '$customers' }
        }
      }
    },
    {
      $project: {
        _id: 0,
        cohort: '$_id',
        cohortSize: 1,
        byOffset: {
          $map: {
            input: { $sortArray: { input: '$byOffset', sortBy: { monthOffset: 1 } } },
            as: 'cell',
            in: {
              monthOffset: '$$cell.monthOffset',
              customers: '$$cell.customers',
              retentionPct: {
                $round: [
                  { $multiply: [100, { $divide: ['$$cell.customers', '$cohortSize'] }] },
                  1
                ]
              }
            }
          }
        }
      }
    },
    { $sort: { cohort: 1 } }
  ],

  walkthrough: [
    { stage: '$set', why: 'Labels each customer with their cohort — the month they signed up.' },
    { stage: '$lookup', why: 'Correlated sub-pipeline. Each customer gets their own distinct set of active month-offsets, computed inside the join so only a handful of tiny documents cross over.' },
    { stage: '$dateDiff', why: 'Both dates are truncated to month first, so the offset counts calendar months rather than 30-day periods.' },
    { stage: '$group (1)', why: 'Counts customers per (cohort, offset) cell.' },
    { stage: '$group (2) / $sortArray', why: 'Pivots the cells into one row per cohort. $sortArray (6.0+) orders the nested array without unwinding and regrouping.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { customerId: 1, status: 1, placedAt: 1 },
      why: 'The sub-pipeline runs once per customer. Without this index each run scans every order — 200 customers means 200 collection scans.'
    }
  ],

  antipattern: {
    title: 'Computing the month offset in days',
    code: `monthOffset: { $floor: { $divide: [
    { $subtract: ["$placedAt", "$$signup"] },
    1000 * 60 * 60 * 24 * 30            // "a month"
] } }`,
    why: `
Months are not 30 days, and this drifts by roughly five days a year — so a
customer who orders every month lands in offset 11 twice and skips offset 12,
which reads as a retention cliff that does not exist.

\`$dateDiff\` with \`unit: "month"\` counts calendar month boundaries. Truncate both
endpoints to the month first, or the offset depends on the day of the month:
signing up on the 31st and ordering on the 1st is zero months by \`$dateDiff\`
against raw timestamps, and one month by any reasonable reading.

The general rule: never do calendar arithmetic with millisecond subtraction.
There are operators for it because the naive version is wrong in ways that take
months to notice.
`.trim()
  },

  seeAlso: ['07-lookup-with-a-pipeline', '10-conversion-funnel'],

  check (rows, { assert, dataset }) {
    assert.ok(rows.length >= 4, 'several signup-month cohorts')

    // Recompute the whole matrix independently.
    const monthKey = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    const monthIndex = (d) => d.getUTCFullYear() * 12 + d.getUTCMonth()

    const expected = new Map() // cohortKey -> Map(offset -> Set(customerId))
    const customersById = new Map(dataset.customers.map((c) => [c._id, c]))

    for (const order of dataset.orders) {
      if (order.status !== 'paid') continue
      const customer = customersById.get(order.customerId)
      if (order.placedAt < customer.signupAt) continue

      const cohort = monthKey(customer.signupAt)
      const offset = monthIndex(order.placedAt) - monthIndex(customer.signupAt)

      if (!expected.has(cohort)) expected.set(cohort, new Map())
      const offsets = expected.get(cohort)
      if (!offsets.has(offset)) offsets.set(offset, new Set())
      offsets.get(offset).add(customer._id)
    }

    for (const row of rows) {
      const cohort = monthKey(row.cohort)
      const want = expected.get(cohort)
      assert.ok(want, `cohort ${cohort} exists in the recomputed matrix`)

      const offsets = row.byOffset.map((o) => o.monthOffset)
      assert.deepEqual(offsets, [...offsets].sort((a, b) => a - b), 'offsets sorted ascending')
      assert.ok(offsets.every((o) => o >= 0), 'no negative offsets')

      for (const cell of row.byOffset) {
        assert.equal(
          cell.customers,
          want.get(cell.monthOffset).size,
          `cohort ${cohort} offset ${cell.monthOffset}`
        )
      }

      // The denominator is everyone who signed up that month, whether or not
      // they ever ordered.
      const signedUp = dataset.customers.filter((c) => monthKey(c.signupAt) === cohort).length
      assert.equal(row.cohortSize, signedUp, `cohort ${cohort} size counts signups, not activity`)

      for (const cell of row.byOffset) {
        assert.ok(
          cell.customers <= row.cohortSize,
          `cohort ${cohort} offset ${cell.monthOffset} cannot exceed the cohort size`
        )
        assert.ok(
          cell.retentionPct > 0 && cell.retentionPct <= 100,
          `cohort ${cohort} offset ${cell.monthOffset} retention is a sane percentage`
        )
      }
    }
  }
}
