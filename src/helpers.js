'use strict'

/**
 * MongoDB's `$round` rounds a halfway value to the nearest **even** number.
 * JavaScript's `Math.round` rounds halves up (towards +Infinity).
 *
 *   value   $round   Math.round
 *   0.5     0        1
 *   1.5     2        2
 *   2.5     2        3
 *   -2.5    -2       -2
 *
 * They agree on almost every input, which is what makes the disagreement
 * dangerous: a test written with `Math.round` passes on most datasets and fails
 * on the one row that lands exactly on a half. This is not a MongoDB quirk —
 * "round half to even" is the IEEE 754 default and what most financial systems
 * specify, precisely because rounding every half upwards introduces a small
 * upward bias across a large number of values.
 *
 * Used by recipe checks that need to predict `$round` output exactly.
 */
function roundHalfEven (value, places = 0) {
  const factor = Math.pow(10, places)
  const scaled = value * factor
  const floor = Math.floor(scaled)
  const diff = scaled - floor

  let rounded
  if (diff > 0.5) rounded = floor + 1
  else if (diff < 0.5) rounded = floor
  else rounded = floor % 2 === 0 ? floor : floor + 1 // exactly halfway

  return rounded / factor
}

/** Sum an array of integers. Named because `reduce` with a `+` reads poorly. */
function sum (values) {
  return values.reduce((total, value) => total + value, 0)
}

/** Format integer cents as a human-readable amount, for docs and CLI output. */
function formatCents (cents) {
  return (cents / 100).toFixed(2)
}

module.exports = { roundHalfEven, sum, formatCents }
