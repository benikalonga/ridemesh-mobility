import { describe, expect, it } from 'vitest';
import { allocate, applyBps, fromMinor, roundHalfEven, toMinor } from './money';

describe('money', () => {
  it('parses decimal strings into minor units', () => {
    expect(toMinor('1234.56', 'USD')).toBe(123456);
    expect(toMinor('7', 'USD')).toBe(700);
    expect(toMinor('-0.05', 'USD')).toBe(-5);
    expect(toMinor('1500', 'XAF')).toBe(1500);
    expect(() => toMinor('1.234', 'USD')).toThrow();
  });

  it('formats minor units back to strings', () => {
    expect(fromMinor(123456, 'USD')).toBe('1234.56');
    expect(fromMinor(-5, 'USD')).toBe('-0.05');
    expect(fromMinor(1500, 'XAF')).toBe('1500');
  });

  it('rounds half to even', () => {
    expect(roundHalfEven(2.5)).toBe(2);
    expect(roundHalfEven(3.5)).toBe(4);
    expect(roundHalfEven(2.51)).toBe(3);
  });

  it('applies basis points', () => {
    expect(applyBps(10_000, 150)).toBe(150);
    expect(applyBps(333, 5000)).toBe(166);
  });

  it('allocates without losing a cent', () => {
    const parts = allocate(100, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(parts.sort()).toEqual([33, 33, 34]);
  });
});
