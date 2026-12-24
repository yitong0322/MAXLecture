// A block that is opened large, over the canvas: an interactive figure to use, a video to watch, a page to read closely.
import { t } from '../../../shared/i18n';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { InteractiveView } from '../boxes/InteractiveBlock';
import { LinkView, linkTitle } from '../boxes/LinkBlock';
import { SourceViewer } from '../boxes/SourceBlock';
import { Modal } from '../panels/controls';

export function OpenBlock() {
  const box = useWorkspaceStore((s) => (s.ui.openBoxId ? findBox(s, s.ui.openBoxId) : undefined));
  const close = () => useWorkspaceStore.getState().openBox(null);
  if (box?.type === 'source') return <SourceViewer box={box} onClose={close} />;
  if (box?.type === 'interactive') {
    const title = box.payload.title || box.payload.prompt || t('互动图解');
    return <Modal label={title} title={title} width={960} onClose={close}><InteractiveView box={box} /></Modal>;
  }
  if (box?.type === 'link') return <Modal label={linkTitle(box)} title={linkTitle(box)} width={760} onClose={close}><LinkView box={box} /></Modal>;
  return null;
}
