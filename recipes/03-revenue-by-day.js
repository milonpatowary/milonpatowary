'use strict'

const WINDOW_START = new Date('2025-01-01T00:00:00Z')
const WINDOW_END = new Date('2025-02-01T00:00:00Z')

module.exports = {
  id: '03-revenue-by-day',
  title: 'Bucketing by time without string keys',
  summary: '$dateTrunc keeps a date a date, instead of grouping on a formatted string.',
  level: 'beginner',
  tags: ['dates', 'grouping'],
  collection: 'orders',
  minServerVersion: '5.0',

  problem: `
Grouping by day, week or month is the most common aggregation there is, and the
most commonly done badly — usually by formatting the date into a string and
grouping on that.

\`$dateTrunc\` rounds a date down to a unit and returns a **date**. Keeping the
result as a date is the whole point: dates sort chronologically, survive a round
trip to your application as a real \`Date\`, and can be fed straight into
\`$densify\` to fill gaps.
`.trim(),

  pipeline: [
    {
      $match: {
        status: 'paid',
        placedAt: { $gte: WINDOW_START, $lt: WINDOW_END }
      }
    },
    {
      $group: {
        // timezone matters: "revenue per day" means per day *somewhere*.
        // Leave it out and you are silently reporting UTC days.
        _id: { $dateTrunc: { date: '$placedAt', unit: 'day', timezone: 'Etc/UTC' } },
        orders: { $sum: 1 },
        revenueCents: { $sum: '$totalCents' },
        uniqueCustomers: { $addToSet: '$customerId' }
      }
    },
    {
      $project: {
        _id: 0,
        day: '$_id',
        orders: 1,
        revenueCents: 1,
        // $addToSet builds the set; $size measures it. Doing this in one
        // $group is not possible — there is no $countDistinct accumulator.
        uniqueCustomers: { $size: '$uniqueCustomers' }
      }
    },
    { $sort: { day: 1 } }
  ],

  walkthrough: [
    { stage: '$match', why: 'Bounded window, at the front, index-servable.' },
    { stage: '$group', why: '$dateTrunc rounds each timestamp down to midnight and returns a Date, not a string.' },
    { stage: '$project', why: 'Renames _id to day and turns the set of customer ids into a count.' },
    { stage: '$sort', why: 'Chronological. Because day is a real date, this is a genuine chronological sort.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { status: 1, placedAt: 1 },
      why: 'Same index as recipe 02 — equality on status, range on placedAt.'
    }
  ],

  antipattern: {
    title: 'Grouping on a formatted string',
    code: `{ $group: {
    _id: { $dateToString: { date: "$placedAt", format: "%Y-%m-%d" } },
    revenueCents: { $sum: "$totalCents" }
} }`,
    why: `
This works, and it is what most tutorials show. Three problems:

1. **It sorts lexicographically.** \`%Y-%m-%d\` happens to sort correctly by
   accident. \`%d/%m/%Y\` does not, and neither does anything involving month
   names. You are relying on a coincidence of formatting.
2. **The client gets a string.** Every consumer must parse it back into a date.
3. **\`$densify\` cannot fill it.** Filling gaps in a time series needs real
   dates (see recipe 04). Strings force you back into application code.

Truncate to a date, and format it at the very end — or better, in the client,
which is the only place that knows the user's locale.
`.trim()
  },

  seeAlso: ['04-fill-the-gaps', '05-running-totals'],

  check (rows, { assert, dataset }) {
    assert.ok(rows.length > 20, 'January has plenty of active days')
    assert.ok(rows.length <= 31, 'and no more than 31')

    for (const row of rows) {
      assert.ok(row.day instanceof Date, 'day is a real Date, not a string')
      assert.equal(row.day.getUTCHours(), 0, 'truncated to midnight')
      assert.equal(row.day.getUTCMinutes(), 0)
      assert.equal(row.day.getUTCSeconds(), 0)
      assert.equal(row.day.getUTCMilliseconds(), 0)
      assert.ok(row.uniqueCustomers <= row.orders, 'distinct customers cannot exceed orders')
    }

    const days = rows.map((r) => r.day.getTime())
    assert.deepEqual(days, [...days].sort((a, b) => a - b), 'chronological')

    const expectedOrders = dataset.orders.filter(
      (o) => o.status === 'paid' && o.placedAt >= WINDOW_START && o.placedAt < WINDOW_END
    )
    assert.equal(
      rows.reduce((sum, r) => sum + r.orders, 0),
      expectedOrders.length,
      'every matching order lands in exactly one bucket'
    )
    assert.equal(
      rows.reduce((sum, r) => sum + r.revenueCents, 0),
      expectedOrders.reduce((sum, o) => sum + o.totalCents, 0),
      'revenue is conserved across bucketing'
    )
  }
}
