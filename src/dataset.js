'use strict'

/**
 * The sample dataset.
 *
 * Everything here is generated from a fixed seed, so every run produces
 * byte-identical documents. That is what lets the recipes assert exact numbers
 * instead of vague shapes — a recipe whose test says `revenue === 48250` fails
 * loudly when someone breaks it, and a recipe whose test says `revenue > 0`
 * does not.
 *
 * Dates are anchored to a fixed epoch rather than `Date.now()` for the same
 * reason. A cookbook whose output changes at midnight is a cookbook nobody can
 * write tests against.
 */

const EPOCH = Date.UTC(2025, 0, 1) // 2025-01-01T00:00:00Z
const DAY = 24 * 60 * 60 * 1000
const SPAN_DAYS = 180

/** mulberry32 — small, fast, and good enough for fixtures. */
function rng (seed) {
  let a = seed >>> 0
  return function next () {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = (r, list) => list[Math.floor(r() * list.length)]
const intBetween = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1))
const pad = (n, width) => String(n).padStart(width, '0')

/** Weighted pick, so the data has a realistic shape instead of a flat one. */
function weighted (r, pairs) {
  const total = pairs.reduce((sum, [, w]) => sum + w, 0)
  let x = r() * total
  for (const [value, w] of pairs) {
    x -= w
    if (x <= 0) return value
  }
  return pairs[pairs.length - 1][0]
}

const COUNTRIES = ['GB', 'US', 'DE', 'IN', 'BR']
const TIERS = [['free', 60], ['pro', 30], ['enterprise', 10]]
const CATEGORIES = ['keyboards', 'monitors', 'audio', 'storage', 'cables']
const CHANNELS = [['web', 55], ['mobile', 35], ['api', 10]]
const ROUTES = ['/api/orders', '/api/products', '/api/search', '/api/checkout', '/api/auth']

function buildCustomers (r) {
  const customers = []
  for (let i = 1; i <= 200; i++) {
    customers.push({
      _id: `c${pad(i, 4)}`,
      name: `Customer ${pad(i, 4)}`,
      country: pick(r, COUNTRIES),
      tier: weighted(r, TIERS),
      // Signups spread across the first two thirds, so later cohorts exist but
      // are smaller — retention curves need that shape to be interesting.
      signupAt: new Date(EPOCH + intBetween(r, 0, 120) * DAY)
    })
  }
  return customers
}

function buildProducts (r) {
  const products = []
  for (let i = 1; i <= 40; i++) {
    const category = CATEGORIES[(i - 1) % CATEGORIES.length]
    products.push({
      _id: `p${pad(i, 3)}`,
      name: `${category.slice(0, -1)}-${pad(i, 3)}`,
      category,
      // Whole pence, stored as an integer. Floats and money do not mix, and a
      // cookbook that models money as a float teaches the wrong lesson.
      priceCents: intBetween(r, 5, 400) * 100,
      discontinued: r() < 0.1
    })
  }
  return products
}

function buildOrders (r, customers, products) {
  const orders = []
  for (let i = 1; i <= 2000; i++) {
    const customer = customers[Math.floor(r() * customers.length)]
    const itemCount = weighted(r, [[1, 55], [2, 30], [3, 12], [4, 3]])

    const items = []
    for (let n = 0; n < itemCount; n++) {
      const product = products[Math.floor(r() * products.length)]
      const quantity = weighted(r, [[1, 70], [2, 20], [3, 7], [5, 3]])
      items.push({
        productId: product._id,
        category: product.category,
        quantity,
        unitPriceCents: product.priceCents
      })
    }

    const totalCents = items.reduce((sum, it) => sum + it.quantity * it.unitPriceCents, 0)

    orders.push({
      _id: `o${pad(i, 5)}`,
      customerId: customer._id,
      status: weighted(r, [['paid', 82], ['refunded', 8], ['pending', 10]]),
      channel: weighted(r, CHANNELS),
      placedAt: new Date(EPOCH + intBetween(r, 0, SPAN_DAYS - 1) * DAY + intBetween(r, 0, 86399) * 1000),
      items,
      totalCents
    })
  }
  // Sorted by time so the collection reads naturally in a shell.
  return orders.sort((a, b) => a.placedAt - b.placedAt)
}

/**
 * Funnel events. Each session walks view → add_to_cart → checkout → purchase
 * and drops out at a fixed-ish rate per step, which is what makes the funnel
 * recipe show a real shape rather than a cliff.
 */
function buildEvents (r, customers) {
  const events = []
  const steps = ['view', 'add_to_cart', 'checkout', 'purchase']
  const continueRate = [0.62, 0.55, 0.71] // view→cart, cart→checkout, checkout→purchase
  let id = 0

  for (let session = 1; session <= 1200; session++) {
    const customer = customers[Math.floor(r() * customers.length)]
    const sessionId = `s${pad(session, 5)}`
    const start = EPOCH + intBetween(r, 0, SPAN_DAYS - 1) * DAY + intBetween(r, 0, 80000) * 1000

    let offset = 0
    for (let step = 0; step < steps.length; step++) {
      events.push({
        _id: `e${pad(++id, 6)}`,
        sessionId,
        customerId: customer._id,
        type: steps[step],
        at: new Date(start + offset)
      })
      offset += intBetween(r, 30, 900) * 1000
      if (step < continueRate.length && r() > continueRate[step]) break
    }
  }
  return events
}

/**
 * Request latencies, deliberately long-tailed: most responses are fast and a
 * small number are terrible. That gap between the mean and p99 is the entire
 * point of the percentiles recipe.
 */
function buildRequests (r) {
  const requests = []
  for (let i = 1; i <= 5000; i++) {
    const slow = r() < 0.04
    const durationMs = slow
      ? intBetween(r, 800, 9000)
      : Math.round(20 + Math.pow(r(), 3) * 260)

    requests.push({
      _id: `r${pad(i, 5)}`,
      route: pick(r, ROUTES),
      statusCode: weighted(r, [[200, 88], [404, 5], [400, 4], [500, 3]]),
      durationMs,
      at: new Date(EPOCH + intBetween(r, 0, 29) * DAY + intBetween(r, 0, 86399) * 1000)
    })
  }
  return requests
}

/** A small org chart, for the $graphLookup recipe. */
function buildEmployees () {
  const rows = [
    ['e01', 'Ada', null, 'CEO'],
    ['e02', 'Bo', 'e01', 'VP Engineering'],
    ['e03', 'Cyd', 'e01', 'VP Sales'],
    ['e04', 'Dev', 'e02', 'Director, Platform'],
    ['e05', 'Eli', 'e02', 'Director, Product Eng'],
    ['e06', 'Fay', 'e04', 'Staff Engineer'],
    ['e07', 'Gus', 'e04', 'Senior Engineer'],
    ['e08', 'Hal', 'e06', 'Engineer'],
    ['e09', 'Ivy', 'e06', 'Engineer'],
    ['e10', 'Jo', 'e05', 'Senior Engineer'],
    ['e11', 'Kit', 'e10', 'Engineer'],
    ['e12', 'Lou', 'e03', 'Account Executive']
  ]
  return rows.map(([_id, name, managerId, title]) => ({ _id, name, managerId, title }))
}

/**
 * Deliberately dirty records for the deduplication recipe: the same person
 * imported three times with drifting capitalisation, which is what duplicate
 * data actually looks like.
 */
function buildContacts () {
  return [
    { _id: 'k1', email: 'ada@example.com', name: 'Ada L', importedAt: new Date(EPOCH) },
    { _id: 'k2', email: 'ADA@example.com', name: 'Ada Lovelace', importedAt: new Date(EPOCH + DAY) },
    { _id: 'k3', email: 'ada@example.com ', name: 'A. Lovelace', importedAt: new Date(EPOCH + 2 * DAY) },
    { _id: 'k4', email: 'bo@example.com', name: 'Bo', importedAt: new Date(EPOCH) },
    { _id: 'k5', email: 'bo@example.com', name: 'Bo P', importedAt: new Date(EPOCH + 3 * DAY) },
    { _id: 'k6', email: 'cyd@example.com', name: 'Cyd', importedAt: new Date(EPOCH) }
  ]
}

/** Build every collection. Same seed in, same documents out, always. */
function buildDataset (seed = 42) {
  const r = rng(seed)
  const customers = buildCustomers(r)
  const products = buildProducts(r)

  return {
    customers,
    products,
    orders: buildOrders(r, customers, products),
    events: buildEvents(r, customers),
    requests: buildRequests(r),
    employees: buildEmployees(),
    contacts: buildContacts()
  }
}

module.exports = { buildDataset, EPOCH, DAY, SPAN_DAYS, CATEGORIES, COUNTRIES, ROUTES }
