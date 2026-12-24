// The state of the open document's autosave in words. Shown next to the sidebar's title, and on the button that
// brings the sidebar back while it is hidden.
import { t } from '../../../shared/i18n';
import { useWorkspaceStore, type SaveStatus } from '../../store/workspaceStore';

const SAVE_LABEL: Record<SaveStatus, () => string> = {
  idle: () => '',
  pending: () => t('未保存'),
  saving: () => t('保存中…'),
  saved: () => t('已保存'),
  error: () => t('保存失败'),
};

/** The save state of the open document ('' while there is nothing to say yet); null when no document is open. */
export function useSaveLabel(): string | null {
  return useWorkspaceStore((s) => (s.snapshot ? SAVE_LABEL[s.saveStatus]() : null));
}
