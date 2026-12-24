// A text field as high as what is in it, with keys to leave it: Escape and ⌘Enter. While an input method is at work both
// are for that.
import type { KeyboardEvent, TextareaHTMLAttributes } from 'react';

interface GrowingTextProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> {
  value: string;
  onChange(value: string): void;
  onCancel?(): void;
  onDone?(): void;
}

export function GrowingText({ value, onChange, onCancel, onDone, onKeyDown, className = '', ...rest }: GrowingTextProps) {
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    const then = e.key === 'Escape' ? onCancel : e.key === 'Enter' && (e.metaKey || e.ctrlKey) ? onDone : undefined;
    if (!then) return;
    e.preventDefault();
    e.stopPropagation();
    then();
  };
  // its height is that of the same text behind it
  return (
    <div className={`mx-growing nodrag nopan ${className}`} data-text={`${value}\n`}>
      <textarea {...rest} rows={1} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={keys} />
    </div>
  );
}
