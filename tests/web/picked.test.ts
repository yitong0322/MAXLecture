// One thing is picked at a time: cards and blocks, or a section of the framework.
import { beforeEach, describe, expect, it } from 'vitest';
import { createBox } from '../../src/shared/factories';
import { pickBoxes, pickSection } from '../../src/web/store/picked';
import { useSidebarUi } from '../../src/web/store/sidebarUi';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { cardId, makeLecture, nodeId } from '../helpers/lecture';

const picked = () => [useWorkspaceStore.getState().ui.selectedBoxIds, useSidebarUi.getState().selectedTreeNodeId];

beforeEach(() => {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
  useSidebarUi.setState({ selectedTreeNodeId: null });
  const lecture = makeLecture({
    tree: [{ title: 'A', pages: [1, 1], kids: [{ title: 'a', pages: [2, 2] }, { title: 'b', pages: [3, 3] }] }, { title: 'E' }],
    extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('a') }), createBox({ type: 'fold', workspaceId: ws, id: 'loose', payload: { title: 'loose' } })],
  });
  useWorkspaceStore.getState().loadSnapshot(lecture);
});

describe('what is picked', () => {
  it('a section that is nothing but its card is picked with it, whichever one picks', () => {
    pickSection(nodeId('a'));
    expect(picked()).toEqual([[cardId('a')], nodeId('a')]);
    pickBoxes([cardId('b')]);
    expect(picked()).toEqual([[cardId('b')], nodeId('b')]);
  });

  it('a section with others in it, or with nothing, alone; so is the card it has itself', () => {
    pickBoxes([cardId('a')]);
    pickSection(nodeId('A'));
    expect(picked()).toEqual([[], nodeId('A')]);
    pickBoxes([cardId('A')]);
    expect(picked()).toEqual([[cardId('A')], null]);
    pickSection(nodeId('E'));
    expect(picked()).toEqual([[], nodeId('E')]);
  });

  it('a block, or several cards: no section', () => {
    pickSection(nodeId('a'));
    pickBoxes(['note']);
    expect(picked()).toEqual([['note'], null]);
    pickSection(nodeId('a'));
    pickBoxes([cardId('a'), cardId('b')]);
    expect(picked()).toEqual([[cardId('a'), cardId('b')], null]);
  });

  it('a card outside the framework stands in the tree as if it were a section', () => {
    for (const pick of [() => pickSection('loose'), () => pickBoxes(['loose'])]) {
      pick();
      expect(picked()).toEqual([['loose'], 'loose']);
    }
  });

  it('nothing', () => {
    pickSection(nodeId('a'));
    pickSection(null);
    expect(picked()).toEqual([[], null]);
    pickBoxes([cardId('a')]);
    pickBoxes([]);
    expect(picked()).toEqual([[], null]);
  });
});
