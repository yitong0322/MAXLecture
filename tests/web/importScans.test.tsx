// Importing a file with pages that are pictures of words (scans): reading them is a step of the import card of its own.
// The local service runs the import (src/server/imports/importQueue.ts) and says how far it is; the card shows it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { ImportProgress } from '../../src/web/components/panels/ImportProgress';
import { receive, useImports } from '../../src/web/store/imports';
import { useReadPages } from '../../src/web/store/readPages';
import { setLanguage } from '../../src/shared/i18n';
import type { ImportBatch, ImportJob, ImportStepId, ImportStepState } from '../../src/shared/imports';

const card = () => screen.queryByRole('status', { name: '导入进度' });
const steps = () => [...card()!.querySelector('ol')!.querySelectorAll('li')];
const step = (label: RegExp) => steps().find((li) => label.test(li.textContent ?? ''))!;

const STEPS: Record<ImportStepId, ImportStepState> = { read: 'done', scan: 'waiting', tree: 'running', fill: 'waiting', hard: 'waiting', links: 'waiting' };

function lecture(name: string, more: Partial<ImportJob> = {}): ImportJob {
  return { id: `job_${name}`, workspaceId: `ws_${name}`, name, sourceId: `src_${name}`, state: 'running', steps: STEPS, filled: 0, total: 0, failed: 0, error: null, ...more };
}
const batch = (kind: ImportBatch['kind'], jobs: ImportJob[]): ImportBatch => ({ id: 'imp_1', kind, name: kind === 'file' ? 'scan.pdf' : '第三周', createdAt: '', jobs, skipped: [] });
/** The service says how far the pages are. */
const scanned = (job: ImportJob, done: number, failed: number[] = [], total = 3): ImportJob => ({
  ...job,
  scan: { done, total, failed },
  steps: { ...job.steps, ...(done < total ? { scan: 'running', tree: 'waiting' } : { scan: failed.length ? 'warning' : 'done', tree: 'running' }) },
});
const send = (job: ImportJob) => act(() => receive({ type: 'job', batchId: 'imp_1', job }));

beforeEach(() => {
  useImports.setState({ batches: [], sending: [] });
  useReadPages.setState({ times: {} });
  render(<ImportProgress />);
});
afterEach(() => act(() => setLanguage('zh')));

describe('reading the pages that are pictures of words', () => {
  it('is the step after reading the file, page by page, and the framework waits for it', () => {
    const job = lecture('scan.pdf');
    act(() => receive({ type: 'hello', batches: [batch('file', [job])] }));
    // a file without such pages has no such step
    expect(steps().map((li) => li.dataset.step)).toEqual(['read', 'tree', 'fill', 'hard', 'links']);
    send(scanned(job, 0));
    expect(steps().map((li) => li.dataset.step)).toEqual(['read', 'scan', 'tree', 'fill', 'hard', 'links']);
    expect(step(/识别扫描页/)).toHaveTextContent('识别扫描页（0/3）');
    expect(step(/识别扫描页/).dataset.state).toBe('running');
    expect(step(/生成知识树/).dataset.state).toBe('waiting');
    send(scanned(job, 2));
    expect(step(/识别扫描页/)).toHaveTextContent('识别扫描页（2/3）');
    expect(useReadPages.getState().times).toEqual({});
    send(scanned(job, 3));
    expect(step(/识别扫描页/).dataset.state).toBe('done');
    expect(step(/生成知识树/).dataset.state).toBe('running');
    // pages of it shown meanwhile ask for their words again
    expect(Object.keys(useReadPages.getState().times)).toEqual(['src_scan.pdf']);
  });

  it('says which pages could not be read, and the import goes on', () => {
    const job = lecture('scan.pdf');
    act(() => receive({ type: 'hello', batches: [batch('file', [job])] }));
    send(scanned(job, 1, [1]));
    expect(step(/识别扫描页/)).toHaveTextContent('识别扫描页（1/3，1 页失败）');
    const read = scanned(job, 3, [1, 3]);
    send(read);
    expect(step(/识别扫描页/)).toHaveTextContent('识别扫描页（3/3，2 页失败）');
    expect(step(/识别扫描页/).dataset.state).toBe('warning');
    expect(step(/生成知识树/).dataset.state).toBe('running');
    send({ ...read, state: 'done', filled: 4, total: 4, steps: { read: 'done', scan: 'warning', tree: 'done', fill: 'done', hard: 'done', links: 'done' } });
    expect(card()).toHaveTextContent('部分完成 · scan.pdf');
    expect(within(card()!).getByRole('status')).toHaveTextContent(/^有 2 页（第 1、3 页）没能识别出字，不在卡片里。$/);
    expect(within(card()!).queryByRole('button', { name: '重试' })).not.toBeInTheDocument(); // reading them again would not make them out
  });

  it('in a course folder: the lecture says how far its pages are, and which could not be read once it is done', () => {
    const first = lecture('第一讲.pdf');
    const second = lecture('第二讲.pdf', { state: 'waiting', steps: { ...STEPS, read: 'waiting', tree: 'waiting' } });
    act(() => receive({ type: 'hello', batches: [batch('folder', [first, second])] }));
    send(scanned(first, 2, [2]));
    const row = (name: string) => within(card()!).getAllByRole('listitem').find((li) => li.textContent?.startsWith(name))!;
    expect(row('第一讲')).toHaveTextContent('识别扫描页 2/3');
    send({ ...scanned(first, 3, [2]), state: 'done', filled: 4, total: 4, steps: { read: 'done', scan: 'warning', tree: 'done', fill: 'done', hard: 'done', links: 'done' } });
    send({ ...second, state: 'done', filled: 2, total: 2, steps: { ...STEPS, tree: 'done', fill: 'done', hard: 'done', links: 'done' } });
    expect(row('第一讲')).toHaveTextContent('4 张卡片');
    expect(within(row('第一讲')).getByRole('status')).toHaveTextContent('有 1 页（第 2 页）没能识别出字，不在卡片里。');
    expect(card()).toHaveTextContent('部分完成 · 第三周');
  });

  it('speaks English when English is chosen', () => {
    act(() => setLanguage('en'));
    const job = lecture('scan.pdf');
    act(() => receive({ type: 'hello', batches: [batch('file', [scanned(job, 2, [1])])] }));
    expect(screen.getByRole('status', { name: 'Import progress' })).toHaveTextContent('Read the scanned pages (2/3, 1 failed)');
  });
});
