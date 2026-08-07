'use strict'

const { createEngine, defaultEngine } = require('./engine')
const { loadRecipes, findRecipe, satisfiesVersion } = require('./recipes')

const BOLD = '\x1b[1m'
const DIM = '\x1b[2m'
const RESET = '\x1b[0m'

/** JSON that reads like the mongo shell rather than a wire dump. */
function pretty (value, indent = 0) {
  const pad = ' '.repeat(indent)

  if (value === null) return 'null'
  if (value instanceof Date) return `ISODate("${value.toISOString()}")`
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]'
    const items = value.map((v) => `${pad}  ${pretty(v, indent + 2)}`)
    return `[\n${items.join(',\n')}\n${pad}]`
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value)
    if (keys.length === 0) return '{}'
    const items = keys.map((k) => `${pad}  ${k}: ${pretty(value[k], indent + 2)}`)
    return `{\n${items.join(',\n')}\n${pad}}`
  }
  return JSON.stringify(value)
}

function list () {
  const recipes = loadRecipes()
  const byLevel = new Map()
  for (const recipe of recipes) {
    const level = recipe.level || 'other'
    if (!byLevel.has(level)) byLevel.set(level, [])
    byLevel.get(level).push(recipe)
  }

  console.log(`\n${BOLD}MongoDB aggregation cookbook${RESET} — ${recipes.length} recipes\n`)
  for (const level of ['beginner', 'intermediate', 'advanced', 'other']) {
    const group = byLevel.get(level)
    if (!group) continue
    console.log(`${BOLD}${level}${RESET}`)
    for (const recipe of group) {
      console.log(`  ${recipe.id.padEnd(34)} ${DIM}${recipe.title}${RESET}`)
    }
    console.log('')
  }
  console.log(`Run one:  ${BOLD}npm start ${recipes[0].id}${RESET}`)
  console.log(`          ${DIM}(a unique prefix works too: npm start ${recipes[0].id.slice(0, 2)})${RESET}\n`)
}

async function runOne (idOrPrefix, { limit }) {
  const recipe = findRecipe(idOrPrefix)
  const engine = await createEngine()

  try {
    if (!satisfiesVersion(engine.serverVersion, recipe.minServerVersion) && engine.name === 'mongo') {
      console.error(
        `\n${recipe.id} needs MongoDB ${recipe.minServerVersion}+; this server reports ${engine.serverVersion}.\n`
      )
      process.exitCode = 1
      return
    }

    console.log(`\n${BOLD}${recipe.title}${RESET}`)
    console.log(`${DIM}${recipe.id} · db.${recipe.collection}.aggregate() · engine: ${engine.name}${
      engine.serverVersion ? ` ${engine.serverVersion}` : ''
    }${RESET}\n`)

    console.log(`${recipe.problem}\n`)

    await engine.ensureIndexes(recipe.indexes || [])

    console.log(`${BOLD}Pipeline${RESET}`)
    console.log(`${pretty(recipe.pipeline)}\n`)

    const started = process.hrtime.bigint()
    const rows = await engine.run(recipe.collection, recipe.pipeline)
    const ms = Number(process.hrtime.bigint() - started) / 1e6

    const shown = limit ? rows.slice(0, limit) : rows
    console.log(`${BOLD}Result${RESET} ${DIM}${rows.length} document(s) in ${ms.toFixed(1)}ms${
      shown.length < rows.length ? `, showing ${shown.length}` : ''
    }${RESET}`)
    console.log(`${pretty(shown)}\n`)

    if (recipe.antipattern) {
      console.log(`${BOLD}Anti-pattern: ${recipe.antipattern.title}${RESET}`)
      console.log(`${DIM}${recipe.antipattern.why.split('\n')[0]}${RESET}`)
      console.log(`${DIM}Full explanation: docs/${recipe.id}.md${RESET}\n`)
    }
  } finally {
    await engine.close()
  }
}

async function main () {
  const args = process.argv.slice(2)
  const limitFlag = args.findIndex((a) => a === '--limit' || a === '-n')
  let limit = null
  if (limitFlag !== -1) {
    limit = Number(args[limitFlag + 1])
    args.splice(limitFlag, 2)
  }

  if (args.length === 0 || args[0] === 'list') return list()
  return runOne(args[0], { limit })
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`\n${err.message}\n`)
    process.exitCode = 1
  })
}

module.exports = { pretty, defaultEngine }
