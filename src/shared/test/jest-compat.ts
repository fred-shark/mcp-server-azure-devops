/**
 * Minimal Jest-style `expect` and `fn` on top of `node:assert` for the
 * task-context-export tests, which were written for Jest before the project
 * moved to `node:test`. Only the matchers those tests use are implemented.
 */
import assert from 'node:assert/strict';
import { isDeepStrictEqual, types } from 'node:util';

type AnyFunction = (...args: never[]) => unknown;

export interface Mock<T extends AnyFunction = AnyFunction> {
  (...args: Parameters<T>): ReturnType<T>;
  mock: { calls: Parameters<T>[] };
  mockImplementation(impl: T): Mock<T>;
  mockResolvedValue(value: Awaited<ReturnType<T>>): Mock<T>;
  mockRejectedValue(error: unknown): Mock<T>;
  mockClear(): void;
}

const allMocks = new Set<Mock>();

export function fn<T extends AnyFunction = AnyFunction>(impl?: T): Mock<T> {
  let implementation: AnyFunction | undefined = impl;
  const calls: Parameters<T>[] = [];
  const mockFn = ((...args: Parameters<T>) => {
    calls.push(args);
    return implementation?.(...(args as never[]));
  }) as Mock<T>;
  mockFn.mock = { calls };
  mockFn.mockImplementation = (next) => {
    implementation = next;
    return mockFn;
  };
  mockFn.mockResolvedValue = (value) => {
    implementation = async () => value;
    return mockFn;
  };
  mockFn.mockRejectedValue = (error) => {
    implementation = async () => {
      throw error;
    };
    return mockFn;
  };
  mockFn.mockClear = () => {
    calls.length = 0;
  };
  allMocks.add(mockFn);
  return mockFn;
}

export function clearAllMocks(): void {
  for (const mockFn of allMocks) {
    mockFn.mockClear();
  }
}

const OBJECT_CONTAINING = Symbol('objectContaining');

interface ObjectContaining {
  readonly [OBJECT_CONTAINING]: Record<string, unknown>;
}

function containedObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' &&
    value !== null &&
    OBJECT_CONTAINING in value
    ? (value as ObjectContaining)[OBJECT_CONTAINING]
    : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !types.isDate(value) &&
    !types.isRegExp(value)
  );
}

/** Jest `toEqual` semantics: recursive, ignores undefined properties. */
function equals(actual: unknown, expected: unknown): boolean {
  const contained = containedObject(expected);
  if (contained) {
    return matchesObject(actual, contained);
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, i) => equals(actual[i], item))
    );
  }
  if (isPlainObject(expected)) {
    if (!isPlainObject(actual)) {
      return false;
    }
    const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
    for (const key of keys) {
      if (!equals(actual[key], expected[key])) {
        return false;
      }
    }
    return true;
  }
  return isDeepStrictEqual(actual, expected);
}

/** Jest `toMatchObject` semantics: expected is a recursive subset. */
function matchesObject(actual: unknown, expected: unknown): boolean {
  const contained = containedObject(expected);
  if (contained) {
    return matchesObject(actual, contained);
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, i) => matchesObject(actual[i], item))
    );
  }
  if (isPlainObject(expected)) {
    return (
      isPlainObject(actual) &&
      Object.entries(expected).every(([key, value]) =>
        matchesObject(actual[key], value),
      )
    );
  }
  return isDeepStrictEqual(actual, expected);
}

function describeValue(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function errorMatches(error: unknown, expected?: string | RegExp): boolean {
  if (expected === undefined) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return typeof expected === 'string'
    ? message.includes(expected)
    : expected.test(message);
}

function makeMatchers(actual: unknown, negate: boolean) {
  const check = (pass: boolean, message: () => string): void => {
    if (pass === negate) {
      assert.fail(`${negate ? 'Expected not: ' : ''}${message()}`);
    }
  };
  const calls = (): unknown[][] => {
    const mockFn = actual as Partial<Mock>;
    assert.ok(mockFn.mock, 'Expected a mock function');
    return mockFn.mock.calls;
  };

  return {
    toBe(expected: unknown) {
      check(
        Object.is(actual, expected),
        () => `${describeValue(actual)} to be ${describeValue(expected)}`,
      );
    },
    toEqual(expected: unknown) {
      check(
        equals(actual, expected),
        () => `${describeValue(actual)} to equal ${describeValue(expected)}`,
      );
    },
    toMatchObject(expected: unknown) {
      check(
        matchesObject(actual, expected),
        () => `${describeValue(actual)} to match ${describeValue(expected)}`,
      );
    },
    toContain(expected: unknown) {
      const pass =
        typeof actual === 'string'
          ? actual.includes(String(expected))
          : Array.isArray(actual) && actual.includes(expected);
      check(
        pass,
        () => `${describeValue(actual)} to contain ${describeValue(expected)}`,
      );
    },
    toBeUndefined() {
      check(
        actual === undefined,
        () => `${describeValue(actual)} to be undefined`,
      );
    },
    toBeLessThanOrEqual(expected: number) {
      check(
        (actual as number) <= expected,
        () => `${String(actual)} to be <= ${expected}`,
      );
    },
    toHaveLength(expected: number) {
      const length = (actual as { length?: number } | null)?.length;
      check(
        length === expected,
        () => `length ${String(length)} to be ${expected}`,
      );
    },
    toMatch(expected: RegExp | string) {
      const text = String(actual);
      check(
        typeof expected === 'string'
          ? text.includes(expected)
          : expected.test(text),
        () => `${text} to match ${String(expected)}`,
      );
    },
    toThrow(expected?: string | RegExp) {
      let thrown: unknown;
      let didThrow = false;
      try {
        (actual as () => unknown)();
      } catch (error) {
        didThrow = true;
        thrown = error;
      }
      check(
        didThrow && errorMatches(thrown, expected),
        () => `function to throw ${String(expected ?? '')}`,
      );
    },
    toHaveBeenCalled() {
      check(calls().length > 0, () => 'mock to have been called');
    },
    toHaveBeenCalledTimes(expected: number) {
      const count = calls().length;
      check(
        count === expected,
        () => `mock to have been called ${expected} times, got ${count}`,
      );
    },
    toHaveBeenCalledWith(...expected: unknown[]) {
      const all = calls();
      check(
        all.some((args) => equals(args, expected)),
        () =>
          `mock to have been called with ${describeValue(expected)}; calls: ${describeValue(all)}`,
      );
    },
  };
}

type Matchers = ReturnType<typeof makeMatchers>;
type AsyncMatchers = {
  [K in keyof Matchers]: (...args: Parameters<Matchers[K]>) => Promise<void>;
};

function makeAsyncMatchers(
  promise: unknown,
  mode: 'resolves' | 'rejects',
): AsyncMatchers {
  const settle = async (): Promise<unknown> => {
    let rejected = false;
    let value: unknown;
    try {
      value = await promise;
    } catch (error) {
      rejected = true;
      value = error;
    }
    // Assert outside the try block so the failure is not caught above.
    if (mode === 'rejects' && !rejected) {
      assert.fail(
        `Expected promise to reject, but it resolved with ${describeValue(value)}`,
      );
    }
    if (mode === 'resolves' && rejected) {
      throw value;
    }
    return value;
  };
  const proxy = {} as AsyncMatchers;
  for (const name of Object.keys(makeMatchers(undefined, false))) {
    const key = name as keyof Matchers;
    (proxy as Record<string, unknown>)[key] = async (...args: unknown[]) => {
      const value = await settle();
      if (mode === 'rejects' && key === 'toThrow') {
        const expected = args[0] as string | RegExp | undefined;
        assert.ok(
          errorMatches(value, expected),
          `Expected rejection matching ${String(expected ?? '')}, got ${String(value)}`,
        );
        return;
      }
      (makeMatchers(value, false)[key] as (...a: unknown[]) => void)(...args);
    };
  }
  return proxy;
}

export function expect(actual: unknown) {
  return {
    ...makeMatchers(actual, false),
    not: makeMatchers(actual, true),
    resolves: makeAsyncMatchers(actual, 'resolves'),
    rejects: makeAsyncMatchers(actual, 'rejects'),
  };
}

expect.objectContaining = (expected: Record<string, unknown>): unknown => {
  const matcher: ObjectContaining = { [OBJECT_CONTAINING]: expected };
  return matcher;
};
