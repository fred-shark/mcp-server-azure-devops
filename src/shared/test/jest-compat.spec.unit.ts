import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { expect, fn } from './jest-compat.ts';

void describe('jest-compat expect', () => {
  void it('rejects.toThrow fails when the promise resolves', async () => {
    await assert.rejects(
      expect(Promise.resolve(42)).rejects.toThrow(),
      /Expected promise to reject/,
    );
  });

  void it('rejects.toThrow checks the rejection message', async () => {
    await expect(Promise.reject(new Error('boom'))).rejects.toThrow('boom');
    await assert.rejects(
      expect(Promise.reject(new Error('boom'))).rejects.toThrow('other'),
      /Expected rejection matching other/,
    );
  });

  void it('resolves fails when the promise rejects', async () => {
    await assert.rejects(
      expect(Promise.reject(new Error('boom'))).resolves.toBe(1),
      /boom/,
    );
  });

  void it('toEqual ignores undefined properties and supports objectContaining', () => {
    expect({ a: 1, b: undefined }).toEqual({ a: 1 });
    expect([{ a: 1, b: 2 }]).toEqual([expect.objectContaining({ a: 1 })]);
    assert.throws(() => expect({ a: 1 }).toEqual({ a: 2 }));
  });

  void it('not inverts matchers', () => {
    expect(1).not.toBe(2);
    assert.throws(() => expect(1).not.toBe(1));
  });

  void it('fn records calls and returns configured values', async () => {
    const mockFn = fn<(value: number) => Promise<number>>();
    mockFn.mockResolvedValue(5);
    assert.equal(await mockFn(1), 5);
    expect(mockFn).toHaveBeenCalledTimes(1);
    expect(mockFn).toHaveBeenCalledWith(1);
  });
});
