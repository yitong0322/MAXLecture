import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GlassPillButton } from '../../src/web/components/panels/controls';

describe('GlassPillButton', () => {
  // In a course the import button cannot be pressed, and the course's tree passes under the toolbar: a see-through
  // glass would show the names under it through the word 导入.
  it('one that cannot be pressed keeps its glass whole and makes only what is on it faint', () => {
    render(
      <GlassPillButton disabled title="课程里不能导入">
        导入
      </GlassPillButton>,
    );
    const button = screen.getByRole('button', { name: '导入' });
    const glass = button.parentElement!;
    expect(glass.style.opacity === '' || glass.style.opacity === '1').toBe(true);
    expect(button.style.opacity).toBe('0.6');
  });

  it('one that can be pressed is not faint', () => {
    render(<GlassPillButton>导出</GlassPillButton>);
    const button = screen.getByRole('button', { name: '导出' });
    expect(button.style.opacity === '' || button.style.opacity === '1').toBe(true);
  });
});
