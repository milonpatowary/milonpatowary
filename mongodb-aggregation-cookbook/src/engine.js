'use strict'

const { buildDataset } = require('./dataset')

/**
 * Two ways to run a recipe.
 *
 *   mongo — a real mongod. This is the source of truth. Every documented
 *           output and every assertion is expected to hold here, and CI runs
 *           against it.
 *
 *   mingo — a JavaScript reimplementation of the aggregation pipeline. No
 *           install, no Docker, no container: `npm test` works on a laptop
 *           with nothing but Node. That makes it a good way to explore, and a
 *           good way to catch a malformed pipeline early.
 *
 * They are not the same thing, and this file does not pretend otherwise. mingo
 * is a close but independent implementation: it has no query planner, so it can
 * say nothing about indexes or `explain()`, and it can differ at the edges —
 * collation, numeric types, and ordering among equal sort keys are the usual
 * suspects. Where a recipe's result depends on real server behaviour, the
 * recipe says so and the test skips outside `mongo`.
 *
 * Trust `mongo`. Use `mingo` to get started in ten seconds.
 */

const ENGINES = ['mongo', 'mingo']

/** Pick an engine: explicit choice, else real MongoDB if a URL is configured. */
function defaultEngine () {
  if (process.env.ENGINE) return process.env.ENGINE
  return process.env.MONGO_URL ? 'mongo' : 'mingo'
}

async function createEngine ({ engine = defaultEngine(), seed = 42, url = process.env.MONGO_URL } = {}) {
  if (!ENGINES.includes(engine)) {
    throw new Error(`Unknown engine "${engine}". Expected one of: ${ENGINES.join(', ')}`)
  }
  return engine === 'mongo' ? createMongoEngine({ seed, url }) : createMingoEngine({ seed })
}

/* ------------------------------------------------------------------ *
 * Real MongoDB
 * ------------------------------------------------------------------ */

async function createMongoEngine ({ seed, url }) {
  if (!url) {
    throw new Error(
      'MONGO_URL is not set. Start a server with `docker compose up -d`, then\n' +
        'export MONGO_URL=mongodb://127.0.0.1:27017 — or run with ENGINE=mingo for\n' +
        'the no-install mode.'
    )
  }

  let mongodb
  try {
    mongodb = require('mongodb')
  } catch {
    throw new Error('The `mongodb` driver is not installed. Run `npm install`.')
  }

  const client = new mongodb.MongoClient(url)
  await client.connect()

  const dbName = `aggregation_cookbook_${seed}`
  const db = client.db(dbName)
  const info = await db.admin().command({ buildInfo: 1 })

  const dataset = buildDataset(seed)
  for (const [name, documents] of Object.entries(dataset)) {
    await db.collection(name).deleteMany({})
    if (documents.length) await db.collection(name).insertMany(documents, { ordered: true })
  }

  return {
    name: 'mongo',
    serverVersion: info.version,
    supportsExplain: true,
    dataset,

    async run (collection, pipeline) {
      return db.collection(collection).aggregate(pipeline).toArray()
    },

    /** Create a recipe's indexes and return the names, so a recipe can be timed with and without. */
    async ensureIndexes (indexes = []) {
      const names = []
      for (const index of indexes) {
        names.push(await db.collection(index.collection).createIndex(index.keys, index.options || {}))
      }
      return names
    },

    async dropIndexes (collection) {
      await db.collection(collection).dropIndexes().catch(() => {})
    },

    async explain (collection, pipeline, verbosity = 'executionStats') {
      return db.collection(collection).aggregate(pipeline).explain(verbosity)
    },

    async close () {
      await client.close()
    }
  }
}

/* ------------------------------------------------------------------ *
 * mingo
 * ------------------------------------------------------------------ */

function createMingoEngine ({ seed }) {
  let mingo
  try {
    mingo = require('mingo')
  } catch {
    throw new Error('The `mingo` package is not installed. Run `npm install`.')
  }

  const dataset = buildDataset(seed)

  // $lookup, $unionWith and $graphLookup name a collection; this is how mingo
  // is handed the documents for it.
  const collectionResolver = (name) => {
    if (!dataset[name]) throw new Error(`Recipe referenced unknown collection "${name}".`)
    return dataset[name]
  }

  return {
    name: 'mingo',
    serverVersion: null,
    supportsExplain: false,
    dataset,

    async run (collection, pipeline) {
      if (!dataset[collection]) throw new Error(`Unknown collection "${collection}".`)
      // Deep-cloned so a pipeline that mutates in place cannot leak into the
      // next recipe — the real server obviously has no such hazard.
      const documents = structuredClone(dataset[collection])
      return new mingo.Aggregator(pipeline, { collectionResolver }).run(documents)
    },

    async ensureIndexes () {
      return [] // no planner, so nothing to build
    },
    async dropIndexes () {},
    async explain () {
      throw new Error('explain() needs a real server. Run with ENGINE=mongo.')
    },
    async close () {}
  }
}

module.exports = { createEngine, defaultEngine, ENGINES }
