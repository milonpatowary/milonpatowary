'use strict'

const fs = require('node:fs')
const path = require('node:path')

const RECIPES_DIR = path.join(__dirname, '..', 'recipes')

const REQUIRED = ['id', 'title', 'summary', 'level', 'tags', 'collection', 'problem', 'pipeline', 'check']

/**
 * Load every recipe, validating its shape as it goes.
 *
 * The validation is here rather than in a test because a malformed recipe
 * should fail the moment anything touches it — the CLI, the docs generator and
 * the test suite all share this loader, so none of them can be run against a
 * half-written recipe.
 */
function loadRecipes () {
  const files = fs
    .readdirSync(RECIPES_DIR)
    .filter((f) => f.endsWith('.js'))
    .sort()

  const recipes = files.map((file) => {
    const recipe = require(path.join(RECIPES_DIR, file))

    for (const field of REQUIRED) {
      if (recipe[field] === undefined) {
        throw new Error(`recipes/${file} is missing the required field "${field}".`)
      }
    }

    const expectedId = path.basename(file, '.js')
    if (recipe.id !== expectedId) {
      throw new Error(`recipes/${file} declares id "${recipe.id}"; it must match the filename.`)
    }
    if (!Array.isArray(recipe.pipeline)) {
      throw new Error(`recipes/${file} has a non-array pipeline.`)
    }
    if (typeof recipe.check !== 'function') {
      throw new Error(`recipes/${file} has a non-function check.`)
    }

    return { file, ...recipe }
  })

  // Cross-references are checked once the whole set is known, so a typo in
  // seeAlso is caught here rather than producing a dead link in the docs.
  const ids = new Set(recipes.map((r) => r.id))
  for (const recipe of recipes) {
    for (const ref of recipe.seeAlso || []) {
      if (!ids.has(ref)) {
        throw new Error(`recipes/${recipe.file} references unknown recipe "${ref}" in seeAlso.`)
      }
    }
  }

  return recipes
}

function findRecipe (idOrPrefix) {
  const recipes = loadRecipes()
  const exact = recipes.find((r) => r.id === idOrPrefix)
  if (exact) return exact

  const matches = recipes.filter((r) => r.id.startsWith(idOrPrefix))
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) {
    throw new Error(
      `"${idOrPrefix}" is ambiguous. Matches: ${matches.map((m) => m.id).join(', ')}`
    )
  }
  throw new Error(`No recipe matches "${idOrPrefix}". Run \`npm start\` to list them.`)
}

/** Compare dotted version strings: is `version` at least `minimum`? */
function satisfiesVersion (version, minimum) {
  if (!minimum || !version) return true
  const a = String(version).split('.').map(Number)
  const b = String(minimum).split('.').map(Number)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0
    const y = b[i] || 0
    if (x !== y) return x > y
  }
  return true
}

module.exports = { loadRecipes, findRecipe, satisfiesVersion, RECIPES_DIR }
