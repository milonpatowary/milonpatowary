'use strict'

const WINDOW_START = new Date('2025-01-01T00:00:00Z')
const WINDOW_END = new Date('2025-01-15T00:00:00Z')

module.exports = {
  id: '04-fill-the-gaps',
  title: 'Days with no data still need a row',
  summary: '$densify and $fill, so a day with no orders still gets a row.',
  level: 'intermediate',
  tags: ['dates', 'time-series'],
  collection: 'orders',
  minServerVersion: '5.1',

  problem: `
\`$group\` can only produce a bucket for data that exists. A day with no orders
produces no row — so the chart drawn from it silently connects Tuesday to
Thursday, and the seven-day average computed from it divides by six.

\`$densify\` invents the missing documents. \`$fill\` gives them values.

This is the pair that removes the "generate a date range in the application and
left-join it" step that most reporting code still carries around.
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
        _id: { $dateTrunc: { date: '$placedAt', unit: 'day', timezone: 'Etc/UTC' } },
        revenueCents: { $sum: '$totalCents' },
        orders: { $sum: 1 }
      }
    },
    { $project: { _id: 0, day: '$_id', revenueCents: 1, orders: 1 } },
    { $sort: { day: 1 } },

    // Invent a document for every missing day in the range. The generated
    // documents have `day` and nothing else — that is what $fill is for.
    {
      $densify: {
        field: 'day',
        range: {
          step: 1,
          unit: 'day',
          // 'full' spans the observed data. To guarantee the full window even
          // when the first or last day is empty, use explicit bounds:
          //   bounds: [WINDOW_START, WINDOW_END]
          bounds: 'full'
        }
      }
    },

    // A missing day did not have "unknown" revenue. It had zero. Saying so
    // explicitly is the difference between an honest chart and a misleading one.
    {
      $fill: {
        sortBy: { day: 1 },
        output: {
          revenueCents: { value: 0 },
          orders: { value: 0 }
        }
      }
    },
    { $sort: { day: 1 } }
  ],

  walkthrough: [
    { stage: '$match / $group / $project', why: 'The ordinary daily rollup from recipe 03.' },
    { stage: '$sort', why: '$densify needs its input ordered by the field it is densifying.' },
    { stage: '$densify', why: 'Adds one document per missing day. Generated documents carry only the densified field.' },
    { stage: '$fill', why: 'Supplies values for the fields the generated documents lack. `value: 0` is a constant; `method: "locf"` would carry the previous value forward instead.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { status: 1, placedAt: 1 },
      why: 'Serves the opening $match. $densify and $fill run over the grouped result, so no index applies to them.'
    }
  ],

  antipattern: {
    title: 'Generating the calendar in application code',
    code: `// in Node, after the aggregation returns
const byDay = new Map(rows.map(r => [r.day.toISOString(), r]))
for (let d = start; d < end; d = addDays(d, 1)) {
  if (!byDay.has(d.toISOString())) rows.push({ day: d, revenueCents: 0 })
}
rows.sort((a, b) => a.day - b.day)`,
    why: `
This is not *wrong*, and for a single chart it is fine. It becomes a problem when
the gap-filling has to happen **before** something else in the pipeline.

A seven-day moving average over a series with holes is not a seven-day moving
average — \`$setWindowFields\` with a \`documents\` window counts documents, so a
missing Tuesday shifts every subsequent window. To compute that correctly on the
server you must densify first, which means the calendar has to exist inside the
pipeline. See recipe 05.

There is also the ordinary cost: this reimplements date arithmetic, timezone
handling and DST in every service that draws a chart.

**A note on \`locf\`.** \`$fill\` also offers \`method: "locf"\` (last observation
carried forward) and \`method: "linear"\`. For revenue, carrying forward would be
a lie — no orders means no money, not "the same as yesterday". For a gauge
reading, carrying forward is exactly right. The choice is about what the missing
data *means*, and it is yours to make.
`.trim()
  },

  seeAlso: ['03-revenue-by-day', '05-running-totals'],

  check (rows, { assert }) {
    assert.ok(rows.length >= 13, 'roughly two weeks of days')

    // The core assertion: consecutive days, no holes.
    for (let i = 1; i < rows.length; i++) {
      const gap = rows[i].day.getTime() - rows[i - 1].day.getTime()
      assert.equal(gap, 86400000, `day ${i} is exactly one day after day ${i - 1}`)
    }

    for (const row of rows) {
      assert.ok(row.day instanceof Date)
      assert.equal(typeof row.revenueCents, 'number', 'no undefined revenue survives $fill')
      assert.equal(typeof row.orders, 'number')
      assert.ok(row.revenueCents >= 0)
      // A filled day has zero orders and zero revenue; a real day has both.
      assert.equal(row.orders === 0, row.revenueCents === 0, 'orders and revenue agree about emptiness')
    }
  }
}
