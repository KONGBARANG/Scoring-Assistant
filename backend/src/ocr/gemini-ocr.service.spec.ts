import { describe, expect, it } from 'vitest';
import { GeminiOcrService } from './gemini-ocr.service.js';

describe('GeminiOcrService score selection', () => {
  const service = new GeminiOcrService();

  it('keeps the raw score for valid denominators', () => {
    expect(service.scoreToRawScore({ numerator: 70, denominator: 100 })).toBe(70);
    expect(service.scoreToRawScore({ numerator: 50, denominator: 60 })).toBe(50);
  });

  it('rejects invalid score fractions', () => {
    expect(service.scoreToRawScore(null)).toBeNull();
    expect(service.scoreToRawScore({ numerator: 101, denominator: 100 })).toBeNull();
    expect(service.scoreToRawScore({ numerator: 50, denominator: 0 })).toBeNull();
  });

  it('prefers the top-right score over the Total Marks score', () => {
    expect(
      service.selectPreferredScore(
        { numerator: 70, denominator: 100 },
        { numerator: 40, denominator: 60 }
      )
    ).toEqual({ score: 70, source: 'topRight' });
  });

  it('uses the raw Total Marks score when no valid top-right score exists', () => {
    expect(
      service.selectPreferredScore(
        null,
        { numerator: 50, denominator: 60 }
      )
    ).toEqual({ score: 50, source: 'totalMarks' });
  });
});
