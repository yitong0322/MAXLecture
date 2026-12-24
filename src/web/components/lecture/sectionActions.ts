// What can be done with a section of the framework: from the plus of its box, from the row of buttons beside its box or
// its name, with a key.
import { BookOpen, ListPlus, ListTree, PanelTop, Pencil, SquareDashed } from 'lucide-react';
import { t } from '../../../shared/i18n';
import { courseOf } from '../../store/courseState';
import { lectureToRead } from '../../store/documents';
import { useNaming } from '../../store/writing';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { ROOT_ID } from '../../views/layout';
import { addCardAt, addSectionAt } from '../shared/frameworkActions';
import type { Action } from './Action';

const store = () => useWorkspaceStore.getState();

/** Something new in a box. */
export const makingsIn = (id: string, title: string): Action[] => [
  { name: t('卡片'), title: t('在「{title}」里新建一张卡片', { title }), icon: PanelTop, act: () => addCardAt({ side: 'in', id }) },
  { name: t('框'), title: t('在「{title}」里新建一个框', { title }), icon: SquareDashed, act: () => addSectionAt({ side: 'in', id }) },
];

/** Something new beside a name or under it; the lecture itself has nothing beside it. */
export const namesAt = (id: string): Action[] => [
  ...(id === ROOT_ID ? [] : [{ name: t('同级'), title: t('在后面加一个同级（Enter）'), icon: ListPlus, keys: ['Enter'], act: () => addSectionAt({ side: 'after', id }) }]),
  { name: t('下一级'), title: t('加一个下一级（Tab）'), icon: ListTree, keys: ['Tab'], act: () => addSectionAt({ side: 'in', id: id === ROOT_ID ? null : id }) },
];

export const toThePages = (id: string): Action => ({
  name: t('到通读'),
  title: t('到通读里讲它的那几页'),
  icon: BookOpen,
  act: () => {
    const isCard = store().snapshot!.boxes.some((b) => b.id === id); // one outside the framework
    store().setView('read');
    store().goTo(isCard ? { kind: 'box', id } : { kind: 'section', id });
  },
});

/** Whether a section has pages to read: in a course only what is in a lecture has. */
export const hasPages = (id: string): boolean => !courseOf(store().snapshot) || lectureToRead(id) !== null;

export const anotherName = (id: string): Action => ({ name: t('改名'), title: t('改名（F2）'), icon: Pencil, keys: ['F2'], bare: true, act: () => useNaming.setState({ id }) });
