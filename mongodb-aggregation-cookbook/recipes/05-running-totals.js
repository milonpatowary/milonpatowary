'use strict'

const { roundHalfEven, sum } = require('../src/helpers')

const WINDOW_START = new Date('2025-01-01T00:00:00Z')
const WINDOW_END = new Date('2025-02-01T00:00:00Z')

module.exports = {
  id: '05-running-totals',
  title: 'Running totals and moving averages',
  summary: '$setWindowFields for cumulative totals, moving averages and day-over-day change.',
  level: 'intermediate',
  tags: ['time-series', 'windows'],
  collection: 'orders',
  minServerVersion: '5.0',

  problem: `
Cumulative revenue, a seven-day moving average, "how does today compare with
yesterday" — all three are window functions, and before MongoDB 5.0 all three
meant pulling the series into the application.

\`$setWindowFields\` computes a value for each document from a *window* of the
documents around it, without collapsing them the way \`$group\` does. Every row
survives; each one just gains a field that knows about its neighbours.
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
        revenueCents: { $sum: '$totalCents' }
      }
    },
    { $project: { _id: 0, day: '$_id', revenueCents: 1 } },
    { $sort: { day: 1 } },

    // Fill first. A documents-based window counts documents, so a missing day
    // would quietly make the "7-day" average span nine calendar days.
    { $densify: { field: 'day', range: { step: 1, unit: 'day', bounds: 'full' } } },
    { $fill: { sortBy: { day: 1 }, output: { revenueCents: { value: 0 } } } },

    {
      $setWindowFields: {
        // partitionBy would restart the totals per group — per country, say.
        // Omitted here, so the whole series is one partition.
        sortBy: { day: 1 },
        output: {
          cumulativeCents: {
            $sum: '$revenueCents',
            window: { documents: ['unbounded', 'current'] }
          },
          sevenDayAvgCents: {
            $avg: '$revenueCents',
            // -6 through current inclusive is seven documents, not eight.
            window: { documents: [-6, 'current'] }
          },
          previousDayCents: {
            $shift: { output: '$revenueCents', by: -1, default: 0 }
          }
        }
      }
    },
    {
      $set: {
        sevenDayAvgCents: { $round: ['$sevenDayAvgCents', 0] },
        changeVsPreviousCents: { $subtract: ['$revenueCents', '$previousDayCents'] }
      }
    },
    { $sort: { day: 1 } }
  ],

  walkthrough: [
    { stage: '$group / $project', why: 'Daily revenue, as in recipe 03.' },
    { stage: '$densify / $fill', why: 'Guarantees one document per calendar day, so a document-counted window is also a day-counted window.' },
    { stage: '$setWindowFields', why: 'Three windows over the same sorted series: cumulative from the start, a trailing seven, and the single previous row.' },
    { stage: '$set', why: 'Rounds the average and derives the day-over-day change.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { status: 1, placedAt: 1 },
      why: 'Serves the opening $match. Window stages operate on the grouped series, so no index applies.'
    }
  ],

  antipattern: {
    title: 'A range window when you meant a document window',
    code: `window: { range: [-6, "current"], unit: "day" }   // 7 days of *time*
window: { documents: [-6, "current"] }            // 7 *documents*`,
    why: `
Both are correct; they answer different questions, and picking the wrong one
produces a plausible number that is quietly wrong.

- \`documents\` counts **rows**. Seven rows is seven days *only if* every day has
  a row — which is exactly why this recipe densifies first.
- \`range\` counts **values of the sort field**. With \`unit: "day"\` it spans seven
  calendar days regardless of how many documents fall inside, so it is correct
  on a sparse series without densifying.

If you are not densifying, use \`range\`. If you have densified, either works and
\`documents\` is cheaper.

The off-by-one is worth stating too: \`[-6, "current"]\` is seven documents.
\`[-7, "current"]\` is eight.
`.trim()
  },

  seeAlso: ['04-fill-the-gaps', '03-revenue-by-day'],

  check (rows, { assert }) {
    assert.ok(rows.length >= 28, 'a month of consecutive days')

    let expectedCumulative = 0
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      expectedCumulative += row.revenueCents

      assert.equal(row.cumulativeCents, expectedCumulative, `cumulative total at row ${i}`)

      // Recompute the trailing average independently.
      const windowRows = rows.slice(Math.max(0, i - 6), i + 1)
      const expectedAvg = roundHalfEven(
        sum(windowRows.map((r) => r.revenueCents)) / windowRows.length
      )
      assert.equal(row.sevenDayAvgCents, expectedAvg, `seven-day average at row ${i}`)
      assert.ok(windowRows.length <= 7, 'the window never exceeds seven documents')

      const expectedPrevious = i === 0 ? 0 : rows[i - 1].revenueCents
      assert.equal(row.previousDayCents, expectedPrevious, `previous day at row ${i}`)
      assert.equal(row.changeVsPreviousCents, row.revenueCents - expectedPrevious)
    }

    assert.equal(
      rows[rows.length - 1].cumulativeCents,
      rows.reduce((sum, r) => sum + r.revenueCents, 0),
      'the final cumulative value equals the total'
    )
  }
}
