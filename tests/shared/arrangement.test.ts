// How the boxes of 嵌套框 stood is saved with the document, so that they stand so again the next time it is opened.
import { describe, expect, it } from 'vitest';
import { SaveSnapshotBodySchema } from '../../src/shared/schemas';
import type { Arrangement } from '../../src/shared/types';
import { makeLecture } from '../helpers/lecture';

describe('how the boxes stood', () => {
  it('is kept when the document is saved, and may be missing', () => {
    const lecture = makeLecture({ tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 1] }] }] });
    const arranged: Arrangement = { order: 'k3j9', at: { 'node A': [null, 0, 0, 1220], 'node a': ['node A', 16, 38, null] } };
    const views = { ...lecture.workspace.views, nested: { ...lecture.workspace.views.nested, arranged } };
    expect(SaveSnapshotBodySchema.parse({ ...lecture, workspace: { ...lecture.workspace, views } }).workspace.views.nested).toEqual(views.nested);
    expect(SaveSnapshotBodySchema.parse(lecture).workspace.views.nested).not.toHaveProperty('arranged');
  });
});
