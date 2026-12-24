// English (see ./index.ts). What the local server says that the interface shows, and the labels of exported files
// (src/server).
export const SERVER: Record<string, string> = {
  // models
  'Gemini（Antigravity）': 'Gemini (Antigravity)',

  // reading a file or a web page
  '不支持的文件格式（{format}），请上传 PDF、Word（.docx）、PowerPoint（.pptx）、Markdown 或网页文件。':
    'Unsupported file format ({format}). Upload a PDF, Word (.docx), PowerPoint (.pptx), Markdown or web page file.',
  '不支持的文件格式：{fileName}。请上传 PDF、Word（.docx）、PowerPoint（.pptx）、Markdown 或网页文件。':
    'Unsupported file format: {fileName}. Upload a PDF, Word (.docx), PowerPoint (.pptx), Markdown or web page file.',
  '未知': 'unknown',
  '文件太大，超过上传上限。': 'The file is larger than the upload limit.',
  '「{path}」太大，超过上传上限。': '“{path}” is larger than the upload limit.',
  '这里没有可以导入的文件（PDF、Word、PowerPoint、Markdown）。': 'There is nothing here to import (PDF, Word, PowerPoint, Markdown).',
  '无法读取这份 PowerPoint 文件（仅支持 .pptx），文件可能已损坏。': 'Cannot read this PowerPoint file (only .pptx is supported); it may be damaged.',
  '这份 PDF 没有可提取的文字层（可能是空白页、扫描件或图片 PDF），暂时无法自动拆解。请换一份带文字的 PDF，或先用 OCR 工具识别后再上传。':
    'This PDF has no text layer to read (it may be blank, a scan or an image PDF), so it cannot be taken apart for now. Use a PDF with text, or run an OCR tool on it before uploading.',
  '这份 PPT 里没有可提取的文字（幻灯片可能全是图片），暂时无法自动拆解。': 'This deck has no text to read (the slides may be all pictures), so it cannot be taken apart for now.',
  '文档里没有可提取的文字内容。': 'The document has no text to read.',
  '这份 PDF 已加密，无法读取文字层。请先移除密码保护再上传。': 'This PDF is encrypted, so its text cannot be read. Remove the password before uploading.',
  '无法读取这份 PDF，文件可能已损坏。': 'Cannot read this PDF; it may be damaged.',
  '无法读取这份 Word 文档（仅支持 .docx）。': 'Cannot read this Word document (only .docx is supported).',
  '这份文件里没有找到题目。它要是课件，在侧栏里把它改成课件。': 'No questions were found in this file. If it is a lecture, change it to one in the sidebar.',
  // what past papers are called
  '期末': 'Final',
  '期中': 'Midterm',
  '补考': 'Resit',
  '测验 2': 'Quiz 2',
  '作业 3': 'Homework 3',
  '往年考题': 'Past papers',
  '网址无效：{url}': 'Invalid address: {url}',
  '只支持 http 和 https 网址。': 'Only http and https addresses are supported.',
  '无法打开这个网址：{why}': 'Cannot open this address: {why}',
  '网页返回 {status}，无法抓取正文。': 'The page answered {status}; its text cannot be fetched.',
  '这个网址不是网页（{type}）。如果是 PDF，请下载后上传。': 'This address is not a web page ({type}). If it is a PDF, download it and upload the file.',
  '网页太大，无法抓取。': 'The page is too large to fetch.',
  // the notes of a slide, before them in the text read from a deck
  '备注：{notes}': 'Notes: {notes}',

  // exported files
  '[本机路径已移除]': '[local path removed]',
  '原文截图': 'Source clip',
  '没有内容。': 'Nothing here yet.',
  '文字': 'Text',
  '这份文件还在导入，导完再改。': 'This file is still being imported. Change it when that is over.',
  '这份文档里没有可以重新拆的文件。': 'This document has no file to take apart again.',
  'AI 这次没有给出能执行的改动，可以重试。': 'The AI did not give changes that can be made this time. Try again.',
};
