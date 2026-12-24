// Past papers: how a question names where it is from, how papers stand in order, and which course a paper belongs to.
import { afterEach, describe, expect, it } from 'vitest';
import { byYear, courseAround, namesPaper, paperName, questionLabel } from '../../src/shared/exams';
import { setLanguage } from '../../src/shared/i18n';
import type { LibraryNode } from '../../src/shared/types';

afterEach(() => setLanguage('zh'));

describe('a question', () => {
  it('says its year, its exam and its number', () => {
    expect(questionLabel({ year: '2023', exam: '期末', number: '3(a)' })).toBe('2023 期末 Q3(a)');
    expect(questionLabel({ year: null, exam: '作业 2', number: '1' })).toBe('作业 2 Q1');
    expect(questionLabel({ year: '2022', exam: '', number: 'A2' })).toBe('2022 A2');
    expect(paperName({ year: '2023', name: '期末' })).toBe('2023 期末');
  });
});

describe('papers in order', () => {
  it('the newest year first, then by the name of the exam; those without a year last', () => {
    const papers = [{ year: null, name: '作业 10' }, { year: '2021', name: '期末' }, { year: '2023', name: '期中' }, { year: null, name: '作业 2' }, { year: '2023', name: '期末' }];
    expect([...papers].sort(byYear).slice(0, 2).map((p) => p.name).sort()).toEqual(['期中', '期末'].sort());
    expect([...papers].sort(byYear).map((p) => p.year)).toEqual(['2023', '2023', '2021', null, null]);
    expect([...papers].sort(byYear).slice(3).map((p) => p.name)).toEqual(['作业 2', '作业 10']);
  });
});

describe('the course of a paper', () => {
  const doc = (id: string, exam = false): LibraryNode => ({ kind: 'document', id, title: id, updatedAt: '', ...(exam ? { exam: { year: null, name: '' } } : {}) });
  const folder = (id: string, children: LibraryNode[]): LibraryNode => ({ kind: 'folder', id, name: id, children });

  it('is the nearest folder around it that has lectures', () => {
    const tree = [folder('sem', [folder('cv', [doc('l1'), doc('l2'), folder('past', [doc('e1', true), doc('e2', true)])]), folder('nlp', [doc('m1'), doc('e3', true)])]), doc('x')];
    expect(courseAround(tree, 'e1')).toMatchObject({ folderId: 'cv', lectures: ['l1', 'l2'], exams: ['e1', 'e2'] });
    expect(courseAround(tree, 'e3')).toMatchObject({ folderId: 'nlp', lectures: ['m1'], exams: ['e3'] });
    expect(courseAround(tree, 'l2')).toMatchObject({ folderId: 'cv', exams: ['e1', 'e2'] });
    expect(courseAround(tree, 'x')).toBeNull();
  });

  it('without any lecture it is the folder it is in', () => {
    expect(courseAround([folder('past', [doc('e1', true)])], 'e1')).toMatchObject({ folderId: 'past', lectures: [], exams: ['e1'] });
  });
});

describe('whether a title already names its paper', () => {
  it('ignores spaces and case, so 2023期末 needs no 2023 期末 beside it', () => {
    expect(namesPaper('2023期末', { year: '2023', name: '期末' })).toBe(true);
    expect(namesPaper('Final 2023', { year: '2023', name: 'final' })).toBe(false);
    expect(namesPaper('cv-2023 FINAL.pdf', { year: '2023', name: 'final' })).toBe(true);
    expect(namesPaper('试卷一', { year: '2023', name: '期末' })).toBe(false);
  });
});
