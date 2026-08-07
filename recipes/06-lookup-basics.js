'use strict'

module.exports = {
  id: '06-lookup-basics',
  title: '$lookup, and the index you must not forget',
  summary: 'The foreign-field index that decides whether a join is usable at all.',
  level: 'intermediate',
  tags: ['joins'],
  collection: 'orders',

  problem: `
\`$lookup\` joins another collection. The mechanics are simple; the failure mode
is not.

For **every** document arriving at the stage, the server runs a query against the
foreign collection. Without an index on the foreign field, that is one collection
scan per input document. A join that is instant against 100 orders and unusable
against 100,000 is almost always this.

The other half of the recipe is remembering that \`$lookup\` always produces an
**array**, even when you know there is at most one match.
`.trim(),

  pipeline: [
    { $match: { status: 'paid', totalCents: { $gte: 80000 } } },

    {
      $lookup: {
        from: 'customers',
        localField: 'customerId',
        foreignField: '_id',
        as: 'customer'
      }
    },

    // $lookup returns an array. Here the join is on _id so there is at most one
    // match, and unwinding is safe — but say so explicitly.
    //
    // preserveNullAndEmptyArrays is the difference between a LEFT JOIN and an
    // INNER JOIN. Left at the default (false), an order whose customer was
    // deleted silently disappears from the result, which is how "the totals do
    // not add up" bugs are born.
    {
      $unwind: {
        path: '$customer',
        preserveNullAndEmptyArrays: true
      }
    },

    {
      $project: {
        _id: 1,
        placedAt: 1,
        totalCents: 1,
        // $ifNull gives orphaned orders a visible marker rather than a missing
        // field that reads as a bug downstream.
        customerName: { $ifNull: ['$customer.name', '(deleted customer)'] },
        country: { $ifNull: ['$customer.country', null] },
        tier: { $ifNull: ['$customer.tier', null] }
      }
    },
    { $sort: { totalCents: -1, _id: 1 } },
    { $limit: 10 }
  ],

  walkthrough: [
    { stage: '$match', why: 'Cut the input down *before* the join. Every document that reaches $lookup costs a foreign query, so this stage directly controls the cost of the next one.' },
    { stage: '$lookup', why: 'Joins customers on _id. Produces an array field named by `as`.' },
    { stage: '$unwind', why: 'Flattens the single-element array. preserveNullAndEmptyArrays keeps orders whose customer is missing.' },
    { stage: '$project', why: 'Selects the few fields wanted and names the orphan case explicitly.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { status: 1, totalCents: -1 },
      why: 'Serves the opening $match and its range.'
    },
    {
      collection: 'customers',
      keys: { _id: 1 },
      why: `
Already there — \`_id\` is indexed automatically. That is precisely why joining on
\`_id\` is fast and why joining on anything else needs a deliberate index.

If this joined on \`customers.email\`, an index on \`email\` would be **mandatory**,
not an optimisation. Check the foreign field every time you write a \`$lookup\`.
`.trim()
    }
  ],

  antipattern: {
    title: 'Joining first and filtering after',
    code: `[
  { $lookup: { from: "customers", localField: "customerId",
               foreignField: "_id", as: "customer" } },
  { $unwind: "$customer" },
  { $match: { status: "paid", totalCents: { $gte: 80000 } } }   // after the join
]`,
    why: `
Same result, wildly more work: this joins **every order in the collection** and
then discards the ones it did not want. The \`$match\` also cannot use an index
any more, because \`$lookup\` has already reshaped the documents.

The rule is the same one as recipe 02, with more at stake — here each surplus
document costs a whole extra query.

Note also the bare \`$unwind: "$customer"\`. That form defaults
\`preserveNullAndEmptyArrays\` to false, so any order whose customer row is
missing vanishes. If you meant an inner join, write it deliberately; if you did
not, this is a silent data-loss bug that only appears once something gets
deleted in production.
`.trim()
  },

  seeAlso: ['07-lookup-with-a-pipeline', '02-filter-before-you-group'],

  check (rows, { assert, dataset }) {
    assert.equal(rows.length, 10, 'limited to 10')

    const totals = rows.map((r) => r.totalCents)
    assert.deepEqual(totals, [...totals].sort((a, b) => b - a), 'sorted by total desc')

    const customersById = new Map(dataset.customers.map((c) => [c._id, c]))
    const ordersById = new Map(dataset.orders.map((o) => [o._id, o]))

    for (const row of rows) {
      const order = ordersById.get(row._id)
      assert.ok(order, `${row._id} is a real order`)
      assert.equal(order.status, 'paid')
      assert.ok(order.totalCents >= 80000, 'meets the threshold')
      assert.equal(row.totalCents, order.totalCents)

      const customer = customersById.get(order.customerId)
      assert.equal(row.customerName, customer.name, 'joined the right customer')
      assert.equal(row.country, customer.country)
      assert.equal(row.tier, customer.tier)

      assert.equal(Array.isArray(row.customer), false, '$unwind flattened the array away')
    }

    // The 10 returned really are the 10 largest.
    const expectedTop = dataset.orders
      .filter((o) => o.status === 'paid' && o.totalCents >= 80000)
      .sort((a, b) => b.totalCents - a.totalCents || a._id.localeCompare(b._id))
      .slice(0, 10)
      .map((o) => o._id)
    assert.deepEqual(rows.map((r) => r._id), expectedTop, 'exactly the top 10 by value')
  }
}
