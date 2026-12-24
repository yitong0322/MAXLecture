// What the guide says, in both languages. Names of buttons and places are those of the interface (src/shared/i18n):
// when one of them changes there, it changes here. Only what the app does is said.
import type { Language } from '../../shared/i18n';

export interface GuideCard {
  title: string;
  takeaway: string;
  key: string[];
}

export interface GuideWords {
  title: string;
  chapters: Record<'import' | 'read' | 'notes' | 'links' | 'demo' | 'ask' | 'start', string>;
  cards: Record<'drop' | 'views' | 'amount' | 'marks' | 'note' | 'line' | 'ai' | 'slider' | 'question' | 'account' | 'more' | 'first', GuideCard>;
  note: string;
  demo: { title: string; prompt: string; amplitude: string; frequency: string };
  qa: { question: string; answer: string };
}

const zh: GuideWords = {
  title: '认识 MAXLecture',
  chapters: { import: '导入课件', read: '读卡片', notes: '留下笔记', links: '连起来', demo: '动手看懂', ask: '问 AI', start: '开始' },
  cards: {
    drop: {
      title: '把课件拖进来',
      takeaway: '把课件拖进窗口，AI 会整理出章节和卡片。',
      key: ['支持 PDF、Word、PowerPoint 和 Markdown', '点上方「导入」，也能粘贴网页或视频链接', '拖进一个文件夹，每个文件变成一讲，合成一门课程'],
    },
    views: {
      title: '同一份内容，三种看法',
      takeaway: '点下方的图标，或按 1、2、3 切换。',
      key: ['树状图：看整体结构', '嵌套框：看章节和卡片，现在就是', '通读：左边原文，右边卡片（导入课件后才有原文）'],
    },
    amount: {
      title: '想看多少，就看多少',
      takeaway: '按 [ 少看一些，按 ] 多看一些。',
      key: ['Topic 只留标题', 'Takeaway 加上一句话', 'Full 显示全部'],
    },
    marks: {
      title: '在字上做记号',
      takeaway: '先点一下卡片，再选中里面的字，就会出现工具条。',
      key: ['这一句已经高亮了', '这一句画了下划线', '选中这一句，自己试试'],
    },
    note: { title: '写下自己的理解', takeaway: '点一下卡片，按 N 写一条笔记。', key: ['笔记跟着卡片走，下面就有一条'] },
    line: {
      title: '把两张卡片连起来',
      takeaway: '按 L，先点一张卡片，再点另一张。',
      key: ['这张卡片已经连着「也可以让 AI 找联系」', '点一下线，可以改成推导、对比、举例等'],
    },
    ai: {
      title: '也可以让 AI 找联系',
      takeaway: '点上方的连线图标，再点「让 AI 找联系」。',
      key: ['在课程里，AI 还能找出后面的讲用到了前面哪一讲'],
    },
    slider: {
      title: '拖一拖，看它怎么变',
      takeaway: '点开下面的图解，拖动滑块。',
      key: ['$y = A\\sin(2\\pi f x)$', '$A$ 越大，波越高；$f$ 越大，波越密', '点一下你的卡片，再点「互动图解」，AI 就会做一个'],
    },
    question: {
      title: '哪里不懂，就问哪里',
      takeaway: '点一下卡片，再点「追问」；或者在右边「问 AI」里问。',
      key: ['「问 AI」的回答会标出课件的页码', '还可以让它直接改画布', '下面是一段示范'],
    },
    account: {
      title: '先连上 AI',
      takeaway: '点左下角的齿轮，看「账号」里有没有「已登录」。',
      key: ['用你电脑上已登录的 Claude Code 或 Codex', '都没有的话，可以填 API Key（备用），费用由服务商另外收', '读卡片、写笔记、做记号和自己连线，不需要 AI'],
    },
    first: { title: '导入你的第一份课件', takeaway: '现在就把课件拖进来，它会成为一份新文档。', key: ['这份介绍可以随便改，不要了就删掉'] },
    more: {
      title: '以后会用到',
      takeaway: '按 ⌘K，搜索这份文档里的所有卡片。',
      key: ['点上方的导出图标，存成离线网页或 PDF', '删掉的文档在回收站里留 30 天', '每天自动备份一次，在「设置」里可以恢复'],
    },
  },
  note: '这就是一条笔记。双击它，换成你自己的话。',
  demo: { title: '正弦波：振幅和频率', prompt: '拖动滑块，看振幅和频率怎样改变正弦波', amplitude: '振幅 A', frequency: '频率 f' },
  qa: { question: '频率变大，波会变高吗？', answer: '不会。频率 $f$ 只改变波的疏密，波有多高由振幅 $A$ 决定。' },
};

const en: GuideWords = {
  title: 'Meet MAXLecture',
  chapters: { import: 'Import a lecture', read: 'Read the cards', notes: 'Leave notes', links: 'Link cards', demo: 'Try it by hand', ask: 'Ask AI', start: 'Start' },
  cards: {
    drop: {
      title: 'Drop a lecture in',
      takeaway: 'Drag a file onto the window. AI sorts it into chapters and cards.',
      key: ['PDF, Word, PowerPoint and Markdown', 'Click Import at the top to paste a web page or video link', 'Drop a folder: each file becomes a lecture, together they make a course'],
    },
    views: {
      title: 'One lecture, three views',
      takeaway: 'Click the icons at the bottom, or press 1, 2, 3.',
      key: ['Tree: the whole structure', 'Boxes: chapters and cards, as you see now', 'Read: original on the left, cards on the right (once you import a file)'],
    },
    amount: {
      title: 'As much text as you want',
      takeaway: 'Press [ for less, ] for more.',
      key: ['Topic keeps the titles', 'Takeaway adds one sentence', 'Full shows everything'],
    },
    marks: {
      title: 'Mark the words',
      takeaway: 'Click a card, then select words in it. A toolbar appears.',
      key: ['This line is highlighted', 'This line is underlined', 'Select this line and try it'],
    },
    note: { title: 'Write what you think', takeaway: 'Click a card, then press N to write a note.', key: ['A note stays with its card. There is one below'] },
    line: {
      title: 'Link two cards',
      takeaway: 'Press L, click one card, then another.',
      key: ['This card is already linked to “Or let AI find links”', 'Click a link to change it to Derives, Contrast, Example and more'],
    },
    ai: {
      title: 'Or let AI find links',
      takeaway: 'Click the link icon at the top, then “Let AI find links”.',
      key: ['In a course, AI can also find which earlier lecture a later one builds on'],
    },
    slider: {
      title: 'Drag it and watch',
      takeaway: 'Open the demo below and move the sliders.',
      key: ['$y = A\\sin(2\\pi f x)$', 'A larger $A$ makes the wave taller; a larger $f$ packs it tighter', 'Click a card of yours, then Demo, and AI makes one'],
    },
    question: {
      title: 'Ask right where you are stuck',
      takeaway: 'Click a card, then Ask. Or use Ask AI on the right.',
      key: ['Answers in Ask AI show the pages they come from', 'It can also edit the canvas for you', 'There is an example below'],
    },
    account: {
      title: 'Connect AI first',
      takeaway: 'Click the gear at the bottom left and look for “Signed in” under Accounts.',
      key: ['It uses Claude Code or Codex, signed in on your computer', 'Have neither? Add an API key (backup). The provider bills you for it', 'Reading, notes, marks and your own links need no AI'],
    },
    first: { title: 'Import your first lecture', takeaway: 'Drop a file in now. It gets a new document of its own.', key: ['Change this guide as you like, or delete it when you are done'] },
    more: {
      title: 'Good to know',
      takeaway: 'Press ⌘K to search every card in this document.',
      key: ['The export icon at the top saves an offline web page or a PDF', 'Deleted documents stay in the trash for 30 days', 'MAXLecture backs up once a day. Restore from Settings'],
    },
  },
  note: 'This is a note. Double-click it and use your own words.',
  demo: { title: 'Sine wave with sliders', prompt: 'Move the sliders to see how amplitude and frequency change a sine wave', amplitude: 'Amplitude A', frequency: 'Frequency f' },
  qa: { question: 'Does a higher frequency make the wave taller?', answer: 'No. Frequency $f$ only changes how tightly the wave is packed. Its height is set by the amplitude $A$.' },
};

export const GUIDE_WORDS: Readonly<Record<Language, GuideWords>> = { zh, en };
