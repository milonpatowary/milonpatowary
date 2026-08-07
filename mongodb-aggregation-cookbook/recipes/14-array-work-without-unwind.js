'use strict'

module.exports = {
  id: '14-array-work-without-unwind',
  title: 'Array work without $unwind',
  summary: '$filter, $map and $reduce instead of exploding documents and putting them back.',
  level: 'intermediate',
  tags: ['arrays', 'performance'],
  collection: 'orders',

  problem: `
\`$unwind\` followed by \`$group\` on \`_id\` is the most common shape in aggregation
pipelines, and often the most wasteful. It explodes each document into one per
array element, then painstakingly puts it back together — multiplying the
document count by the average array length in between.

When the answer is *per document* rather than *across documents*, the array
operators — \`$filter\`, \`$map\`, \`$reduce\`, \`$sum\` over an array — do it in place,
with no explosion and no reassembly.
`.trim(),

  pipeline: [
    { $match: { status: 'paid' } },

    {
      $set: {
        // $sum over an array expression, no $unwind needed.
        itemCount: { $sum: '$items.quantity' },
        distinctProducts: { $size: '$items' },

        // Just the audio line items, still nested.
        audioItems: {
          $filter: {
            input: '$items',
            as: 'item',
            cond: { $eq: ['$$item.category', 'audio'] }
          }
        },

        // $reduce is the fold. This one accumulates a running total across the
        // line items without flattening the document.
        computedTotalCents: {
          $reduce: {
            input: '$items',
            initialValue: 0,
            in: {
              $add: [
                '$$value',
                { $multiply: ['$$this.quantity', '$$this.unitPriceCents'] }
              ]
            }
          }
        },

        // The most expensive single line, found in place.
        largestLineCents: {
          $max: {
            $map: {
              input: '$items',
              as: 'item',
              in: { $multiply: ['$$item.quantity', '$$item.unitPriceCents'] }
            }
          }
        }
      }
    },

    {
      $set: {
        audioSpendCents: {
          $reduce: {
            input: '$audioItems',
            initialValue: 0,
            in: {
              $add: ['$$value', { $multiply: ['$$this.quantity', '$$this.unitPriceCents'] }]
            }
          }
        },
        // A cheap integrity check: the stored total should equal the recomputed
        // one. Any row where this is false is a data bug worth knowing about.
        totalsAgree: { $eq: ['$computedTotalCents', '$totalCents'] }
      }
    },

    { $match: { audioSpendCents: { $gt: 0 } } },
    {
      $project: {
        _id: 1,
        itemCount: 1,
        distinctProducts: 1,
        totalCents: 1,
        computedTotalCents: 1,
        totalsAgree: 1,
        audioSpendCents: 1,
        largestLineCents: 1
      }
    },
    { $sort: { audioSpendCents: -1, _id: 1 } },
    { $limit: 10 }
  ],

  walkthrough: [
    { stage: '$sum: "$items.quantity"', why: 'A field path into an array yields an array; $sum over it adds the elements. No $unwind.' },
    { stage: '$filter', why: 'Selects elements, keeping them nested. `cond` refers to each element as $$item — the `as` name you chose.' },
    { stage: '$reduce', why: 'A fold. $$value is the accumulator, $$this the current element.' },
    { stage: '$map + $max', why: '$map computes a per-element value; $max collapses the resulting array.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { status: 1 },
      why: `
Serves the opening \`$match\`. The array work is computed per document and cannot
be indexed.

If you filtered on the array *contents* — say \`items.category: "audio"\` — a
multikey index on \`items.category\` would help, and would let the server discard
non-matching orders before any of this ran.
`.trim()
    }
  ],

  antipattern: {
    title: 'Unwinding and regrouping to compute a per-document value',
    code: `[
  { $match: { status: "paid" } },
  { $unwind: "$items" },
  { $group: {
      _id: "$_id",
      itemCount:  { $sum: "$items.quantity" },
      totalCents: { $sum: { $multiply: ["$items.quantity", "$items.unitPriceCents"] } },
      channel:    { $first: "$channel" },      // every other field must be carried
      placedAt:   { $first: "$placedAt" },     // through by hand, one at a time
      customerId: { $first: "$customerId" }
  } }
]`,
    why: `
This produces the right answer and does far more work to get there.

- **It multiplies the document count.** 2,000 orders averaging 1.6 line items
  become 3,200 documents, then collapse back to 2,000. Every one of those is
  allocated and copied.
- **It loses every field you forget.** \`$group\` keeps only what you list, so each
  top-level field needs a \`$first\`. Add a field to the schema later and it
  silently vanishes from this pipeline.
- **It cannot be filtered per element.** Computing audio spend *and* total spend
  in the same pass needs two \`$group\` accumulators with \`$cond\` guards, where
  \`$filter\` just expresses it.

**\`$unwind\` is still the right tool** when you need to aggregate *across*
documents at element granularity — "total units sold per product across all
orders" genuinely needs one row per line item, which is exactly what recipe 01
does. The rule: unwind when the final grouping key comes from inside the array;
use array operators when the answer belongs to the document.
`.trim()
  },

  seeAlso: ['01-top-n-per-group', '07-lookup-with-a-pipeline'],

  check (rows, { assert, dataset }) {
    assert.ok(rows.length > 0 && rows.length <= 10)

    const ordersById = new Map(dataset.orders.map((o) => [o._id, o]))

    for (const row of rows) {
      const order = ordersById.get(row._id)
      assert.ok(order, `${row._id} is a real order`)

      assert.equal(
        row.itemCount,
        order.items.reduce((sum, i) => sum + i.quantity, 0),
        `${row._id} item count`
      )
      assert.equal(row.distinctProducts, order.items.length, `${row._id} line count`)

      const expectedTotal = order.items.reduce(
        (sum, i) => sum + i.quantity * i.unitPriceCents,
        0
      )
      assert.equal(row.computedTotalCents, expectedTotal, `${row._id} recomputed total`)
      assert.equal(row.totalCents, expectedTotal, `${row._id} stored total agrees`)
      assert.equal(row.totalsAgree, true, `${row._id} integrity check passes`)

      const expectedAudio = order.items
        .filter((i) => i.category === 'audio')
        .reduce((sum, i) => sum + i.quantity * i.unitPriceCents, 0)
      assert.equal(row.audioSpendCents, expectedAudio, `${row._id} audio spend`)
      assert.ok(expectedAudio > 0, 'only orders containing audio are returned')

      assert.equal(
        row.largestLineCents,
        Math.max(...order.items.map((i) => i.quantity * i.unitPriceCents)),
        `${row._id} largest line`
      )
    }

    const spends = rows.map((r) => r.audioSpendCents)
    assert.deepEqual(spends, [...spends].sort((a, b) => b - a), 'sorted by audio spend desc')
  }
}
