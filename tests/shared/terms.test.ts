import { describe, expect, it } from 'vitest';
import { linesFor } from '../../src/shared/terms';

const lines = (...rows: Array<[string, number]>) => rows.map(([text, right]) => ({ text, right }));

describe('the lines of a page a sentence comes from', () => {
  const dropout = lines(['Each unit is dropped with probability p during training', 0.6], ['At test time all units are kept and scaled', 0.5], ['It works like averaging many smaller networks', 0.52]);

  it('are the points of a list that share its words, though nothing ends them', () => {
    expect(linesFor(dropout, 'At test time every unit is kept, and scaled.')).toEqual([1]);
    expect(linesFor(dropout, '训练时以概率 p 随机 dropped 一些神经元')).toEqual([0]);
    expect(linesFor(dropout, 'Units are dropped during training, and kept and scaled at test time.')).toEqual([0, 1]);
  });

  it('are all of them where the words do not tell', () => {
    expect(linesFor(dropout, '相当于对许多小网络取平均。')).toEqual([0, 1, 2]);
    expect(linesFor(lines(['only one', 0.3]), 'x')).toEqual([0]);
  });

  it('keep a sentence that goes over two lines whole', () => {
    const wrapped = lines(['Momentum adds up the past gradients so that the', 0.9], ['step does not swing', 0.3], ['Adam scales each step by the squares', 0.8]);
    expect(linesFor(wrapped, 'Momentum adds up past gradients.')).toEqual([0, 1]);
    expect(linesFor(wrapped, 'Adam scales by squares.')).toEqual([2]);
  });
});
