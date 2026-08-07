'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const { buildDataset } = require('../src/dataset')
const { roundHalfEven } = require('../src/helpers')

/**
 * The fixture is the foundation every recipe assertion stands on. If it drifts,
 * every exact number in every recipe becomes meaningless — so its determinism
 * is tested first and hardest.
 */
test('the dataset is deterministic', () => {
  const a = buildDataset(42)
  const b = buildDataset(42)
  assert.deepEqual(a, b, 'the same seed produces identical documents')
})

test('a different seed produces different data', () => {
  const a = buildDataset(42)
  const b = buildDataset(43)
  assert.notDeepEqual(a.orders, b.orders)
  assert.equal(a.orders.length, b.orders.length, 'but the same shape')
})

test('collections have the expected sizes', () => {
  const d = buildDataset(42)
  assert.equal(d.customers.length, 200)
  assert.equal(d.products.length, 40)
  assert.equal(d.orders.length, 2000)
  assert.equal(d.employees.length, 12)
  assert.equal(d.contacts.length, 6)
  assert.ok(d.events.length > 1200, 'at least one event per session')
  assert.equal(d.requests.length, 5000)
})

test('referential integrity holds', () => {
  const d = buildDataset(42)
  const customerIds = new Set(d.customers.map((c) => c._id))
  const productIds = new Set(d.products.map((p) => p._id))

  for (const order of d.orders) {
    assert.ok(customerIds.has(order.customerId), `${order._id} points at a real customer`)
    assert.ok(order.items.length > 0, `${order._id} has line items`)
    for (const item of order.items) {
      assert.ok(productIds.has(item.productId), `${order._id} line points at a real product`)
      assert.ok(item.quantity > 0)
    }
  }

  for (const event of d.events) {
    assert.ok(customerIds.has(event.customerId))
  }

  const employeeIds = new Set(d.employees.map((e) => e._id))
  for (const employee of d.employees) {
    if (employee.managerId) {
      assert.ok(employeeIds.has(employee.managerId), `${employee._id} reports to a real employee`)
    }
  }
})

test('stored order totals match their line items', () => {
  const d = buildDataset(42)
  for (const order of d.orders) {
    const computed = order.items.reduce((sum, i) => sum + i.quantity * i.unitPriceCents, 0)
    assert.equal(order.totalCents, computed, `${order._id} total agrees with its items`)
  }
})

test('money is stored as integer cents', () => {
  const d = buildDataset(42)
  for (const product of d.products) {
    assert.ok(Number.isInteger(product.priceCents), `${product._id} price is an integer`)
  }
  for (const order of d.orders.slice(0, 200)) {
    assert.ok(Number.isInteger(order.totalCents))
  }
})

test('the org chart is a tree with exactly one root and no cycles', () => {
  const d = buildDataset(42)
  const byId = new Map(d.employees.map((e) => [e._id, e]))

  const roots = d.employees.filter((e) => e.managerId === null)
  assert.equal(roots.length, 1, 'one root')

  for (const employee of d.employees) {
    const seen = new Set([employee._id])
    let current = employee
    while (current.managerId) {
      assert.ok(!seen.has(current.managerId), `cycle reached from ${employee._id}`)
      seen.add(current.managerId)
      current = byId.get(current.managerId)
    }
    assert.equal(current._id, roots[0]._id, `${employee._id} reaches the root`)
  }
})

test('the request latency distribution is long-tailed', () => {
  const d = buildDataset(42)
  const durations = d.requests.map((r) => r.durationMs).sort((a, b) => a - b)
  const mean = durations.reduce((a, b) => a + b, 0) / durations.length
  const p50 = durations[Math.floor(durations.length * 0.5)]
  const p99 = durations[Math.floor(durations.length * 0.99)]

  // Recipe 09 depends on this shape. If the generator changes and the tail
  // flattens, that recipe stops demonstrating anything — so assert it here
  // rather than discovering it as a confusing failure over there.
  assert.ok(mean > p50, 'the mean is dragged above the median by the tail')
  assert.ok(p99 > p50 * 10, 'p99 is an order of magnitude above p50')
})

test('the funnel narrows at every step', () => {
  const d = buildDataset(42)
  const steps = ['view', 'add_to_cart', 'checkout', 'purchase']
  const counts = steps.map(
    (step) => new Set(d.events.filter((e) => e.type === step).map((e) => e.sessionId)).size
  )
  for (let i = 1; i < counts.length; i++) {
    assert.ok(counts[i] < counts[i - 1], `${steps[i]} is smaller than ${steps[i - 1]}`)
  }
})

test('roundHalfEven matches the documented $round behaviour', () => {
  assert.equal(roundHalfEven(0.5), 0)
  assert.equal(roundHalfEven(1.5), 2)
  assert.equal(roundHalfEven(2.5), 2)
  assert.equal(roundHalfEven(3.5), 4)
  assert.equal(roundHalfEven(2.4), 2)
  assert.equal(roundHalfEven(2.6), 3)
  assert.equal(roundHalfEven(55839.46188340807), 55839)
  assert.equal(roundHalfEven(-2.5), -2)
  assert.equal(roundHalfEven(1.2345, 2), 1.23)
})
