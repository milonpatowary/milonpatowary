'use strict'

module.exports = {
  id: '01-top-n-per-group',
  title: 'The top N in every group',
  summary: 'Two $group stages, and why $topN beats sorting everything.',
  level: 'beginner',
  tags: ['grouping', 'sorting', 'arrays'],
  collection: 'orders',
  minServerVersion: '5.2',

  problem: `
"The three best-selling products in each category" is the shape of question that
sends people back to the application layer — fetch everything, group it in
JavaScript, sort each bucket. It is one pipeline.

The trick is that it takes **two** \`$group\` stages. The first collapses order
line items down to one document per product. The second collapses those into one
document per category, keeping only the best few.
`.trim(),

  pipeline: [
    // Filter first: refunded and pending orders are not sales.
    { $match: { status: 'paid' } },

    // One document per line item, so each product can be counted on its own.
    { $unwind: '$items' },

    // First $group: totals per product.
    {
      $group: {
        _id: { category: '$items.category', productId: '$items.productId' },
        unitsSold: { $sum: '$items.quantity' },
        revenueCents: {
          $sum: { $multiply: ['$items.quantity', '$items.unitPriceCents'] }
        }
      }
    },

    // Second $group: collapse products into their category, keeping the top 3.
    // The productId tiebreak is not decoration — without it, two products with
    // equal sales can swap places between runs and your test becomes flaky.
    {
      $group: {
        _id: '$_id.category',
        topProducts: {
          $topN: {
            n: 3,
            sortBy: { unitsSold: -1, '_id.productId': 1 },
            output: {
              productId: '$_id.productId',
              unitsSold: '$unitsSold',
              revenueCents: '$revenueCents'
            }
          }
        },
        categoryUnits: { $sum: '$unitsSold' }
      }
    },

    { $sort: { _id: 1 } }
  ],

  walkthrough: [
    { stage: '$match', why: 'Drop non-sales before doing any work. With an index on status this never touches the other documents.' },
    { stage: '$unwind', why: 'Each order holds an array of line items. Unwinding gives one document per item so products can be totalled independently.' },
    { stage: '$group (1)', why: 'Totals per (category, product). The compound _id is how you group by more than one field.' },
    { stage: '$group (2)', why: '$topN keeps only the best three per category. It sorts within the group, so the server never has to sort every product globally.' },
    { stage: '$sort', why: 'Group output order is not defined. If you want a stable order, ask for it.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { status: 1 },
      why: 'Lets the opening $match seek instead of scanning. Everything after it is unavoidable work on the surviving documents.'
    }
  ],

  antipattern: {
    title: 'Sorting everything, then slicing',
    code: `[
  { $unwind: "$items" },
  { $group: { _id: { category: "$items.category", productId: "$items.productId" },
              unitsSold: { $sum: "$items.quantity" } } },
  { $sort: { unitsSold: -1 } },                       // sorts every product, globally
  { $group: { _id: "$_id.category",
              topProducts: { $push: "$$ROOT" } } },   // buffers every product per category
  { $project: { topProducts: { $slice: ["$topProducts", 3] } } }
]`,
    why: `
This is the version most people write first, and it works — until it does not.

\`$sort\` before \`$group\` orders *every* product across *every* category to find
three per category. Worse, \`$push: "$$ROOT"\` accumulates every product document
into an array in memory, and only then throws almost all of it away. A group
whose accumulated array exceeds 100 MB fails outright with
\`QueryExceededMemoryLimitNoDiskUseAllowed\`.

\`$topN\` does the same job with a bounded buffer of n per group.

The \`$match\` is missing too — this counts refunded orders as sales.
`.trim()
  },

  seeAlso: ['02-filter-before-you-group', '14-array-work-without-unwind'],

  check (rows, { assert, dataset }) {
    const categories = [...new Set(dataset.products.map((p) => p.category))].sort()
    assert.deepEqual(rows.map((r) => r._id), categories, 'one row per category, sorted')

    for (const row of rows) {
      assert.equal(row.topProducts.length, 3, `${row._id} returns exactly 3 products`)

      const units = row.topProducts.map((p) => p.unitsSold)
      assert.deepEqual(units, [...units].sort((a, b) => b - a), `${row._id} is ordered by unitsSold desc`)

      assert.ok(
        row.categoryUnits >= units.reduce((a, b) => a + b, 0),
        'the category total is at least the sum of its top three'
      )
      for (const p of row.topProducts) {
        assert.ok(p.revenueCents > 0 && Number.isInteger(p.revenueCents), 'revenue is a positive integer')
      }
    }

    // Cross-check the pipeline against a plain JavaScript count of the same
    // thing. If the two disagree, the pipeline is wrong — this is the assertion
    // that would actually catch a bad edit.
    const expected = new Map()
    for (const order of dataset.orders) {
      if (order.status !== 'paid') continue
      for (const item of order.items) {
        const key = `${item.category}|${item.productId}`
        expected.set(key, (expected.get(key) || 0) + item.quantity)
      }
    }
    for (const row of rows) {
      for (const p of row.topProducts) {
        assert.equal(
          p.unitsSold,
          expected.get(`${row._id}|${p.productId}`),
          `${p.productId} unit count matches an independent count`
        )
      }
    }
  }
}
