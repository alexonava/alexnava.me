import assert from "node:assert/strict";

// A failed assert.deepEqual() writes both sides out whole before it compares their text: for an
// array of 20,000 numbers that is 8 GB. These are as strict and name the first difference alone.

/** Typed arrays, buffers and lists of plain values: the same kind, length and values. */
export function sameValues(actual, expected, message = "the values differ") {
  if (!ArrayBuffer.isView(actual) && !Array.isArray(actual)) {
    assert.ok(Object.is(actual, expected), `${message}: ${typeof actual}, not a list`);
    return;
  }
  const at = firstDifference(actual, expected);
  if (at !== null) assert.fail(`${message}: ${at}`);
}

/** The opposite: anything that sameValues() would refuse. */
export function otherValues(actual, expected, message = "the values are the same") {
  assert.ok(firstDifference(actual, expected) !== null, message);
}

function firstDifference(actual, expected) {
  if (actual?.constructor !== expected?.constructor) return "another kind of list";
  if (actual.length !== expected.length) return `${actual.length} values, not ${expected.length}`;
  for (let i = 0; i < actual.length; i++)
    if (!Object.is(actual[i], expected[i]))
      return `value ${i} is ${text(actual[i])}, not ${text(expected[i])}`;
  return null;
}

const text = (value) => (Object.is(value, -0) ? "-0" : String(value));
