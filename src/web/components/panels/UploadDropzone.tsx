// Import: PDF / Word / PowerPoint / Markdown files, a folder of them, or a pasted
// URL. In two parts: the panel hands them to the local service and says there what goes wrong before
// they are in; once they are in, the panel closes, and the card at the top right of the canvas area (ImportProgress)
// shows the rest, which the service runs whatever document is open (store/imports). One file goes into the open
// document; a folder becomes a folder in the sidebar named like it, with a document for each file in it; several
// files a document each. Dropped anywhere on the window they are taken the same way (FileDrop).
// Errors such as EMPTY_OR_SCANNED_DOCUMENT get a plain explanation instead of a raw code.
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { FileUp, FolderOpen, Link2, Upload, X } from 'lucide-react';
import { isCourseWorkspaceId } from '../../../shared/course';
import { isGuide } from '../../../shared/guide';
import { t } from '../../../shared/i18n';
import { IMPORTABLE_EXTENSIONS } from '../../../shared/lectureOrder';
import { api } from '../../api/client';
import { documentForImport, importIntoDocument, importPicked } from '../../store/imports';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { GlassSurface } from '../ui/GlassSurface';
import { GlassPillButton, IconButton, Notice, PlainButton, PrimaryButton } from './controls';
import { importTaken, takeDropHere, useFileDrag } from './FileDrop';
import { errorOf, errorText } from '../../utils/errorText';
import { parseExternalLink, type ParsedLinkMeta } from '../../utils/linkParser';
import { pickedFromFolderInput, takeDrop, type Picked } from '../../utils/droppedFiles';
import { POPOVER_TOP } from '../../utils/chromeLayout';
import { usePanelShift } from '../../utils/usePanelShift';
import { createBox } from '../../../shared/factories';
import { selectedHome } from '../shared/boxActions';

/** A video, with the card that is picked or else by itself, and the window goes to it. */
function addVideoLinkBox(meta: ParsedLinkMeta): void {
  const st = useWorkspaceStore.getState();
  const ws = st.snapshot?.workspace;
  if (!ws) return;
  const box = createBox({
    type: 'link',
    workspaceId: ws.id,
    homeId: selectedHome(),
    payload: {
      url: meta.url,
      kind: 'video',
      title: (meta.provider === 'bilibili' ? t('B 站视频 {id}', { id: meta.videoId ?? '' }) : t('YouTube 视频 {id}', { id: meta.videoId ?? '' })).trim(),
      thumbnailUrl: null,
      embedUrl: meta.embedUrl,
      description: null,
      timestamps: [],
    },
  });
  st.addBox(box);
  st.setSelectedBoxIds([box.id]);
  st.focusBox(box.id);
}

export const ACCEPTED_EXTENSIONS = IMPORTABLE_EXTENSIONS;
const ACCEPT_ATTR = [
  ...ACCEPTED_EXTENSIONS,
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/markdown',
].join(',');

/** What the panel knows of an import: a file, page or folder still being handed over, or what went wrong with it. */
type Phase = { kind: 'idle' } | { kind: 'reading'; name: string } | { kind: 'error'; message: string };

/** The panel that drops from the button. */
const PANEL_WIDTH = 360;

/** A folder input: the browser asks for a folder and gives every file in it, with its path (webkitRelativePath). */
const FOLDER_INPUT = { webkitdirectory: '' } as Record<string, string>;

/** `disabled`: the local service cannot be reached, so there is nowhere to send a file. */
export function UploadDropzone({ disabled: offline = false }: { disabled?: boolean }) {
  const workspaceId = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? null);
  // a file is imported into one lecture: a course is all of them (store/documents.ts openCourse)
  const inCourse = workspaceId !== null && isCourseWorkspaceId(workspaceId);
  const disabled = offline || inCourse;
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [url, setUrl] = useState('');
  const dragging = useFileDrag((s) => s.over);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const panelShift = usePanelShift(anchorRef, open, PANEL_WIDTH);
  const busy = phase.kind === 'reading';
  const shown = open && !disabled;

  // the window's own drop hint stays away while the panel is there to take a drop
  useEffect(() => {
    useFileDrag.setState({ panelOpen: shown });
    return () => useFileDrag.setState({ panelOpen: false });
  }, [shown]);

  /**
   * Hands something over: the panel says it is being read and what goes wrong before it is in; once it is in, the
   * panel closes and the card at the top right shows the rest, which goes on whatever document is open.
   */
  const handOver = async (name: string, go: () => Promise<string | null>) => {
    setOpen(true);
    setPhase({ kind: 'reading', name });
    const error = await go();
    if (error) return setPhase({ kind: 'error', message: error });
    setPhase({ kind: 'idle' });
    setOpen(false);
  };

  const importChosen = (picked: Picked, name: string) => void handOver(name, () => importPicked(picked));

  const submitUrl = (e: FormEvent) => {
    e.preventDefault();
    const value = url.trim();
    if (!value || !workspaceId) return;
    try {
      new URL(value);
    } catch {
      setPhase({ kind: 'error', message: t('这不是有效的网址，请粘贴以 http:// 或 https:// 开头的完整链接。') });
      return;
    }
    setUrl('');
    // A B 站 / YouTube link becomes a LinkBox (embedded player + timestamp notes); other pages are imported as articles.
    const meta = parseExternalLink(value);
    if (meta.kind === 'video') {
      if (!isGuide(workspaceId)) {
        addVideoLinkBox(meta);
        setOpen(false);
        return;
      }
      void handOver(value, () =>
        documentForImport(workspaceId).then(
          () => (addVideoLinkBox(meta), null),
          (e) => errorText(errorOf(e).code, errorOf(e).message, t('导入失败')),
        ),
      );
      return;
    }
    const ws = workspaceId;
    void handOver(value, async () => (await importIntoDocument(ws, value, (id) => api.addSourceUrl(id, { url: value }))).error);
  };

  const onZoneDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    takeDropHere(e.nativeEvent); // the window's own drop handler only forgets the drag, or it would import it a second time
    useFileDrag.setState({ over: false });
    const taken = takeDrop(e.dataTransfer);
    if (taken) void handOver(taken.name, () => importTaken(taken));
  };

  return (
    <div ref={anchorRef} style={{ position: 'relative' }}>
      {/* It stays as it is while an import runs: the card at the top right says how that is getting on. */}
      <GlassPillButton aria-haspopup="dialog" aria-expanded={open && !disabled} disabled={disabled} title={inCourse ? t('课程里不能导入：新建一讲或打开其中一讲，再导入') : undefined} onClick={() => setOpen((o) => !o)}>
        <Upload size={16} />
        {t('导入')}
      </GlassPillButton>

      {open && !disabled ? (
        <GlassSurface
          solid
          role="dialog"
          aria-label={t('导入文档或网页')}
          radius="info"
          style={{
            position: 'absolute',
            right: -panelShift, // right-aligned to the button, moved only to stay inside the line of controls
            top: POPOVER_TOP,
            width: PANEL_WIDTH,
            padding: 16,
            zIndex: 30,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <span className="sk-text-tag" style={{ flex: 1, color: 'var(--sk-ink)' }}>
              {t('导入资料')}
            </span>
            <IconButton label={t('关闭导入')} onClick={() => setOpen(false)}>
              <X size={16} />
            </IconButton>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={onZoneDrop}
            onClick={() => !busy && fileRef.current?.click()}
            className="sk-pressable"
            style={{
              border: `1.5px dashed ${dragging ? 'var(--sk-primary-solid)' : 'var(--sk-border)'}`,
              borderRadius: 'var(--sk-radius-info)',
              padding: '20px 12px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 6,
              cursor: busy ? 'default' : 'pointer',
              background: dragging ? 'var(--sk-blue-surface)' : 'transparent',
              color: 'var(--sk-ink2)',
            }}
          >
            <FileUp size={22} />
            <span className="sk-text-caption">{phase.kind === 'reading' ? t('正在读取「{name}」…', { name: phase.name }) : t('点击选择，或把文件、文件夹拖到这里')}</span>
            <span className="sk-text-mini" style={{ color: 'var(--sk-ink3)' }}>
              PDF · Word · PowerPoint · Markdown
            </span>
            <input
              ref={fileRef}
              type="file"
              multiple
              aria-label={t('选择文件')}
              accept={ACCEPT_ATTR}
              disabled={busy}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length) importChosen({ files, folders: [] }, files.length === 1 ? files[0].name : t('{name} 等 {n} 项', { name: files[0].name, n: files.length }));
              }}
              style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
            />
          </div>

          {/* a course folder: a folder in the sidebar named like it, a document for each lecture file in it */}
          <PlainButton onClick={() => folderRef.current?.click()} disabled={busy} title={t('每个文件一份文档，按文件名里的编号排好，放进同名文件夹')} style={{ justifyContent: 'center' }}>
            <FolderOpen size={16} />
            {t('选择文件夹')}
          </PlainButton>
          <input
            ref={folderRef}
            type="file"
            {...FOLDER_INPUT}
            aria-label={t('选择文件夹')}
            disabled={busy}
            onChange={(e) => {
              const picked = pickedFromFolderInput(e.target.files ?? []);
              e.target.value = '';
              if (picked.folders.length) importChosen(picked, picked.folders[0].name);
            }}
            style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
          />

          <form onSubmit={submitUrl} style={{ display: 'flex', gap: 6 }}>
            <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
              <Link2 size={14} color="var(--sk-ink3)" style={{ position: 'absolute', left: 10 }} />
              <input
                type="url"
                aria-label={t('网页链接')}
                placeholder={t('粘贴网页或 B 站 / YouTube 链接')}
                value={url}
                disabled={busy}
                onChange={(e) => setUrl(e.target.value)}
                className="sk-text-caption"
                style={{
                  flex: 1,
                  minWidth: 0,
                  border: '0.5px solid var(--sk-border)',
                  borderRadius: 'var(--sk-radius-input)',
                  background: 'var(--sk-card)',
                  color: 'var(--sk-ink)',
                  padding: '8px 10px 8px 30px',
                  fontFamily: 'inherit',
                  textOverflow: 'ellipsis',
                }}
              />
            </div>
            <PrimaryButton type="submit" disabled={busy || !url.trim()}>
              {t('抓取')}
            </PrimaryButton>
          </form>

          {phase.kind === 'error' ? <Notice tone="error">{phase.message}</Notice> : null}
        </GlassSurface>
      ) : null}

    </div>
  );
}
