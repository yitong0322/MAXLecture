// How the exported lecture looks. One tree of sections and cards is drawn as any of the three views, by what <body>
// says: data-view (read, nested, tree) and data-level (full, takeaway, topic). Colours and sizes are the app's tokens.
import { COLOR_FAMILIES, type LectureView, type RelationType } from '../../shared/types';
import { LINK_STYLES } from '../../web/views/links';

const families = COLOR_FAMILIES.map((f) => `.mx-c-${f}{--c:var(--sk-${f}-solid);--c-mid:var(--sk-${f}-mid);--c-on:var(--sk-${f}-on);--c-text:var(--sk-${f}-text);--c-surface:var(--sk-${f}-surface)}`).join('');
const links = (Object.keys(LINK_STYLES) as RelationType[]).map((k) => `.mx-l-${k}{--l:${LINK_STYLES[k].color}}`).join('');

const PIECES = `
*{box-sizing:border-box}
html{scroll-padding-top:84px;scroll-behavior:smooth}
body{margin:0;background:var(--sk-page);color:var(--sk-ink);font-family:var(--sk-font-family);font-size:var(--sk-font-caption);line-height:var(--sk-line-body);-webkit-font-smoothing:antialiased}
p,ul,blockquote,h1,h2,h3,h4{margin:0;padding:0}
a{color:var(--sk-primary)}
${families}${links}
.mx-lecture{padding:28px 32px 96px}
.mx-empty,.mx-url,.mx-tag,.mx-pages,.mx-page{color:var(--sk-ink2)}
.mx-name,.mx-root,.mx-title{font-weight:var(--sk-weight-tag);font-size:var(--sk-font-body)}
.mx-name{color:var(--c-text)}
.mx-pages{margin-left:8px;font-weight:var(--sk-weight-body);font-size:var(--sk-font-mini);white-space:nowrap}
.mx-card{display:grid;gap:8px;background:var(--sk-card);border:1px solid var(--sk-border);border-radius:var(--sk-radius-input);padding:12px 14px;box-shadow:var(--sk-shadow-card)}
.mx-key,.mx-marks{display:grid;gap:4px;padding-left:16px}
.mx-marks{border-top:1px solid var(--sk-border);padding:8px 0 0;list-style:none}
.mx-page{font-size:var(--sk-font-mini);margin-right:6px}
.mx-kind .mx-page{margin:0 0 0 8px;font-weight:var(--sk-weight-body)}
.mx-hl{background:var(--c-mid);color:var(--c-on);border-radius:4px;padding:0 1px}
.mx-ul{background:none;color:inherit;text-decoration:underline solid 2px var(--c-text);text-underline-offset:3px}
.mx-asked{background:none;color:inherit;text-decoration:underline dotted 2px var(--sk-pink-solid);text-underline-offset:3px}
.mx-links{display:flex;flex-wrap:wrap;gap:6px}
.mx-link{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 9px;border:1px solid color-mix(in srgb,var(--l) 40%,transparent);border-radius:var(--sk-radius-pill);color:var(--l);font-size:var(--sk-font-mini);text-decoration:none}
.mx-extra{display:grid;gap:6px;margin:10px 0 0 20px;background:var(--sk-card);border:1px solid var(--sk-border);border-radius:var(--sk-radius-input);padding:10px 14px}
.mx-tint{background:var(--c-surface)}
.mx-kind{font-size:var(--sk-font-tag);font-weight:var(--sk-weight-tag);color:var(--c-text,var(--sk-ink2))}
.mx-ask{font-weight:var(--sk-weight-tag)}
.mx-extra blockquote{border-left:2px solid var(--c,var(--sk-border));padding-left:10px;color:var(--sk-ink2)}
.mx-extra img,.mx-md img{display:block;max-width:100%;border-radius:var(--sk-radius-list-icon)}
.mx-md>*+*{margin-top:6px}
.mx-md ul,.mx-md ol,.mx-times{padding-left:18px}
.mx-md pre{overflow:auto;background:var(--sk-fill);border-radius:var(--sk-radius-list-icon);padding:8px 10px}
.mx-md code{font-family:var(--sk-font-mono)}
.mx-tag{margin-right:8px;font-size:var(--sk-font-mini)}
.mx-url{overflow-wrap:anywhere;font-size:var(--sk-font-mini)}
.mx-pic{position:relative;overflow:hidden;width:calc(var(--w)*1px);height:calc(var(--w)*var(--r)*1px);background:#fff;border-radius:var(--sk-radius-list-icon);box-shadow:var(--sk-shadow-list);break-inside:avoid}
.mx-paper,.mx-over{position:absolute;inset:0;width:100%;height:100%;background-repeat:no-repeat}
.mx-slide{position:absolute;left:0;top:0;transform-origin:0 0}
.mx-multiply{mix-blend-mode:multiply}
.mx-screen{mix-blend-mode:screen}
.mx-ul-line{fill:none;stroke-width:2;stroke-linecap:round}
.mx-under{fill:none;stroke:var(--sk-pink-solid);stroke-width:2;stroke-linecap:round;stroke-dasharray:0 4}
.mx-lecture{--page:544;--cut:290}
.mx-original{--w:var(--page)}
.mx-extra{--w:var(--cut)}
.mx-figs{display:flex;gap:8px}
.mx-original>div>.mx-page{display:block;margin:0 0 4px}
.mx-original>a.mx-page{justify-self:start}
.mx-original summary{width:max-content;color:var(--sk-ink2);font-size:var(--sk-font-mini);cursor:pointer}
.mx-original details>p{margin-top:8px}
iframe{display:block;width:100%;height:360px;border:0;border-radius:var(--sk-radius-list-icon);background:var(--sk-card)}
.mx-part:target .mx-card,.mx-sec:target>.mx-name{outline:2px solid var(--sk-primary-solid);outline-offset:3px}
.mx-miss{opacity:.25}
`;

const LEVELS = `
body:not([data-level="full"]) :is(.mx-original,.mx-key),
body[data-level="topic"] :is(.mx-take,.mx-says,.mx-figs,.mx-marks,.mx-links,.mx-extra){display:none}
`;

const READ = `
[data-view="read"] .mx-root{display:none}
[data-view="read"] .mx-lecture{max-width:720px;margin:0 auto}
[data-view="read"] .mx-name{color:var(--sk-ink);margin:12px 0}
[data-view="read"] [data-depth="0"]>.mx-name{font-size:18px;margin:32px 0 12px}
[data-view="read"] [data-depth="0"]>.mx-name::before{content:"";display:inline-block;width:10px;height:10px;margin-right:10px;border-radius:50%;background:var(--c)}
[data-view="read"] .mx-says{margin-bottom:12px}
[data-view="read"] .mx-part{margin-bottom:16px}
[data-view="read"][data-level="full"] .mx-lecture{max-width:1000px}
[data-view="read"][data-level="full"] .mx-part{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:32px;align-items:start}
[data-view="read"][data-level="full"] .mx-original{display:grid;gap:8px;font-size:var(--sk-font-body);border-left:4px solid var(--sk-teal-mid);padding-left:16px}
[data-view="read"][data-level="full"] :is(.mx-sec:not([data-depth="0"])>.mx-name,.mx-marks>.mx-in-text,.mx-marks:not(:has(>li:not(.mx-in-text)))){display:none}
[data-view="read"][data-level="full"] .mx-paged .mx-figs{display:none}
[data-view="read"][data-level="topic"] .mx-part{margin:0}
[data-view="read"][data-level="topic"] .mx-card{padding:6px 0;background:none;border:0;box-shadow:none}
[data-view="read"][data-level="topic"] .mx-sec:not([data-depth="0"])>.mx-parts{padding-left:24px}
[data-view="read"][data-level="topic"] :is(.mx-own,.mx-single>.mx-parts){display:none}
[data-view="read"][data-level="topic"] .mx-title{font-weight:var(--sk-weight-body)}
`;

const NESTED = `
[data-view="nested"] .mx-root,[data-view="nested"] .mx-original{display:none}
[data-view="nested"] .mx-parts{display:flex;flex-wrap:wrap;align-items:flex-start;gap:16px}
[data-view="nested"] .mx-sec{border:1.5px dashed color-mix(in srgb,var(--c) 75%,transparent);background:color-mix(in srgb,var(--c) 7%,transparent);border-radius:var(--sk-radius-info);padding:12px 16px 16px}
[data-view="nested"] .mx-name{margin-bottom:10px}
[data-view="nested"] .mx-says{max-width:640px;margin-bottom:12px}
[data-view="nested"] .mx-sec{flex:1 1 auto}
[data-view="nested"] .mx-single{flex:none;border:0;background:none;padding:0}
[data-view="nested"] .mx-single>.mx-name{display:none}
[data-view="nested"] .mx-part{width:256px}
[data-view="nested"] .mx-lecture{--cut:206}
`;

const TREE = `
[data-view="tree"] .mx-lecture{display:flex;align-items:center;width:max-content}
[data-view="tree"] .mx-root{max-width:260px;background:var(--sk-ink);color:var(--sk-page)}
[data-view="tree"] :is(.mx-root,.mx-sec>.mx-name,.mx-card){flex:none;padding:5px 12px;border-radius:9px;font-size:var(--sk-font-caption)}
[data-view="tree"] .mx-sec{display:flex;align-items:center}
[data-view="tree"] .mx-name{max-width:280px;background:var(--sk-card);color:var(--sk-ink);box-shadow:var(--sk-shadow-list)}
[data-view="tree"] [data-depth="0"]>.mx-name{background:var(--c-surface);color:var(--c-text);box-shadow:none}
[data-view="tree"] .mx-card{max-width:280px;gap:4px;border:0;box-shadow:var(--sk-shadow-list)}
[data-view="tree"] .mx-title{font-size:inherit;font-weight:var(--sk-weight-body)}
[data-view="tree"] :is(.mx-original,.mx-says,.mx-figs,.mx-marks,.mx-links,.mx-extra,.mx-own,.mx-single>.mx-parts){display:none}
[data-view="tree"] .mx-parts{display:flex;flex-direction:column;padding-left:36px;position:relative}
[data-view="tree"] .mx-parts::before{content:"";position:absolute;left:0;top:50%;width:18px;border-top:1.5px solid var(--sk-border)}
[data-view="tree"] .mx-parts>*{position:relative;padding:3px 0}
[data-view="tree"] .mx-parts>*::before{content:"";position:absolute;left:-18px;top:50%;width:18px;border-top:1.5px solid var(--sk-border)}
[data-view="tree"] .mx-parts>*::after{content:"";position:absolute;left:-18px;top:0;bottom:0;border-left:1.5px solid var(--sk-border)}
[data-view="tree"] .mx-parts>:first-child::after{top:50%}
[data-view="tree"] .mx-parts>:last-child::after{bottom:50%}
[data-view="tree"] .mx-parts>:only-child::after{display:none}
`;

export const lectureCss = PIECES + LEVELS + READ + NESTED + TREE;

export const pageCss = `
.mx-top{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:12px;padding:12px 24px;background:var(--sk-page);border-bottom:1px solid var(--sk-border)}
.mx-top h1{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--sk-font-body);font-weight:var(--sk-weight-tag)}
.mx-top input{width:220px;height:36px;padding:0 12px;border:1px solid var(--sk-border);border-radius:var(--sk-radius-input);background:var(--sk-card);color:var(--sk-ink);font:inherit}
.mx-page-area{display:flex;align-items:flex-start}
.mx-scroll{flex:1;min-width:0;overflow-x:auto}
.mx-tree{position:sticky;top:61px;flex:none;width:260px;max-height:calc(100vh - 61px);overflow-y:auto;padding:16px 12px 96px;border-left:1px solid var(--sk-border)}
.mx-tree ul{list-style:none}
.mx-tree ul ul{padding-left:14px}
.mx-tree a{display:block;overflow:hidden;padding:5px 8px;border-radius:var(--sk-radius-list-icon);color:var(--sk-ink);text-overflow:ellipsis;text-decoration:none;white-space:nowrap}
.mx-tree>ul>li>a{font-weight:var(--sk-weight-tag)}
.mx-tree a:hover{background:var(--sk-fill)}
.mx-bar{position:fixed;left:calc(50% - 130px);bottom:16px;z-index:2;display:flex;align-items:center;gap:2px;padding:4px;transform:translateX(-50%);border:1px solid var(--sk-border);border-radius:var(--sk-radius-pill);background:var(--sk-card);box-shadow:var(--sk-shadow-pill)}
.mx-bar button{height:40px;padding:0 16px;border:0;border-radius:var(--sk-radius-pill);background:none;color:var(--sk-ink2);font:inherit;cursor:pointer}
.mx-bar button[aria-pressed="true"]{background:var(--sk-blue-surface);color:var(--sk-blue-text);font-weight:var(--sk-weight-tag)}
.mx-bar i{width:1px;height:20px;margin:0 6px;background:var(--sk-border)}
@media (max-width:760px){.mx-tree{display:none}.mx-bar{left:50%}}
`;

const PAPER: Record<LectureView, string> = { read: 'A4', nested: 'A3 landscape', tree: 'A3 landscape' };

/** `zoom`: how far a tree must shrink to be no wider than the paper. */
export const printCss = (view: LectureView, zoom: number) => `
@page { size: ${PAPER[view]}; margin: 12mm; }
html,body{background:var(--sk-card);-webkit-print-color-adjust:exact;print-color-adjust:exact}
body[data-view] .mx-lecture{max-width:none;padding:0;zoom:${zoom}}
.mx-card,.mx-extra,.mx-extra img,.mx-pic{box-shadow:none;break-inside: avoid}
.mx-pic{outline:1px solid var(--sk-border)}
.mx-name{break-after:avoid}
[data-view="read"][data-level="full"] .mx-part{grid-template-columns:minmax(0,1fr) 270px;gap:20px}
[data-view="read"][data-level="full"] .mx-lecture{--page:393;--cut:220}
`;
