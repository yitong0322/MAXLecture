// What went wrong, in words for the user, by the code the local service gives.
import { t } from '../../shared/i18n';
import { ApiClientError } from '../api/client';

/** Read when they are shown, in the language of the moment. */
const BY_CODE: Record<string, () => string> = {
  EMPTY_OR_SCANNED_DOCUMENT: () =>
    t('这份文档里没有能读出的文字（可能是空白页、加密文件、全是图片的幻灯片，或扫描页上的字没能识别出来）。请换一份带文字的版本再导入。'),
  UNSUPPORTED_FORMAT: () => t('暂不支持这种文件。可以导入 PDF、Word（.docx）、PowerPoint（.pptx）和 Markdown（.md）。'),
  FETCH_FAILED: () => t('网页抓取失败：地址打不开，或页面需要登录。可以检查链接，或把正文另存为 Markdown 再导入。'),
  NO_MODEL_CONFIGURED: () => t('还没有可用的 AI 模型。请装好 Claude Code、Codex 或 Antigravity 中的一个并登录，再到「设置」里重新检测；也可以在那里填 API Key。'),
  MODEL_ERROR: () => t('调用 AI 模型失败，请稍后重试，或在「设置」里换一个模型。'),
  INVALID_MODEL_JSON: () => t('AI 返回的内容格式不对，没法用。请重试一次，或换一个更强的模型。'),
  NOT_IMPLEMENTED: () => t('后端这部分功能还没就绪。'),
  BUSY: () => t('正在备份或恢复，或者有导入、回答还在进行。等它做完再试一次。'),
  BACKUP_DAMAGED: () => t('这份备份缺了文件或已经损坏，没法恢复。可以换一份备份。'),
  RESTORING: () => t('正在恢复备份，这一步没有保存。恢复完成后窗口会重新打开。'),
};

const REASON_MAX = 240;

/** `otherwise`: what to say before the reason when the code is not known. */
export function errorText(code: string | undefined, reason: string, otherwise: string): string {
  const text = (code && BY_CODE[code]?.()) || t('{otherwise}：{reason}', { otherwise, reason });
  // A failed model call says why on a line of its own: "try another model" does not help when the cause is, say,
  // a sign-in that ran out or a model the account may not use.
  const why = reason.trim();
  if (code !== 'MODEL_ERROR' || !why) return text;
  return t('{text}\n原因：{why}', { text, why: why.length > REASON_MAX ? `${why.slice(0, REASON_MAX)}…` : why });
}

export function errorOf(e: unknown): { code?: string; message: string } {
  if (e instanceof ApiClientError) return { code: e.code, message: e.message };
  const code = (e as { code?: unknown })?.code;
  return { code: typeof code === 'string' ? code : undefined, message: e instanceof Error ? e.message : String(e) };
}
