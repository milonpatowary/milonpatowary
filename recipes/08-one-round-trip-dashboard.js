'use strict'

const WINDOW_START = new Date('2025-03-01T00:00:00Z')
const WINDOW_END = new Date('2025-04-01T00:00:00Z')

module.exports = {
  id: '08-one-round-trip-dashboard',
  title: 'A whole dashboard in one round trip',
  summary: '$facet answers a whole dashboard from one consistent snapshot.',
  level: 'intermediate',
  tags: ['facet', 'reporting'],
  collection: 'orders',

  problem: `
A dashboard usually needs six unrelated numbers over the same set of documents:
a headline total, a breakdown by channel, a top-ten list, a histogram.

The obvious implementation is six queries. \`$facet\` runs them as six
sub-pipelines over **one** shared input, in one round trip, against one
consistent snapshot of the data — so the totals cannot disagree with the
breakdown because something changed between queries.
`.trim(),

  pipeline: [
    // Everything before $facet is shared work. Filter here, once, rather than
    // repeating the same $match inside every branch.
    {
      $match: {
        status: 'paid',
        placedAt: { $gte: WINDOW_START, $lt: WINDOW_END }
      }
    },

    {
      $facet: {
        headline: [
          {
            $group: {
              _id: null,
              orders: { $sum: 1 },
              revenueCents: { $sum: '$totalCents' },
              customers: { $addToSet: '$customerId' }
            }
          },
          {
            $project: {
              _id: 0,
              orders: 1,
              revenueCents: 1,
              customers: { $size: '$customers' }
            }
          }
        ],

        byChannel: [
          { $group: { _id: '$channel', orders: { $sum: 1 }, revenueCents: { $sum: '$totalCents' } } },
          { $sort: { revenueCents: -1, _id: 1 } }
        ],

        topOrders: [
          { $sort: { totalCents: -1, _id: 1 } },
          { $limit: 5 },
          { $project: { _id: 1, totalCents: 1, channel: 1 } }
        ],

        // $bucket needs boundaries that cover the data; anything outside them
        // goes to `default`, and without a `default` the stage errors.
        orderSizeHistogram: [
          {
            $bucket: {
              groupBy: '$totalCents',
              boundaries: [0, 5000, 20000, 50000, 100000],
              default: '100000+',
              output: { count: { $sum: 1 }, revenueCents: { $sum: '$totalCents' } }
            }
          }
        ]
      }
    },

    // Every facet returns an array. The headline is a single row, so unwrap it.
    { $set: { headline: { $first: '$headline' } } }
  ],

  walkthrough: [
    { stage: '$match', why: 'Shared by every branch. Work done before $facet happens once; work inside it happens per branch.' },
    { stage: '$facet', why: 'Four independent sub-pipelines over the same input documents.' },
    { stage: '$bucket', why: 'A histogram with explicit boundaries. `default` catches everything above the last boundary — without it, an out-of-range value is an error.' },
    { stage: '$set', why: '$first unwraps the single-row headline facet, since every facet returns an array.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { status: 1, placedAt: 1 },
      why: `
Serves the shared \`$match\`. This is the only stage an index can help with — once
\`$facet\` starts, every branch works from the same in-memory stream.

That is also the stage to keep an eye on. \`$facet\` buffers its input, and each
branch is subject to the 100 MB per-stage memory limit. Narrow the input first.
`.trim()
    }
  ],

  antipattern: {
    title: 'Using $facet to paginate and count',
    code: `{ $facet: {
    rows:  [ { $skip: 200 }, { $limit: 20 } ],
    total: [ { $count: "n" } ]
} }`,
    why: `
This is the most-copied \`$facet\` snippet on the internet and it is usually the
wrong tool.

\`$facet\` cannot use an index for either branch, so the \`total\` branch counts by
streaming every matching document through the stage. A plain
\`countDocuments()\` can often answer from an index alone, without touching the
documents at all — and it can run concurrently with the page query.

The \`$skip\` is its own problem; see recipe 12.

Use \`$facet\` when the branches genuinely share expensive upstream work and you
need them consistent with each other. Do not use it as a way to bundle two
unrelated queries into one call.
`.trim()
  },

  seeAlso: ['12-pagination-that-scales', '02-filter-before-you-group'],

  check (rows, { assert, dataset }) {
    assert.equal(rows.length, 1, '$facet always returns exactly one document')
    const [result] = rows

    const inWindow = dataset.orders.filter(
      (o) => o.status === 'paid' && o.placedAt >= WINDOW_START && o.placedAt < WINDOW_END
    )

    assert.equal(result.headline.orders, inWindow.length, 'headline order count')
    assert.equal(
      result.headline.revenueCents,
      inWindow.reduce((sum, o) => sum + o.totalCents, 0),
      'headline revenue'
    )
    assert.equal(
      result.headline.customers,
      new Set(inWindow.map((o) => o.customerId)).size,
      'distinct customers'
    )

    // The branches must agree with each other. This is the property $facet buys
    // you, so it is the property worth asserting.
    assert.equal(
      result.byChannel.reduce((sum, c) => sum + c.orders, 0),
      result.headline.orders,
      'channel counts sum to the headline'
    )
    assert.equal(
      result.byChannel.reduce((sum, c) => sum + c.revenueCents, 0),
      result.headline.revenueCents,
      'channel revenue sums to the headline'
    )
    assert.equal(
      result.orderSizeHistogram.reduce((sum, b) => sum + b.count, 0),
      result.headline.orders,
      'every order lands in exactly one histogram bucket'
    )

    assert.equal(result.topOrders.length, 5)
    const totals = result.topOrders.map((o) => o.totalCents)
    assert.deepEqual(totals, [...totals].sort((a, b) => b - a), 'top orders sorted desc')
    assert.equal(
      totals[0],
      Math.max(...inWindow.map((o) => o.totalCents)),
      'the first row really is the largest order'
    )
  }
}
