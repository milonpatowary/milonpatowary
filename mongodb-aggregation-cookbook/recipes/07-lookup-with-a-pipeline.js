'use strict'

const SINCE = new Date('2025-05-01T00:00:00Z')

module.exports = {
  id: '07-lookup-with-a-pipeline',
  title: 'Joining less: $lookup with a sub-pipeline',
  summary: 'Filter and aggregate inside the join with a correlated sub-pipeline.',
  level: 'advanced',
  tags: ['joins', 'performance'],
  collection: 'customers',
  minServerVersion: '5.0',

  problem: `
The \`localField\`/\`foreignField\` form of \`$lookup\` pulls **whole matching
documents** into an array on every input document. For a one-to-many join —
a customer and their orders — that array can be enormous, and the 16 MB document
limit is a real ceiling, not a theoretical one.

The sub-pipeline form lets you filter, project and aggregate *inside* the join,
so only what you need crosses over. Instead of joining 400 orders and counting
them afterwards, you join a single document containing the count.
`.trim(),

  pipeline: [
    { $match: { tier: 'enterprise' } },

    {
      $lookup: {
        from: 'orders',
        // `let` exposes fields of the outer document to the sub-pipeline.
        // Inside, they are $$variables; the sub-pipeline's own fields are $fields.
        // Mixing those two up is the most common mistake in this stage.
        let: { customer: '$_id' },
        pipeline: [
          {
            $match: {
              // A correlated join needs $expr — plain query syntax cannot see
              // $$variables. Note $eq takes an array here, not an object.
              $expr: {
                $and: [
                  { $eq: ['$customerId', '$$customer'] },
                  { $eq: ['$status', 'paid'] },
                  { $gte: ['$placedAt', SINCE] }
                ]
              }
            }
          },
          // Aggregate inside the join. One document comes back per customer
          // instead of one per order.
          {
            $group: {
              _id: null,
              orders: { $sum: 1 },
              revenueCents: { $sum: '$totalCents' },
              lastOrderAt: { $max: '$placedAt' }
            }
          },
          { $project: { _id: 0 } }
        ],
        as: 'recent'
      }
    },

    // The group produces at most one document, so the array holds 0 or 1.
    // $ifNull turns "no recent orders" into zeros rather than a missing field.
    {
      $set: {
        recent: {
          $ifNull: [
            { $first: '$recent' },
            { orders: 0, revenueCents: 0, lastOrderAt: null }
          ]
        }
      }
    },
    {
      $project: {
        _id: 1,
        name: 1,
        country: 1,
        recentOrders: '$recent.orders',
        recentRevenueCents: '$recent.revenueCents',
        lastOrderAt: '$recent.lastOrderAt'
      }
    },
    { $sort: { recentRevenueCents: -1, _id: 1 } },
    { $limit: 10 }
  ],

  walkthrough: [
    { stage: '$match', why: 'Only enterprise customers reach the join, so only they cost a foreign query.' },
    { stage: '$lookup.let', why: 'Binds the outer _id to $$customer for the sub-pipeline.' },
    { stage: '$lookup.pipeline $match', why: '$expr is required to compare against a $$variable. Filtering here means unmatched orders never cross into the parent document.' },
    { stage: '$lookup.pipeline $group', why: 'Reduces potentially hundreds of orders to one summary document before it leaves the join.' },
    { stage: '$set', why: '$first unwraps the 0-or-1 array; $ifNull supplies zeros for customers with no recent orders.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { customerId: 1, status: 1, placedAt: 1 },
      why: `
This is the index the sub-pipeline lives or dies by. Equality on \`customerId\`
and \`status\`, then the \`placedAt\` range — ESR again.

A correlated \`$lookup\` runs its sub-pipeline once per input document. Fifty
enterprise customers means fifty executions; without this index each one scans
every order in the collection.
`.trim()
    },
    {
      collection: 'customers',
      keys: { tier: 1 },
      why: 'Serves the opening $match.'
    }
  ],

  antipattern: {
    title: 'Joining everything, then counting',
    code: `[
  { $match: { tier: "enterprise" } },
  { $lookup: { from: "orders", localField: "_id",
               foreignField: "customerId", as: "orders" } },
  { $set: { recentOrders: { $size: { $filter: {
      input: "$orders",
      cond: { $and: [ { $eq: ["$$this.status", "paid"] },
                      { $gte: ["$$this.placedAt", SINCE] } ] }
  } } } } }
]`,
    why: `
Every order a customer has ever placed is copied into an array on that customer's
document, and *then* filtered down to the handful that mattered.

- **It can fail outright.** The joined document must fit in 16 MB. A customer
  with a long history will breach that, and the error arrives in production
  rather than in testing, because your test fixtures have five orders per
  customer and your best customer has nine thousand.
- **It moves data for nothing.** Whole order documents cross the join so that
  \`$size\` can count them.

Filter inside the join. The sub-pipeline form exists for exactly this.
`.trim()
  },

  seeAlso: ['06-lookup-basics', '14-array-work-without-unwind'],

  check (rows, { assert, dataset }) {
    assert.ok(rows.length > 0 && rows.length <= 10)

    const enterprise = new Set(
      dataset.customers.filter((c) => c.tier === 'enterprise').map((c) => c._id)
    )
    for (const row of rows) {
      assert.ok(enterprise.has(row._id), `${row._id} is an enterprise customer`)
    }

    const revenues = rows.map((r) => r.recentRevenueCents)
    assert.deepEqual(revenues, [...revenues].sort((a, b) => b - a), 'sorted by revenue desc')

    // Recompute the join independently.
    for (const row of rows) {
      const matching = dataset.orders.filter(
        (o) => o.customerId === row._id && o.status === 'paid' && o.placedAt >= SINCE
      )
      assert.equal(row.recentOrders, matching.length, `${row._id} order count`)
      assert.equal(
        row.recentRevenueCents,
        matching.reduce((sum, o) => sum + o.totalCents, 0),
        `${row._id} revenue`
      )

      if (matching.length === 0) {
        assert.equal(row.lastOrderAt, null, 'no orders means no last order date')
      } else {
        const latest = Math.max(...matching.map((o) => o.placedAt.getTime()))
        assert.equal(row.lastOrderAt.getTime(), latest, `${row._id} last order date`)
      }
    }
  }
}
