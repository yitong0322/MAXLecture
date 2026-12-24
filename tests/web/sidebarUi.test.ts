// What the sidebar is showing right now and does not keep between visits.
import { beforeEach, describe, expect, it } from 'vitest';
import { useSidebarUi } from '../../src/web/store/sidebarUi';

const ui = () => useSidebarUi.getState();

beforeEach(() => {
  useSidebarUi.setState({ renamingId: null, closedTreeNodeIds: [], selectedTreeNodeId: null });
});

describe('the knowledge tree in the sidebar', () => {
  it('a node is folded by one toggle and opened again by the next', () => {
    ui().toggleTreeNodeClosed('tn_a');
    ui().toggleTreeNodeClosed('tn_b');
    expect(ui().closedTreeNodeIds).toEqual(['tn_a', 'tn_b']);
    ui().toggleTreeNodeClosed('tn_a');
    expect(ui().closedTreeNodeIds).toEqual(['tn_b']);
  });

  it('keeps which node was picked', () => {
    expect(ui().selectedTreeNodeId).toBeNull();
    ui().setSelectedTreeNodeId('tn_a');
    expect(ui().selectedTreeNodeId).toBe('tn_a');
  });
});
