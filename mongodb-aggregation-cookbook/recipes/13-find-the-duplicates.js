'use strict'

module.exports = {
  id: '13-find-the-duplicates',
  title: 'Finding duplicates before you delete them',
  summary: 'Normalise the key before grouping, and stage the deletes before running them.',
  level: 'beginner',
  tags: ['data-quality', 'grouping'],
  collection: 'contacts',

  problem: `
Every dataset that has ever been imported twice has duplicates. Before adding
the unique index that would have prevented them, you have to find them — and
decide which copy survives.

The pattern is \`$group\` by the thing that should have been unique, then keep
only the groups with more than one member.

The subtlety is in the key. \`ada@example.com\`, \`ADA@example.com\` and
\`ada@example.com \` are the same person to everybody except a naive \`$group\`.
`.trim(),

  pipeline: [
    {
      $set: {
        // Normalise before grouping. Whichever normalisation you choose here is
        // the same one the unique index needs — a collation-based index, or a
        // stored normalised field. They have to agree, or the index will reject
        // rows your cleanup thought were distinct.
        emailKey: { $toLower: { $trim: { input: '$email' } } }
      }
    },

    {
      $group: {
        _id: '$emailKey',
        count: { $sum: 1 },
        // Keep enough to decide which copy wins, not the whole document —
        // $push of $$ROOT on a large collection is how this pipeline runs out
        // of memory.
        docs: { $push: { _id: '$_id', name: '$name', importedAt: '$importedAt' } }
      }
    },

    { $match: { count: { $gt: 1 } } },

    {
      $project: {
        _id: 0,
        emailKey: '$_id',
        count: 1,
        // "Keep the oldest" is a policy, not a fact. State it explicitly and
        // sort deterministically — with a tiebreak, so two records imported in
        // the same millisecond do not resolve differently on each run.
        keep: {
          $first: {
            $sortArray: { input: '$docs', sortBy: { importedAt: 1, _id: 1 } }
          }
        },
        remove: {
          $slice: [
            { $sortArray: { input: '$docs', sortBy: { importedAt: 1, _id: 1 } } },
            1,
            { $size: '$docs' }
          ]
        }
      }
    },
    { $sort: { emailKey: 1 } }
  ],

  walkthrough: [
    { stage: '$set', why: 'Normalises the key. Trim and lower-case, because that is what makes two rows "the same person".' },
    { stage: '$group', why: 'One group per normalised key, carrying just the fields needed to choose a survivor.' },
    { stage: '$match', why: 'Groups of one are not duplicates.' },
    { stage: '$sortArray / $first / $slice', why: 'Splits each group into the record to keep and the records to remove, by an explicit and deterministic policy.' }
  ],

  indexes: [
    {
      collection: 'contacts',
      keys: { email: 1 },
      why: `
Helps this scan a little. The index you actually want is the **unique** one you
add *after* cleaning up:

\`\`\`js
db.contacts.createIndex(
  { email: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } }   // case-insensitive
)
\`\`\`

Note that a case-insensitive collation handles the capitalisation but **not** the
trailing whitespace. If your data has both, store a normalised field and put the
unique index on that — then normalisation is enforced by the schema instead of
remembered by every writer.
`.trim()
    }
  ],

  antipattern: {
    title: 'Deleting in the same breath as finding',
    code: `// pipeline ending in a write, run straight against production
{ $merge: { into: "contacts", whenMatched: "replace" } }`,
    why: `
Deduplication is destructive and, unlike most queries, you cannot undo it by
running something else.

Do it in three steps, not one:

1. **Look.** Run the pipeline above and read the output. Check the survivors are
   the ones you would have picked by hand.
2. **Stage.** Write the ids to remove to a separate collection
   (\`{ $out: "contacts_to_remove" }\`) and inspect that.
3. **Delete**, from the staged list, after taking a backup you have restored at
   least once.

The specific trap in \`$push: "$$ROOT"\` deserves a mention too: it accumulates
every full document per group in memory, and a group that exceeds 100 MB fails
the pipeline. Push the fields you need to make the decision, nothing more.
`.trim()
  },

  seeAlso: ['01-top-n-per-group'],

  check (rows, { assert, dataset }) {
    // The fixture has ada×3 (mixed case and trailing space) and bo×2.
    assert.equal(rows.length, 2, 'two duplicated emails')
    assert.deepEqual(rows.map((r) => r.emailKey), ['ada@example.com', 'bo@example.com'])

    const ada = rows[0]
    assert.equal(ada.count, 3, 'case and whitespace variants grouped together')
    assert.equal(ada.keep._id, 'k1', 'the earliest import survives')
    assert.deepEqual(ada.remove.map((d) => d._id), ['k2', 'k3'], 'the later imports are removed')

    const bo = rows[1]
    assert.equal(bo.count, 2)
    assert.equal(bo.keep._id, 'k4')
    assert.deepEqual(bo.remove.map((d) => d._id), ['k5'])

    for (const row of rows) {
      assert.equal(row.remove.length, row.count - 1, 'exactly one survivor per group')
      assert.ok(
        !row.remove.some((d) => d._id === row.keep._id),
        'the survivor is never also in the removal list'
      )
      const keepTime = row.keep.importedAt.getTime()
      for (const doc of row.remove) {
        assert.ok(doc.importedAt.getTime() >= keepTime, 'removed records are not older than the survivor')
      }
    }

    // cyd has no duplicate and must not appear.
    assert.ok(
      !rows.some((r) => r.emailKey === 'cyd@example.com'),
      'a unique record is not reported as a duplicate'
    )
    assert.equal(dataset.contacts.length, 6, 'the source collection is untouched')
  }
}
