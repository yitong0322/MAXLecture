// Links between the cards of a document, found by the model.
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { findLinks, LINKS_SYSTEM_PROMPT } from '../../src/server/pipeline/findLinks';
import { apiPaths } from '../../src/shared/api';
import { createBox } from '../../src/shared/factories';
import type { WorkspaceSnapshot } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';
import { cardId, makeLecture, type LectureInput } from '../helpers/lecture';

const lecture = (links: LectureInput['links'] = [], extras?: LectureInput['extras']) =>
  makeLecture({
    links, extras,
    tree: [
      { title: 'Harris', kids: [{ title: '窗口', pages: [1, 2] }, { title: '张量', pages: [3, 4] }, { title: '响应', pages: [5, 5] }] },
      { title: 'SIFT', pages: [6, 6], kids: [{ title: '尺度', pages: [7, 8] }] },
    ],
  });
/** Of another file, after all the others. */
const other = (title: string) => (ws: string) => [createBox({ type: 'fold', workspaceId: ws, id: cardId(title), payload: { title, sourceId: 'another', status: 'ready' } })];

const answer = (...links: unknown[][]) => JSON.stringify({ links: links.map(([from, to, kind]) => ({ from, to, kind })) });
const says = (...links: unknown[][]) => new FakeModelGateway().enqueue(answer(...links));
const found = async (gateway: FakeModelGateway, s: WorkspaceSnapshot, sourceId?: string) =>
  (await findLinks(gateway, s, { sourceId })).map((e) => [e.sourceBoxId, e.relationType, e.targetBoxId].map((x) => x.replace('card ', '')));

describe('links found by the model', () => {
  it('it is asked about every card, in the order of the lecture: where it is, what it says, and what is linked', async () => {
    const gateway = says();
    await findLinks(gateway, lecture([['张量', '窗口', 'derive']]));
    expect(gateway.calls).toHaveLength(1);
    const [{ tier, system, messages: [{ content }] }] = gateway.calls;
    expect([tier, system]).toEqual(['strong', LINKS_SYSTEM_PROMPT]);
    const said = (t: string) => `${t} 的一句话。 | ${t} 要点一 | ${t} 要点二`;
    expect(content).toContain([...['窗口', '张量', '响应'].map((t, i) => `[${i}] Harris > ${t}: ${said(t)}`), `[3] SIFT: ${said('SIFT')}`, `[4] SIFT > 尺度: ${said('尺度')}`].join('\n'));
    expect(content).toContain('Linked already: 1-0');
  });

  it('a card that was not written speaks with its original, one of the user with its name', async () => {
    const gateway = says();
    const none = { levels: { takeaway: '', key: [] } };
    await findLinks(gateway, makeLecture({ tree: [{ title: 'a', pages: [3, 4], card: { ...none, status: 'error' } }, { title: 'b', mine: [], card: none }] }));
    expect(gateway.calls[0].messages[0].content).toContain('[0] a: a 第 3 页的原文 | a 第 4 页的原文\n[1] b');
  });

  it('each is a link of its kind between two cards', async () => {
    expect(await found(says([0, 1, 'derive'], [2, 4, 'motivate']), lecture())).toEqual([['窗口', 'derive', '张量'], ['响应', 'motivate', '尺度']]);
  });

  it('what is no link is left out: a card with itself, one there is not, another kind, a pair twice or linked by the user', async () => {
    const s = lecture([['响应', '尺度', 'custom', '我的']]);
    const all = says([3, 3, 'next'], [0, 9, 'next'], [-1, 0, 'next'], [0, 2, 'because'], [1.5, 2, 'next'], [0, 1, 'derive'], [1, 0, 'next'], [4, 2, 'contrast'], [4, 1, 'example']);
    expect(await found(all, s)).toEqual([['窗口', 'derive', '张量'], ['尺度', 'example', '张量']]);
  });

  it('a card gets three at most, the first ones, and with those it has', async () => {
    const all = () => says([0, 1, 'next'], [2, 0, 'next'], [0, 3, 'next'], [0, 4, 'next'], [3, 4, 'next']);
    expect(await found(all(), lecture())).toEqual([['窗口', 'next', '张量'], ['响应', 'next', '窗口'], ['窗口', 'next', 'SIFT'], ['SIFT', 'next', '尺度']]);
    expect(await found(all(), lecture([['窗口', '尺度', 'custom', '我的']]))).toEqual([['窗口', 'next', '张量'], ['响应', 'next', '窗口'], ['SIFT', 'next', '尺度']]);
  });

  it('for one file only its own cards are looked at', async () => {
    const gateway = says([0, 1, 'next'], [0, 5, 'next']);
    expect(await found(gateway, lecture([], other('别的')), 'src')).toEqual([['窗口', 'next', '张量']]);
    expect(gateway.calls[0].messages[0].content).not.toContain('别的');
    expect(await found(says([0, 5, 'next']), lecture([], other('别的')))).toEqual([['窗口', 'next', '别的']]);
  });

  it('with fewer than two cards there is nothing to ask', async () => {
    const gateway = new FakeModelGateway();
    expect(await findLinks(gateway, makeLecture({ tree: [{ title: 'a', pages: [1, 1] }] }))).toEqual([]);
    expect(gateway.calls).toEqual([]);
  });

  it('a long document still fits: what the cards say is cut, their names are not', async () => {
    const kids = Array.from({ length: 400 }, (_, i) => ({ title: `第 ${i} 张`, pages: [i + 1, i + 1] as [number, number], card: { levels: { takeaway: '长'.repeat(400), key: [] } } }));
    const gateway = says();
    await findLinks(gateway, makeLecture({ tree: [{ title: 'A', kids }] }));
    const { content } = gateway.calls[0].messages[0];
    expect(content.length).toBeLessThan(62_000);
    expect(content).toContain('[399] A > 第 399 张: 长长');
  });
});

describe('on request, for a document that is there', () => {
  const served = async (gateway?: FakeModelGateway) => {
    const storage = new InMemoryStorageAdapter([lecture()]);
    const app = buildServer({ storage, ...(gateway ? { gateway } : {}) });
    return { storage, ask: (id = 'ws_lecture') => app.inject({ method: 'POST', url: apiPaths.findLinks(id) }) };
  };

  it('the links are sent, and left to the page to keep', async () => {
    const { storage, ask } = await served(says([0, 1, 'derive']));
    const res = await ask();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ edges: [expect.objectContaining({ workspaceId: 'ws_lecture', sourceBoxId: cardId('窗口'), targetBoxId: cardId('张量'), relationType: 'derive', label: null })] });
    expect((await storage.getWorkspaceSnapshot('ws_lecture'))!.edges).toEqual([]);
  });

  it('says what is wrong', async () => {
    expect((await (await served(says())).ask('ws_gone')).statusCode).toBe(404);
    expect((await (await served()).ask()).json().error.code).toBe('NO_MODEL_CONFIGURED');
    const broken = await (await served(new FakeModelGateway().respondWith('没有'))).ask();
    expect([broken.statusCode, broken.json().error.code]).toEqual([502, 'INVALID_MODEL_JSON']);
  });
});
