import test from "node:test";
import assert from "node:assert/strict";

import {
    add,
    subtract,
    multiply,
    divide
} from "../src/calculator.js";

test("should add two numbers", () => {
    assert.equal(add(5, 3), 8);
});

test("should subtract two numbers", () => {
    assert.equal(subtract(5, 3), 2);
});

test("should multiply two numbers", () => {
    assert.equal(multiply(5, 3), 15);
});

test("should divide two numbers", () => {
    assert.equal(divide(10, 2), 5);
});

test("should reject division by zero", () => {
    assert.throws(
        () => divide(10, 0),
        /Cannot divide by zero/
    );
});