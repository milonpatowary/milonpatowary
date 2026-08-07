'use strict'

const { roundHalfEven } = require('../src/helpers')

const Q2_START = new Date('2025-04-01T00:00:00Z')
const Q2_END = new Date('2025-07-01T00:00:00Z')

module.exports = {
  id: '02-filter-before-you-group',
  title: 'Filter before you group',
  summary: 'Why $match must come first, and the ESR rule for the index behind it.',
  level: 'beginner',
  tags: ['performance', 'indexes', 'grouping'],
  collection: 'orders',

  problem: `
The single highest-value habit in aggregation: **put \`$match\` first, and make an
index serve it.**

Only a \`$match\` (or \`$sort\`) at the very front of a pipeline can use an index.
Once any other stage runs, the documents flowing through are no longer the
documents on disk, and the query planner has nothing left to seek with. A
\`$match\` in the middle is a filter over a stream; a \`$match\` at the front is an
index seek.

The same query, with the same result, can differ by orders of magnitude on that
detail alone.
`.trim(),

  pipeline: [
    // Front of the pipeline, so the index below can serve it.
    {
      $match: {
        status: 'paid',
        placedAt: { $gte: Q2_START, $lt: Q2_END }
      }
    },
    {
      $group: {
        _id: '$channel',
        orders: { $sum: 1 },
        revenueCents: { $sum: '$totalCents' },
        averageOrderCents: { $avg: '$totalCents' }
      }
    },
    // Round after aggregating, never before — averaging rounded numbers and
    // rounding an average are different results.
    //
    // $round rounds a halfway value to the nearest EVEN number (0.5 → 0,
    // 2.5 → 2), which is not what JavaScript's Math.round does. See the note
    // below the anti-pattern.
    {
      $set: {
        averageOrderCents: { $round: ['$averageOrderCents', 0] }
      }
    },
    { $sort: { revenueCents: -1 } }
  ],

  walkthrough: [
    { stage: '$match', why: 'First, so it can use an index. Both predicates are in one stage — splitting them into two $match stages would leave the second one un-indexed.' },
    { stage: '$group', why: 'Runs over the surviving documents only. On this dataset that is roughly a quarter of the collection.' },
    { stage: '$set', why: 'Rounds the average after it has been computed.' },
    { stage: '$sort', why: 'Sorts three grouped rows, not the collection.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { status: 1, placedAt: 1 },
      why: `
Equality first, then range — the "ESR" rule (Equality, Sort, Range).

\`status\` is an equality match, so it goes first and narrows the index scan to a
contiguous span. \`placedAt\` is a range, so it goes last, where it can be walked
in order. Reverse them and the index still gets used, but the server scans every
order in the date range and discards the non-paid ones instead of never reading
them at all.
`.trim()
    }
  ],

  antipattern: {
    title: 'Grouping first, filtering after',
    code: `[
  { $group: { _id: { channel: "$channel", status: "$status" },
              revenueCents: { $sum: "$totalCents" } } },
  { $match: { "_id.status": "paid" } }        // too late to use an index
]`,
    why: `
This reads and groups **every order in the collection**, then throws most of the
result away. The \`$match\` cannot use an index because \`$group\` has already
replaced the documents with synthesised ones.

It is easy to write this by accident when a filter is added to an existing
pipeline: appending a \`$match\` is the smallest diff, and it is the wrong one.
When you add a filter, move it as far forward as it can correctly go.

Verify rather than assume — run \`explain("executionStats")\` and compare
\`totalDocsExamined\` against \`nReturned\`. If the first is far larger than the
second, the server is reading documents to throw them away. See recipe 16.

---

**Aside: \`$round\` is not \`Math.round\`.**

\`$round\` rounds a value that sits exactly halfway to the nearest **even**
number, which is the IEEE 754 default and the convention most financial systems
specify — rounding every half upwards biases a large set of values upwards.

| value | \`$round\` | \`Math.round\` |
|---|---|---|
| 0.5 | 0 | 1 |
| 1.5 | 2 | 2 |
| 2.5 | **2** | **3** |

They agree on nearly every input, which is what makes this worth knowing: a
test that predicts \`$round\` output with \`Math.round\` passes until one row lands
exactly on a half. This recipe's own test was written that way first, and this
dataset was the thing that caught it.
`.trim()
  },

  seeAlso: ['16-reading-explain', '03-revenue-by-day'],

  engineNotes: {
    mingo: {
      skipCheck: true,
      why: `
mingo's \`$round\` disagrees with the server on this data.

Its implementation computes the fractional part as
\`parseFloat((num - Math.trunc(num)).toFixed(precision + 1))\`. At precision 0
that is \`.toFixed(1)\`, so a fraction of 0.4619 becomes 0.5 — and the
round-half-to-even branch then rounds *up* because the integer part is odd.
This channel's average is 55839.46, which mingo returns as 55840.

Any value whose fraction falls in [0.45, 0.55) with an odd integer part is
affected. The pipeline is correct and the expected value in \`check\` is correct;
only the mingo run is wrong, so its assertions are skipped and the recipe is
verified under \`ENGINE=mongo\`.
`.trim()
    }
  },

  check (rows, { assert, dataset }) {
    assert.deepEqual(
      rows.map((r) => r._id).sort(),
      ['api', 'mobile', 'web'],
      'one row per channel'
    )

    const revenues = rows.map((r) => r.revenueCents)
    assert.deepEqual(revenues, [...revenues].sort((a, b) => b - a), 'sorted by revenue desc')

    // Independent recomputation in plain JavaScript.
    const expected = new Map()
    for (const order of dataset.orders) {
      if (order.status !== 'paid') continue
      if (order.placedAt < Q2_START || order.placedAt >= Q2_END) continue
      const current = expected.get(order.channel) || { orders: 0, revenueCents: 0 }
      current.orders += 1
      current.revenueCents += order.totalCents
      expected.set(order.channel, current)
    }

    for (const row of rows) {
      const want = expected.get(row._id)
      assert.ok(want, `${row._id} is a channel that exists in the data`)
      assert.equal(row.orders, want.orders, `${row._id} order count`)
      assert.equal(row.revenueCents, want.revenueCents, `${row._id} revenue`)
      // roundHalfEven, not Math.round — see the note in the anti-pattern.
      assert.equal(
        row.averageOrderCents,
        roundHalfEven(want.revenueCents / want.orders),
        `${row._id} average order value`
      )
    }
  }
}
