// What the canvas draws of a lecture, with every piece as large as the test says, as useDrawn makes it in the App.
import { outlineOf } from '../../src/shared/outline';
import type { LectureView, Size, TextLevel, WorkspaceSnapshot } from '../../src/shared/types';
import type { Drawn } from '../../src/web/components/lecture/useDrawn';
import { sceneOf } from '../../src/web/views/scene';

interface Options { opened?: string[]; sizeOf?: (id: string) => Size }

export function drawnOf(lecture: WorkspaceSnapshot, view: LectureView, level: TextLevel, { opened = [], sizeOf = () => ({ w: 256, h: 100 }) }: Options = {}): Drawn {
  const outline = outlineOf(lecture);
  const ids = new Set(opened);
  const scene = sceneOf({ outline, edges: lecture.edges, sources: lecture.sources, view, level, opened: ids, onlyCited: false, sizeOf, ratioOf: () => 0.75 });
  return { view, level, outline, scene, look: JSON.stringify([view, level]), opened: ids, settled: true, layout: scene.layout, language: 'zh' };
}
