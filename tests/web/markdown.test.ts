import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../../src/web/components/shared/markdown';

describe('renderMarkdown', () => {
  it('renders markdown, inline and block KaTeX, task boxes; escapes raw HTML and unsafe links', () => {
    const html = renderMarkdown('**粗体** $x^2$\n\n$$\\int f$$\n\n- [ ] 待办\n- [x] 完成\n\n<script>alert(1)</script>\n\n[a](javascript:alert(1)) [b](https://example.com)');
    expect(html).toContain('<strong>粗体</strong>');
    expect(html.match(/class="katex/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('katex-display');
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).not.toContain('<script>');
    expect(html).not.toMatch(/href="javascript/i);
    expect(html).toContain('href="https://example.com"');
  });
});
