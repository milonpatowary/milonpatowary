'use strict'

module.exports = {
  id: '15-hierarchies-with-graphlookup',
  title: 'Walking a hierarchy in one query',
  summary: '$graphLookup walks a parent pointer recursively — with a depth bound.',
  level: 'advanced',
  tags: ['joins', 'graphs'],
  collection: 'employees',

  problem: `
Org charts, category trees, comment threads, referral chains — anything where a
document points at its parent. Reading one takes N queries in application code,
one per level, and you do not know N in advance.

\`$graphLookup\` walks the chain on the server. It follows the pointer recursively
until it runs out, tracking depth as it goes, and returns the whole ancestry as
an array.
`.trim(),

  pipeline: [
    {
      $graphLookup: {
        from: 'employees',
        // Start from this document's manager and follow the chain upwards.
        startWith: '$managerId',
        connectFromField: 'managerId',
        connectToField: '_id',
        as: 'chain',
        // Records how many hops away each ancestor is. Without it the array
        // comes back unordered and you cannot tell a manager from a CEO.
        depthField: 'depth',
        // Always set a bound. A cycle in the data — A reports to B reports to A —
        // is otherwise limited only by the 100 MB stage memory cap.
        maxDepth: 10
      }
    },

    {
      $set: {
        chain: { $sortArray: { input: '$chain', sortBy: { depth: 1 } } }
      }
    },
    {
      $project: {
        _id: 1,
        name: 1,
        title: 1,
        depthFromTop: { $size: '$chain' },
        managerName: {
          // depth 0 is the direct manager.
          $let: {
            vars: { direct: { $first: '$chain' } },
            in: '$$direct.name'
          }
        },
        chainToTop: {
          $map: { input: '$chain', as: 'link', in: '$$link.name' }
        }
      }
    },
    { $sort: { depthFromTop: 1, _id: 1 } }
  ],

  walkthrough: [
    { stage: '$graphLookup.startWith', why: 'The value to begin the walk from. Using $managerId (not $_id) means the result excludes the employee themselves.' },
    { stage: 'connectFromField / connectToField', why: 'The edge: take the managerId of what you found, look for an _id that matches, repeat.' },
    { stage: 'depthField', why: 'Adds a depth to each returned document — 0 for the direct manager, 1 for their manager, and so on. The array is otherwise unordered.' },
    { stage: 'maxDepth', why: 'The safety bound. Data with a cycle will otherwise walk until it hits the memory limit.' },
    { stage: '$sortArray', why: 'Orders the chain from nearest to furthest so it reads as a path.' }
  ],

  indexes: [
    {
      collection: 'employees',
      keys: { _id: 1 },
      why: `
\`connectToField\` is what each recursive step looks up, so it is the field that
needs the index. Here it is \`_id\`, which is indexed automatically.

Point the walk at any other field — \`parentSlug\`, \`threadId\` — and you must
create that index yourself. \`$graphLookup\` performs one lookup **per node per
level**, so an unindexed \`connectToField\` turns a tree walk into a collection
scan per hop.
`.trim()
    }
  ],

  antipattern: {
    title: 'Looping in the application',
    code: `let chain = [], current = employee
while (current.managerId) {
  current = await db.collection("employees").findOne({ _id: current.managerId })
  chain.push(current)
}`,
    why: `
One round trip per level, per employee. For a twelve-person org chart it is
nothing; for a category tree rendered on every page load it is the reason the
page is slow.

It also has no cycle protection. \`$graphLookup\` has \`maxDepth\`; this loop has an
infinite loop, and the first time someone accidentally sets a record as its own
ancestor the process hangs.

**Where \`$graphLookup\` is not the answer:** if you mostly read whole ancestries
and rarely reorganise the tree, storing a materialised path on each document
(\`ancestors: ["e01", "e02", "e04"]\`) makes the read a single indexed lookup with
no recursion at all. \`$graphLookup\` is the right tool when the tree changes
often enough that maintaining those paths is the harder problem.
`.trim()
  },

  seeAlso: ['06-lookup-basics', '07-lookup-with-a-pipeline'],

  check (rows, { assert, dataset }) {
    assert.equal(rows.length, dataset.employees.length, 'every employee appears')

    const byId = new Map(dataset.employees.map((e) => [e._id, e]))

    for (const row of rows) {
      // Walk the chain independently.
      const expected = []
      let current = byId.get(row._id)
      while (current.managerId) {
        current = byId.get(current.managerId)
        expected.push(current.name)
      }

      assert.deepEqual(row.chainToTop, expected, `${row.name}'s chain to the top`)
      assert.equal(row.depthFromTop, expected.length, `${row.name} depth`)
      assert.equal(row.managerName, expected[0], `${row.name}'s direct manager`)
    }

    // The CEO has no ancestors; everyone else has at least one.
    const ceo = rows.find((r) => r._id === 'e01')
    assert.equal(ceo.depthFromTop, 0, 'the CEO reports to nobody')
    assert.deepEqual(ceo.chainToTop, [])
    assert.equal(ceo.managerName, undefined)

    const deepest = rows[rows.length - 1]
    assert.ok(deepest.depthFromTop >= 3, 'the fixture has a chain at least four levels deep')
    assert.equal(
      deepest.chainToTop[deepest.chainToTop.length - 1],
      'Ada',
      'every chain terminates at the CEO'
    )
  }
}
