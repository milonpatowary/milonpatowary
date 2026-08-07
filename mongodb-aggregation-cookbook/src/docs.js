'use strict'

const fs = require('node:fs')
const path = require('node:path')

const { createEngine, defaultEngine } = require('./engine')
const { loadRecipes, satisfiesVersion } = require('./recipes')
const { pretty } = require('./run')

const ROOT = path.join(__dirname, '..')
const DOCS_DIR = path.join(ROOT, 'docs')
const README = path.join(ROOT, 'README.md')

const INDEX_START = '<!-- RECIPES:START -->'
const INDEX_END = '<!-- RECIPES:END -->'

const MAX_SAMPLE_ROWS = 4

/**
 * Documentation is generated from the recipes, never written alongside them.
 *
 * A cookbook whose prose has drifted from its code is worse than one with no
 * prose, because the reader has no way to tell which half is lying. Generating
 * the docs and having CI fail when they are stale removes the possibility.
 */
async function generate ({ check = false, allowMingo = false } = {}) {
  const recipes = loadRecipes()
  const engine = await createEngine()

  // Refuse to write publishable output from mingo.
  //
  // The sample output in docs/ is the one place mingo's known divergences
  // become claims a reader will believe: recipe 09's p50 is 24ms under mingo
  // and ~58ms in reality. Generating with the wrong engine used to succeed
  // quietly, produce output identical to what was already committed, and leave
  // `git commit` with nothing to record — a failure with no error, no diff and
  // no way to notice short of reading the published page.
  //
  // Making it a hard stop turns that into one obvious line.
  if (engine.name !== 'mongo' && !allowMingo) {
    await engine.close()
    throw new Error(
      `Refusing to generate docs with the "${engine.name}" engine.\n\n` +
        'Published sample output must come from a real server — mingo is wrong for\n' +
        'recipes 02 and 09, and those errors would be baked into the docs.\n\n' +
        '  docker compose up -d\n' +
        '  export MONGO_URL=mongodb://127.0.0.1:27017 ENGINE=mongo\n' +
        '  npm run docs\n\n' +
        'Pass --allow-mingo to override (for local previewing only — never commit the result).'
    )
  }

  const stamp = engine.name === 'mongo'
    ? `real MongoDB ${engine.serverVersion}`
    : 'mingo (no server available — see the note on engines in the README)'

  const written = []
  let stale = []

  try {
    fs.mkdirSync(DOCS_DIR, { recursive: true })

    for (const recipe of recipes) {
      let sample = null
      let sampleError = null

      if (recipe.requiresEngine && recipe.requiresEngine !== engine.name) {
        sampleError = `This recipe needs ENGINE=${recipe.requiresEngine}; no sample output was generated.`
      } else if (
        engine.name === 'mongo' &&
        !satisfiesVersion(engine.serverVersion, recipe.minServerVersion)
      ) {
        // Without this branch the pipeline runs anyway, fails on an operator
        // the server does not have, and the generator records "the pipeline
        // failed" in the published documentation — turning an unsupported
        // server into what reads like a broken recipe.
        sampleError =
          `This recipe needs MongoDB ${recipe.minServerVersion}+; ` +
          `these docs were generated against ${engine.serverVersion}, so no sample output is shown.`
      } else {
        try {
          await engine.ensureIndexes(recipe.indexes || [])
          sample = await engine.run(recipe.collection, recipe.pipeline)
        } catch (err) {
          sampleError = `The pipeline failed on this engine: ${err.message}`
        }
      }

      const markdown = renderRecipe(recipe, { sample, sampleError, engine, stamp })
      const target = path.join(DOCS_DIR, `${recipe.id}.md`)
      written.push({ target, markdown })
    }

    const index = renderIndex(recipes)
    const readme = fs.readFileSync(README, 'utf8')
    const updatedReadme = replaceBetween(readme, INDEX_START, INDEX_END, index)
    written.push({ target: README, markdown: updatedReadme })

    if (check) {
      stale = written.filter(({ target, markdown }) => {
        const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null
        return current !== markdown
      })
      return { stale: stale.map((s) => path.relative(ROOT, s.target)), engine: engine.name }
    }

    for (const { target, markdown } of written) fs.writeFileSync(target, markdown)
    return { written: written.length, engine: engine.name }
  } finally {
    await engine.close()
  }
}

function renderRecipe (recipe, { sample, sampleError, stamp }) {
  const lines = []

  lines.push(`# ${recipe.title}`)
  lines.push('')
  lines.push(
    `\`${recipe.id}\` · **${recipe.level}** · ${recipe.tags.map((t) => `\`${t}\``).join(' ')}` +
      (recipe.minServerVersion ? ` · MongoDB ${recipe.minServerVersion}+` : '')
  )
  lines.push('')
  lines.push('> Generated from `recipes/' + recipe.id + '.js`. Edit that file, then run `npm run docs`.')
  lines.push('')
  lines.push(recipe.problem)
  lines.push('')

  lines.push('## Run it')
  lines.push('')
  lines.push('```sh')
  lines.push(`npm start ${recipe.id}`)
  lines.push('```')
  lines.push('')

  lines.push('## The pipeline')
  lines.push('')
  lines.push('```js')
  lines.push(`db.${recipe.collection}.aggregate(`)
  lines.push(pretty(recipe.pipeline))
  lines.push(')')
  lines.push('```')
  lines.push('')

  if (recipe.walkthrough?.length) {
    lines.push('## Stage by stage')
    lines.push('')
    lines.push('| Stage | Why |')
    lines.push('|---|---|')
    for (const step of recipe.walkthrough) {
      lines.push(`| \`${step.stage}\` | ${escapePipes(step.why)} |`)
    }
    lines.push('')
  }

  lines.push('## Sample output')
  lines.push('')
  if (sampleError) {
    lines.push(`> ${sampleError}`)
  } else {
    const shown = sample.slice(0, MAX_SAMPLE_ROWS)
    lines.push(
      `${sample.length} document(s)` +
        (sample.length > shown.length ? `, first ${shown.length} shown` : '') +
        `. Produced with ${stamp}.`
    )
    lines.push('')
    lines.push('```js')
    lines.push(pretty(shown))
    lines.push('```')
  }
  lines.push('')

  if (recipe.indexes?.length) {
    lines.push('## Indexes')
    lines.push('')
    for (const index of recipe.indexes) {
      lines.push('```js')
      lines.push(`db.${index.collection}.createIndex(${JSON.stringify(index.keys)})`)
      lines.push('```')
      lines.push('')
      lines.push(index.why)
      lines.push('')
    }
  }

  if (recipe.antipattern) {
    lines.push(`## Anti-pattern: ${recipe.antipattern.title}`)
    lines.push('')
    lines.push('```js')
    lines.push(recipe.antipattern.code)
    lines.push('```')
    lines.push('')
    lines.push(recipe.antipattern.why)
    lines.push('')
  }

  if (recipe.engineNotes) {
    for (const [name, note] of Object.entries(recipe.engineNotes)) {
      lines.push(`## Engine note: ${name}`)
      lines.push('')
      lines.push(note.why)
      lines.push('')
    }
  }

  if (recipe.seeAlso?.length) {
    lines.push('## See also')
    lines.push('')
    for (const ref of recipe.seeAlso) lines.push(`- [${ref}](./${ref}.md)`)
    lines.push('')
  }

  lines.push('---')
  lines.push('')
  lines.push('[← All recipes](../README.md#recipes) · [Support this project](../DONATE.md)')
  lines.push('')

  return lines.join('\n')
}

function renderIndex (recipes) {
  const lines = []
  const levels = ['beginner', 'intermediate', 'advanced']

  for (const level of levels) {
    const group = recipes.filter((r) => r.level === level)
    if (!group.length) continue

    lines.push(`### ${level[0].toUpperCase()}${level.slice(1)}`)
    lines.push('')
    lines.push('| # | Recipe | What it teaches |')
    lines.push('|---|---|---|')
    for (const recipe of group) {
      const number = recipe.id.slice(0, 2)
      const summary = recipe.summary || firstSentence(recipe.problem)
      lines.push(`| ${number} | [${recipe.title}](./docs/${recipe.id}.md) | ${escapePipes(summary)} |`)
    }
    lines.push('')
  }

  return lines.join('\n')
}

function firstSentence (markdown) {
  const text = markdown
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  const match = text.match(/^(.+?[.!?])(\s|$)/)
  const sentence = match ? match[1] : text
  return sentence.length > 150 ? `${sentence.slice(0, 147)}...` : sentence
}

const escapePipes = (text) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ')

function replaceBetween (content, startMarker, endMarker, replacement) {
  const start = content.indexOf(startMarker)
  const end = content.indexOf(endMarker)
  if (start === -1 || end === -1) {
    throw new Error(`README.md is missing the ${startMarker} / ${endMarker} markers.`)
  }
  return (
    content.slice(0, start + startMarker.length) +
    '\n\n' +
    replacement.trim() +
    '\n\n' +
    content.slice(end)
  )
}

async function main () {
  const check = process.argv.includes('--check')
  const allowMingo = process.argv.includes('--allow-mingo')
  const result = await generate({ check, allowMingo })

  if (check) {
    if (result.stale.length) {
      console.error('\nThese files are out of date. Run `npm run docs`:\n')
      for (const file of result.stale) console.error(`  ${file}`)
      console.error('')
      process.exitCode = 1
      return
    }
    console.log(`docs are up to date (generated with ${result.engine})`)
    return
  }

  console.log(`wrote ${result.written} file(s) using ${result.engine}`)
  if (result.engine !== 'mongo') {
    console.log(
      'note: sample output came from mingo. Regenerate with MONGO_URL set before publishing.'
    )
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message)
    process.exitCode = 1
  })
}

module.exports = { generate, defaultEngine }
