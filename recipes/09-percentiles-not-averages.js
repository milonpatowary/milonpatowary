'use strict'

module.exports = {
  id: '09-percentiles-not-averages',
  title: 'Percentiles, because the average is lying to you',
  summary: '$percentile, and why the mean hides the requests people complain about.',
  level: 'intermediate',
  tags: ['statistics', 'performance'],
  collection: 'requests',
  minServerVersion: '7.0',

  problem: `
"Average response time: 96ms" is a comforting number and a useless one. It says
nothing about the 4% of requests taking two seconds, and those are the ones
people complain about.

MongoDB 7.0 added \`$percentile\` and \`$median\` as accumulators. Before that this
meant \`$sort\` plus \`$arrayElemAt\` on an array of every value — which works right
up until the array does not fit in memory.

Run this one and compare the \`avgMs\` column against \`p99Ms\`.
`.trim(),

  pipeline: [
    { $match: { statusCode: { $lt: 500 } } },

    {
      $group: {
        _id: '$route',
        requests: { $sum: 1 },
        avgMs: { $avg: '$durationMs' },
        // One $percentile call for several percentiles — asking three times
        // costs three passes.
        percentiles: {
          $percentile: {
            input: '$durationMs',
            p: [0.5, 0.95, 0.99],
            method: 'approximate'
          }
        },
        maxMs: { $max: '$durationMs' }
      }
    },

    {
      $project: {
        _id: 0,
        route: '$_id',
        requests: 1,
        avgMs: { $round: ['$avgMs', 1] },
        p50Ms: { $round: [{ $arrayElemAt: ['$percentiles', 0] }, 1] },
        p95Ms: { $round: [{ $arrayElemAt: ['$percentiles', 1] }, 1] },
        p99Ms: { $round: [{ $arrayElemAt: ['$percentiles', 2] }, 1] },
        maxMs: 1
      }
    },
    { $sort: { p99Ms: -1, route: 1 } }
  ],

  walkthrough: [
    { stage: '$match', why: 'Server errors are excluded — a 500 that failed fast would flatter the latency numbers.' },
    { stage: '$group', why: '$percentile returns an array in the same order as the `p` array you passed.' },
    { stage: '$project', why: '$arrayElemAt pulls each percentile out by position.' },
    { stage: '$sort', why: 'Worst tail latency first, which is the order you want to read it in.' }
  ],

  indexes: [
    {
      collection: 'requests',
      keys: { statusCode: 1, route: 1 },
      why: 'Serves the $match. The percentile computation itself has to see every surviving value — no index avoids that.'
    }
  ],

  antipattern: {
    title: 'Sorting every value into an array to index into it',
    code: `[
  { $sort: { durationMs: 1 } },
  { $group: { _id: "$route", values: { $push: "$durationMs" } } },
  { $project: { p95: { $arrayElemAt: [
      "$values",
      { $floor: { $multiply: [ { $size: "$values" }, 0.95 ] } }
  ] } } }
]`,
    why: `
This is how everyone did it before 7.0, and it still shows up in code today.

- **It can blow the memory limit.** \`$push\` accumulates every measurement into
  one array per group. A group with a few million requests exceeds the 100 MB
  per-stage limit and the pipeline fails.
- **The index arithmetic is subtly wrong.** \`floor(n * 0.95)\` is one of several
  competing definitions of a percentile, and it is off by one at small \`n\`. The
  built-in operator picks a defined method and documents it.

On \`method: "approximate"\`: it uses the t-digest algorithm, which is bounded in
memory and accurate at the tails — which is where you care. MongoDB 7.0 accepts
only \`"approximate"\`; if a future version offers an exact method, it will cost
memory proportional to the input, which is the thing this operator exists to
avoid.
`.trim()
  },

  seeAlso: ['08-one-round-trip-dashboard'],

  engineNotes: {
    mingo: {
      skipCheck: true,
      why: `
mingo's \`$percentile\` is too approximate to assert against on this data.

On a uniform input of 1..100 it is close — [30, 53, 76, 94, 98] against a correct
[25, 50, 75, 95, 99]. On the long-tailed latency distribution in this dataset it
is not: it reports a p50 of 24ms where the true value is about 58ms, and for
\`/api/search\` it returns the same number for p95 and p99.

Skewed distributions are exactly the case percentiles exist for, so the numbers
this recipe produces under mingo should not be read as results. Run it with
\`ENGINE=mongo\` — the server's t-digest implementation is accurate at the tails,
which is the whole point of the operator.

The pipeline itself is unaffected; only the values differ.
`.trim()
    }
  },

  check (rows, { assert, dataset }) {
    const routes = [...new Set(dataset.requests.map((r) => r.route))]
    assert.equal(rows.length, routes.length, 'one row per route')

    for (const row of rows) {
      assert.ok(routes.includes(row.route))
      assert.ok(row.requests > 0)

      // Percentiles must be monotonic. If they are not, the pipeline read them
      // out of the array in the wrong order.
      assert.ok(row.p50Ms <= row.p95Ms, `${row.route}: p50 <= p95`)
      assert.ok(row.p95Ms <= row.p99Ms, `${row.route}: p95 <= p99`)
      assert.ok(row.p99Ms <= row.maxMs, `${row.route}: p99 <= max`)

      // The point of the recipe: with a long tail, the mean sits below p95.
      assert.ok(row.avgMs < row.p95Ms, `${row.route}: the average hides the tail`)

      const expected = dataset.requests.filter(
        (r) => r.route === row.route && r.statusCode < 500
      )
      assert.equal(row.requests, expected.length, `${row.route} request count`)
      assert.equal(row.maxMs, Math.max(...expected.map((r) => r.durationMs)), `${row.route} max`)
    }

    const p99s = rows.map((r) => r.p99Ms)
    assert.deepEqual(p99s, [...p99s].sort((a, b) => b - a), 'sorted by p99 desc')
  }
}
