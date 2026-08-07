'use strict'

const WINDOW_START = new Date('2025-02-01T00:00:00Z')
const WINDOW_END = new Date('2025-03-01T00:00:00Z')

module.exports = {
  id: '16-reading-explain',
  title: 'Reading explain() without reading all of it',
  summary: 'The four numbers in explain() that matter, and the one everyone reads instead.',
  level: 'intermediate',
  tags: ['performance', 'indexes', 'explain'],
  collection: 'orders',
  requiresEngine: 'mongo',

  problem: `
\`explain("executionStats")\` returns several hundred lines of nested JSON, and
almost all of it is noise for the question you actually have: *is this query
using an index, and is it reading more than it returns?*

Four numbers answer that. This recipe is the pipeline; the value is in knowing
where to look.
`.trim(),

  pipeline: [
    {
      $match: {
        status: 'paid',
        placedAt: { $gte: WINDOW_START, $lt: WINDOW_END }
      }
    },
    { $group: { _id: '$channel', orders: { $sum: 1 }, revenueCents: { $sum: '$totalCents' } } },
    { $sort: { revenueCents: -1 } }
  ],

  walkthrough: [
    { stage: 'Run it', why: 'db.orders.aggregate(pipeline).explain("executionStats")' },
    { stage: 'stage / inputStage.stage', why: 'IXSCAN means an index was used. COLLSCAN means every document was read. This is the first thing to look at, and often the last.' },
    { stage: 'nReturned vs totalDocsExamined', why: 'The ratio you care about. Equal is ideal. Ten times larger means the server read ten documents for every one it kept.' },
    { stage: 'totalKeysExamined', why: 'Index entries scanned. Much larger than nReturned means the index is being used but is not selective — usually the wrong key order.' },
    { stage: 'executionTimeMillis', why: 'Read it last. It varies with cache state; the document counts do not.' }
  ],

  indexes: [
    {
      collection: 'orders',
      keys: { status: 1, placedAt: 1 },
      why: `
Equality, then range. With this index in place the \`$match\` becomes an IXSCAN
over a contiguous span and \`totalDocsExamined\` drops to roughly \`nReturned\`.

Try it both ways. \`db.orders.dropIndexes()\`, explain, then create the index and
explain again — the difference in \`totalDocsExamined\` is the entire lesson, and
seeing it on your own data is worth more than reading about it.
`.trim()
    }
  ],

  antipattern: {
    title: 'Trusting executionTimeMillis',
    code: `// run twice, get two different answers
executionTimeMillis: 143   // cold cache
executionTimeMillis: 11    // warm cache, same query, same plan`,
    why: `
Timing is the number everyone reads first and the least stable thing in the
output. It reflects cache state, concurrent load, and what the machine was doing
a second ago. A query can look fine in staging purely because the whole
collection fits in RAM there.

\`totalDocsExamined\` and \`nReturned\` are properties of the *plan*. They do not
move between runs, they do not depend on hardware, and they are what will still
be true when the collection is a hundred times larger.

Two more things worth knowing:

- **\`explain()\` does not always execute the pipeline.** With \`"queryPlanner"\`
  verbosity nothing runs, so there are no execution stats at all. Ask for
  \`"executionStats"\` when you want the counts.
- **Look at the \`$group\` stage too.** If it reports \`usedDisk: true\`, the stage
  exceeded its 100 MB budget and spilled. That is a correctness-adjacent
  performance cliff, and it will not show up in a small test dataset.
`.trim()
  },

  seeAlso: ['02-filter-before-you-group', '12-pagination-that-scales'],

  check (rows, { assert }) {
    assert.deepEqual(rows.map((r) => r._id).sort(), ['api', 'mobile', 'web'])
    const revenues = rows.map((r) => r.revenueCents)
    assert.deepEqual(revenues, [...revenues].sort((a, b) => b - a), 'sorted by revenue desc')
    for (const row of rows) {
      assert.ok(row.orders > 0)
      assert.ok(Number.isInteger(row.revenueCents))
    }
  },

  /**
   * Only meaningful against a real server. The CLI calls this after running the
   * pipeline when the engine supports explain.
   */
  async inspect (engine, { log }) {
    const plan = await engine.explain('orders', this.pipeline, 'executionStats')
    const summary = summarise(plan)

    log('')
    log('  explain() summary')
    log(`    stage               ${summary.stage}`)
    log(`    indexName           ${summary.indexName ?? '(none — collection scan)'}`)
    log(`    nReturned           ${summary.nReturned}`)
    log(`    totalDocsExamined   ${summary.totalDocsExamined}`)
    log(`    totalKeysExamined   ${summary.totalKeysExamined}`)
    log(`    executionTimeMillis ${summary.executionTimeMillis}  (least trustworthy line here)`)

    if (summary.totalDocsExamined > summary.nReturned * 2) {
      log('')
      log('    ⚠ reading well over twice what it returns — the index is not selective enough')
    }
    return summary
  }
}

/**
 * Pull the four numbers that matter out of the explain output.
 *
 * The shape differs between standalone servers, sharded clusters and driver
 * versions, which is why this digs rather than indexing into a fixed path.
 */
function summarise (plan) {
  const execution = plan.executionStats || plan.stages?.[0]?.$cursor?.executionStats || {}
  const root = execution.executionStages || {}

  let node = root
  let indexName = null
  while (node) {
    if (node.indexName) indexName = node.indexName
    if (!node.inputStage) break
    node = node.inputStage
  }

  return {
    stage: node.stage || root.stage || 'unknown',
    indexName,
    nReturned: execution.nReturned ?? null,
    totalDocsExamined: execution.totalDocsExamined ?? null,
    totalKeysExamined: execution.totalKeysExamined ?? null,
    executionTimeMillis: execution.executionTimeMillis ?? null
  }
}

module.exports.summarise = summarise
