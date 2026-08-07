'use strict'

// Where the previous page ended. In a real API this is an opaque cursor the
// client sends back, not something it constructs.
const AFTER = { placedAt: new Date('2025-01-04T12:00:00Z'), _id: 'o00042' }

module.exports = {
  id: '12-pagination-that-scales',
  title: 'Pagination that does not get slower',
  summary: 'Keyset pagination, which costs the same at page 500 as at page 1.',
  level: 'intermediate',
  tags: ['pagination', 'performance', 'indexes'],
  collection: 'orders',

  problem: `
\`$skip\` reads and discards every document it skips. Page 1 is instant, page 500
reads 10,000 documents to return 20, and nobody notices until a customer with a
lot of data complains.

Keyset pagination — "give me the next 20 **after this point**" — is a range query.
The index seeks straight to the position, so page 500 costs exactly what page 1
costs.

It has a second, less obvious advantage: it does not skip or duplicate rows when
the underlying data changes between pages, which offset pagination silently does.
`.trim(),

  pipeline: [
    {
      $match: {
        status: 'paid',
        // The compound "greater than" that makes this work. Comparing the sort
        // key alone is not enough — two orders can share a timestamp, and then
        // one of them is silently skipped or repeated. The tiebreak on _id makes
        // the ordering total.
        $or: [
          { placedAt: { $gt: AFTER.placedAt } },
          { placedAt: AFTER.placedAt, _id: { $gt: AFTER._id } }
        ]
      }
    },
    // Must match the index and the $or above, in the same order.
    { $sort: { placedAt: 1, _id: 1 } },
    { $limit: 20 },
    { $project: { _id: 1, placedAt: 1, totalCents: 1, channel: 1 } }
  ],

  walkthrough: [
    { stage: '$match', why: 'The $or expresses "after (placedAt, _id)" as a range the index can seek to. No documents before the cursor are read at all.' },
    { stage: '$sort', why: 'Same key order as the index, so the sort is free — the index already returns rows in this order.' },
    { stage: '$limit', why: 'With a sorted index scan the server stops after 20 rows rather than sorting the whole match.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { status: 1, placedAt: 1, _id: 1 },
      why: `
Equality on \`status\`, then the sort key, then the tiebreak — matching the
\`$match\` and \`$sort\` exactly.

Get this index right and the pipeline is a seek plus a 20-row scan, at any depth.
Get it wrong and it silently falls back to sorting the full match set, which
looks fine in development and falls over in production.
`.trim()
    }
  ],

  antipattern: {
    title: '$skip and $limit',
    code: `[
  { $match: { status: "paid" } },
  { $sort:  { placedAt: 1 } },
  { $skip:  9980 },              // reads and throws away 9,980 documents
  { $limit: 20 }
]`,
    why: `
Two distinct problems.

**It gets slower with depth.** \`$skip\` has no way to jump ahead; the server walks
the index and discards. Cost grows linearly with the page number, so the users
who paginate deepest — the ones with the most data — get the worst experience.

**It skips and duplicates rows.** Between fetching page 1 and page 2, a new order
arrives and shifts everything down by one. The row that was last on page 1 is now
first on page 2, and the user sees it twice. Delete a row instead, and one row is
never shown at all. Offset pagination over changing data is not consistent, and
no amount of tuning fixes that.

**When \`$skip\` is still right:** jumping to an arbitrary page number ("go to page
7") is something keyset pagination genuinely cannot do. If the UI needs numbered
pages, \`$skip\` is the tool — just bound how deep it can go.

Note also the missing \`_id\` tiebreak in the \`$sort\` above. Without a total
ordering, two orders sharing a \`placedAt\` can come back in either order, so even
the pages you do get are not stable.
`.trim()
  },

  seeAlso: ['16-reading-explain', '08-one-round-trip-dashboard'],

  check (rows, { assert, dataset }) {
    assert.equal(rows.length, 20, 'a full page')

    for (let i = 1; i < rows.length; i++) {
      const previous = rows[i - 1]
      const current = rows[i]
      const ordered =
        current.placedAt > previous.placedAt ||
        (current.placedAt.getTime() === previous.placedAt.getTime() && current._id > previous._id)
      assert.ok(ordered, `row ${i} sorts after row ${i - 1} on (placedAt, _id)`)
    }

    // Every row is strictly after the cursor.
    for (const row of rows) {
      const after =
        row.placedAt > AFTER.placedAt ||
        (row.placedAt.getTime() === AFTER.placedAt.getTime() && row._id > AFTER._id)
      assert.ok(after, `${row._id} is after the cursor`)
    }

    // The page contains exactly what a full independent sort would put there —
    // no gap, no duplicate.
    const expected = dataset.orders
      .filter((o) => o.status === 'paid')
      .filter(
        (o) =>
          o.placedAt > AFTER.placedAt ||
          (o.placedAt.getTime() === AFTER.placedAt.getTime() && o._id > AFTER._id)
      )
      .sort((a, b) => a.placedAt - b.placedAt || a._id.localeCompare(b._id))
      .slice(0, 20)
      .map((o) => o._id)

    assert.deepEqual(rows.map((r) => r._id), expected, 'the page matches an independent sort')
  }
}
