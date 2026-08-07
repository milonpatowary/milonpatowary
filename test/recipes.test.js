'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const { createEngine, defaultEngine } = require('../src/engine')
const { loadRecipes, satisfiesVersion } = require('../src/recipes')

/**
 * Every recipe runs, and its own `check` asserts the result.
 *
 * The assertions live with the recipe rather than here on purpose: a recipe and
 * the proof it is correct are the same artefact, and a reader comparing the
 * pipeline against its check learns more than either would teach alone.
 *
 * Most checks recompute the answer in plain JavaScript from the same fixture
 * and compare. That is the assertion worth having — "returns 5 rows" survives
 * almost any bad edit; "matches an independent count of the same thing" does
 * not.
 */
test('recipes', async (t) => {
  const engineName = defaultEngine()
  const engine = await createEngine({ engine: engineName })
  const recipes = loadRecipes()

  t.diagnostic(`engine: ${engine.name}${engine.serverVersion ? ` ${engine.serverVersion}` : ''}`)
  t.diagnostic(`recipes: ${recipes.length}`)

  try {
    for (const recipe of recipes) {
      await t.test(`${recipe.id} — ${recipe.title}`, async (st) => {
        if (recipe.requiresEngine && recipe.requiresEngine !== engine.name) {
          st.skip(`needs ENGINE=${recipe.requiresEngine}`)
          return
        }

        if (engine.name === 'mongo' && !satisfiesVersion(engine.serverVersion, recipe.minServerVersion)) {
          st.skip(`needs MongoDB ${recipe.minServerVersion}+, server is ${engine.serverVersion}`)
          return
        }

        await engine.ensureIndexes(recipe.indexes || [])
        const rows = await engine.run(recipe.collection, recipe.pipeline)

        assert.ok(Array.isArray(rows), 'the pipeline returns an array')

        const note = recipe.engineNotes?.[engine.name]
        if (note?.skipCheck) {
          // Deliberately loud. A skipped assertion that nobody notices is worse
          // than no assertion at all.
          st.diagnostic(`assertions skipped on ${engine.name}: ${note.why.split('\n')[0]}`)
          st.skip(`known ${engine.name} divergence — verify with ENGINE=mongo`)
          return
        }

        recipe.check(rows, { assert, dataset: engine.dataset, engine })
      })
    }
  } finally {
    await engine.close()
  }
})

test('every recipe is well formed', () => {
  const recipes = loadRecipes()
  assert.ok(recipes.length > 0)

  const ids = new Set()
  for (const recipe of recipes) {
    assert.ok(!ids.has(recipe.id), `duplicate id ${recipe.id}`)
    ids.add(recipe.id)

    assert.ok(recipe.pipeline.length > 0, `${recipe.id} has a non-empty pipeline`)
    assert.ok(recipe.problem.length > 80, `${recipe.id} explains the problem`)
    assert.ok(
      ['beginner', 'intermediate', 'advanced'].includes(recipe.level),
      `${recipe.id} declares a valid level`
    )
    assert.ok(Array.isArray(recipe.tags) && recipe.tags.length > 0, `${recipe.id} has tags`)

    // Every stage must be a single-key object — {$match: ..., $sort: ...} in one
    // object is a silent bug, since key order decides which one the server sees.
    for (const [i, stage] of recipe.pipeline.entries()) {
      const keys = Object.keys(stage)
      assert.equal(keys.length, 1, `${recipe.id} stage ${i} has exactly one operator`)
      assert.match(keys[0], /^\$/, `${recipe.id} stage ${i} is an aggregation operator`)
    }

    if (recipe.antipattern) {
      assert.ok(recipe.antipattern.title, `${recipe.id} anti-pattern has a title`)
      assert.ok(recipe.antipattern.why.length > 80, `${recipe.id} anti-pattern explains itself`)
    }

    for (const index of recipe.indexes || []) {
      assert.ok(index.collection, `${recipe.id} index names its collection`)
      assert.ok(Object.keys(index.keys).length > 0, `${recipe.id} index has keys`)
      assert.ok(index.why, `${recipe.id} index explains why it exists`)
    }
  }
})

test('recipes do not mutate the dataset', async () => {
  const engine = await createEngine({ engine: 'mingo' })
  try {
    const before = JSON.stringify(engine.dataset.orders.slice(0, 50))
    for (const recipe of loadRecipes()) {
      await engine.run(recipe.collection, recipe.pipeline)
    }
    assert.equal(
      JSON.stringify(engine.dataset.orders.slice(0, 50)),
      before,
      'running a recipe leaves the source documents untouched'
    )
  } finally {
    await engine.close()
  }
})
