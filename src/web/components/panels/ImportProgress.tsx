// How the imports are getting on, at the top right of the canvas area: a card per import, from
// store/imports (the local service runs them whatever the window shows). One file: a line per step, ticked when done,
// turning while under way, red where it stopped, with the reason under them. A folder of lectures: a line per lecture
// with how far it is, a failed one with its reason and a button that imports it again by itself, and the files that
// were left out. A card can be closed once its import is over.
import { useEffect, useRef, type ReactNode } from 'react';
import { t } from '../../../shared/i18n';
import { IMPORT_STEPS, isBatchOver, isJobActive, type ImportBatch, type ImportJob, type ImportStepId, type ImportStepState } from '../../../shared/imports';
import { canImport, titleOfFile } from '../../../shared/lectureOrder';
import { describeImportError, dismissImport, retryImport, useImports, type SendingImport } from '../../store/imports';
import { tNode } from '../../utils/tNode';
import { Notice, PlainButton } from './controls';
import { NoticeCard } from './NoticeCard';
import { STEP_COLORS as COLORS, StepList, StepMark as Mark } from './StepList';

export const IMPORT_STEP_LABELS: Record<ImportStepId, string> = {
  get read() { return t('读取文件'); },
  get scan() { return t('识别扫描页'); },
  get tree() { return t('生成知识树'); },
  get fill() { return t('填写卡片'); },
  get hard() { return t('标出难点'); },
  get links() { return t('给卡片连线'); },
};

/** What a step is called: a past paper is taken apart into questions, and those are linked to what they test. */
const stepLabel = (id: ImportStepId, exam = false): string => (exam && id === 'tree' ? t('拆成题目') : exam && id === 'links' ? t('连到知识点') : IMPORT_STEP_LABELS[id]);

const MARK_OF_JOB: Record<ImportJob['state'], ImportStepState> = { waiting: 'waiting', running: 'running', done: 'done', partial: 'warning', failed: 'error' };

/** The name of a button, in one piece. */
const named = (text: string) => <span style={{ whiteSpace: 'nowrap' }}>{t('「{name}」', { name: text })}</span>;

const retryButton = (batchId: string, job: ImportJob) => <PlainButton onClick={() => void retryImport(batchId, job.id)}>{t('重试')}</PlainButton>;

export function ImportProgress() {
  const batches = useImports((s) => s.batches);
  const sending = useImports((s) => s.sending);
  return (
    <>
      {batches.map((b) => (b.jobs.length === 1 ? <FileCard key={b.id} batch={b} job={b.jobs[0]} /> : <FolderCard key={b.id} batch={b} />))}
      {sending.map((s) => (s.kind === 'file' || s.error ? <SendingFileCard key={s.id} sending={s} /> : <FolderCard key={s.id} sending={s} />))}
    </>
  );
}

/** The pages that could not be read, once they all were tried; '' when there are none. */
function pagesMissed(scan: ImportJob['scan']): string {
  if (!scan?.failed.length || scan.done < scan.total) return '';
  return t('有 {n} 页（第 {pages} 页）没能识别出字，不在卡片里。', { n: scan.failed.length, pages: scan.failed.join(t('、')) });
}

/** The steps a file goes through: reading the pages that are pictures of words only in a file that has some; the cards of
 * a past paper are its questions, which are not written. */
const stepsOf = (scan: ImportJob['scan'], exam = false): ImportStepId[] => IMPORT_STEPS.filter((id) => (id !== 'scan' || (scan?.total ?? 0) > 0) && !(exam && (id === 'fill' || id === 'hard')));

interface StepsProps {
  label: string;
  steps: Record<ImportStepId, ImportStepState>;
  scan?: ImportJob['scan'];
  exam?: boolean;
  filled: number;
  total: number;
  failed: number;
  error: string | null;
  over: boolean;
  onClose: () => void;
  retry?: ReactNode;
}

/** One file: its steps. */
function Steps({ label, steps, scan, exam, filled, total, failed, error, over, onClose, retry }: StepsProps) {
  const step = IMPORT_STEP_LABELS.fill;
  const fillLabel = !total
    ? step
    : failed
      ? t('{step}（{filled}/{total}，{failed} 张失败）', { step, filled, total, failed })
      : t('{step}（{filled}/{total}）', { step, filled, total });
  const scanStep = IMPORT_STEP_LABELS.scan;
  const scanLabel = !scan
    ? scanStep
    : scan.failed.length
      ? t('{step}（{done}/{total}，{failed} 页失败）', { step: scanStep, done: scan.done, total: scan.total, failed: scan.failed.length })
      : t('{step}（{filled}/{total}）', { step: scanStep, filled: scan.done, total: scan.total });
  const missed = pagesMissed(scan);
  const isPartly = IMPORT_STEPS.some((id) => steps[id] === 'warning');
  const state = error ? t('导入没有完成') : !over ? t('正在导入') : isPartly ? t('部分完成') : t('导入完成');
  return (
    <NoticeCard name={t('导入进度')} title={`${state} · ${label}`} hint={label} close={over || error ? { label: t('关闭进度'), act: onClose } : null}>
      <StepList steps={stepsOf(scan, exam).map((id) => ({ id, state: steps[id], label: id === 'fill' ? fillLabel : id === 'scan' ? scanLabel : stepLabel(id, exam) }))} />
      {error ? (
        <Notice tone="error" action={retry}>
          {error}
        </Notice>
      ) : null}
      {missed ? <Notice tone="warning">{missed}</Notice> : null}
      {over && !error && failed ? (
        // the cards that were not written say so themselves, with a button that writes them again
        <Notice tone="warning">{tNode('失败的 {n} 张卡片，可以在卡片上点{retry}。', { n: failed, retry: named(t('一键重试')) })}</Notice>
      ) : null}
      {over && !error && steps.links === 'warning' && exam ? <Notice tone="warning" action={retry}>{t('题目还没有连到知识点，可以重试。')}</Notice> : null}
      {over && !error && steps.links === 'warning' && !exam ? (
        <Notice tone="warning">{tNode('卡片之间还没有连上，可以点{links}，再点{find}。', { links: named(t('连线')), find: named(t('让 AI 找联系')) })}</Notice>
      ) : null}
    </NoticeCard>
  );
}

function FileCard({ batch, job }: { batch: ImportBatch; job: ImportJob }) {
  return (
    <Steps
      label={batch.name}
      steps={job.steps}
      scan={job.scan}
      exam={job.exam}
      filled={job.filled}
      total={job.total}
      failed={job.failed}
      error={job.error ? describeImportError(job.error.code, job.error.message) : null}
      over={!isJobActive(job)}
      onClose={() => void dismissImport(batch.id)}
      retry={job.state === 'failed' || (job.exam && job.state === 'partial') ? retryButton(batch.id, job) : undefined}
    />
  );
}

/** A file on its way to the service: it is being read; or it could not be handed over. */
function SendingFileCard({ sending }: { sending: SendingImport }) {
  const steps: Record<ImportStepId, ImportStepState> = { read: sending.error ? 'error' : 'running', scan: 'waiting', tree: 'waiting', fill: 'waiting', hard: 'waiting', links: 'waiting' };
  return <Steps label={sending.name} steps={steps} filled={0} total={0} failed={0} error={sending.error} over={false} onClose={() => void dismissImport(sending.id)} />;
}

/** What a lecture is doing, or became. */
function statusOf(job: ImportJob): string {
  switch (job.state) {
    case 'waiting':
      return job.exam ? t('等课件导完再连') : t('等待');
    case 'running': {
      const step = IMPORT_STEPS.find((id) => job.steps[id] === 'running') ?? 'read';
      if (step === 'scan' && job.scan) return t('{step} {filled}/{total}', { step: IMPORT_STEP_LABELS.scan, filled: job.scan.done, total: job.scan.total });
      return step === 'fill' && job.total ? t('{step} {filled}/{total}', { step: IMPORT_STEP_LABELS.fill, filled: job.filled, total: job.total }) : stepLabel(step, job.exam);
    }
    case 'done':
      return job.exam ? t('已拆成题目') : t('{n} 张卡片', { n: job.total });
    case 'partial':
      return job.failed ? t('{n} 张失败', { n: job.failed }) : t('没有连线');
    case 'failed': {
      const step = IMPORT_STEPS.find((id) => job.steps[id] === 'error') ?? 'read';
      return t('{step}失败', { step: stepLabel(step, job.exam) });
    }
  }
}

/** Some of `paths`, by their file names: three at most, and how many there are. */
function someOf(paths: string[]): string {
  const names = paths
    .slice(0, 3)
    .map((p) => t('「{name}」', { name: p.split('/').pop() ?? p }))
    .join(t('、'));
  return paths.length > 3 ? t('{names} 等 {n} 个文件', { names, n: paths.length }) : names;
}

/** A folder of lectures (or several files): a line for each, in the order they are imported. */
function FolderCard({ batch, sending }: { batch: ImportBatch; sending?: undefined } | { batch?: undefined; sending: SendingImport }) {
  const jobs: ImportJob[] =
    batch?.jobs ??
    sending!.lectures.map((name, i) => ({ id: `${i}`, workspaceId: '', name, sourceId: '', state: 'waiting', steps: { read: 'waiting', scan: 'waiting', tree: 'waiting', fill: 'waiting', hard: 'waiting', links: 'waiting' }, filled: 0, total: 0, failed: 0, error: null }));
  const name = batch?.name ?? sending!.name;
  const over = batch ? isBatchOver(batch) : false;
  const finished = jobs.filter((j) => !isJobActive(j)).length;
  const whole = (j: ImportJob) => j.state === 'done' && !j.scan?.failed.length;
  const state = !over ? t('正在导入') : jobs.every(whole) ? t('导入完成') : jobs.every((j) => j.state === 'failed') ? t('导入没有完成') : t('部分完成');
  const skipped = batch?.skipped ?? [];
  const unreadable = skipped.filter((p) => !canImport(p));
  const tooBig = skipped.filter((p) => canImport(p));

  // the lecture under way stays in sight in a long list; once all are over, the first one that wants seeing to
  const runningId = jobs.find((j) => j.state === 'running')?.id;
  const troubleId = over ? jobs.find((j) => j.state === 'failed' || j.state === 'partial')?.id : undefined;
  const inSight = runningId ?? troubleId;
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (inSight) listRef.current?.querySelector(`[data-job="${inSight}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [inSight]);

  return (
    <NoticeCard name={t('导入进度')} title={`${state} · ${name}`} hint={name} close={over ? { label: t('关闭进度'), act: () => void dismissImport(batch!.id) } : null}>
      <span className="sk-text-caption" style={{ color: 'var(--sk-ink2)' }}>
        {t('已导入 {n}/{total}', { n: finished, total: jobs.length })}
      </span>
      <ol ref={listRef} aria-label={t('讲义')} className="mx-scroll-fade" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 200, overflowY: 'auto' }}>
        {jobs.map((job) => {
          const mark = job.state === 'done' && !whole(job) ? 'warning' : MARK_OF_JOB[job.state];
          const trouble = batch && (job.state === 'failed' || job.state === 'partial');
          const missed = job.state === 'done' ? pagesMissed(job.scan) : '';
          return (
            <li key={job.id} data-job={job.id} data-state={job.state} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="sk-text-caption" style={{ display: 'flex', alignItems: 'center', gap: 8, color: COLORS[mark] }}>
                <Mark state={mark} />
                <span title={job.name} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: job.state === 'waiting' ? 'var(--sk-ink3)' : 'var(--sk-ink)' }}>
                  {titleOfFile(job.name)}
                </span>
                <span style={{ flex: 'none' }}>{statusOf(job)}</span>
              </span>
              {trouble ? (
                <Notice tone={job.state === 'failed' ? 'error' : 'warning'} action={retryButton(batch.id, job)}>
                  {job.state === 'failed' && job.error
                    ? describeImportError(job.error.code, job.error.message)
                    : job.failed
                      ? t('失败的 {n} 张卡片，可以重试。', { n: job.failed })
                      : job.exam
                        ? t('题目还没有连到知识点，可以重试。')
                        : t('卡片之间还没有连上，可以重试。')}
                </Notice>
              ) : null}
              {missed ? <Notice tone="warning">{missed}</Notice> : null}
            </li>
          );
        })}
      </ol>
      {unreadable.length ? <Notice tone="info">{t('{files}不是 PDF、Word、PowerPoint 或 Markdown，没有导入。', { files: someOf(unreadable) })}</Notice> : null}
      {tooBig.length ? <Notice tone="info">{t('{files}超过 200 MB，没有导入。', { files: someOf(tooBig) })}</Notice> : null}
    </NoticeCard>
  );
}
