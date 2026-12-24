// The chat (问 AI): which model answers it, files sent with a message, replies made into cards.
export const CHAT: Readonly<Record<string, string>> = {
  '{name} 看不了图片，换一个服务商再发': '{name} cannot see pictures; choose another provider and send again',
  '不能发送这种文件：{name}。可以发图片、PDF、Word、Markdown 或文本文件。': 'Cannot send this kind of file: {name}. You can send pictures, PDF, Word, Markdown or text files.',
  '{name} 超过 10 MB，不能发送。': '{name} is over 10 MB and cannot be sent.',
  // which model answers
  '选的 {chosen} 现在用不了，先用「追问与图解」的 {now}': '{chosen} cannot be used now; using {now} from “Questions & demos” instead',
  '问 AI 用的模型：跟随设置里「追问与图解」的 {now}': 'Model for Ask AI: {now}, following “Questions & demos” in Settings',
  '问 AI 用的模型：{now}': 'Model for Ask AI: {now}',
  '跟随设置（{now}）': 'Follow Settings ({now})',
  '跟随设置': 'Follow Settings',
  '跟随「追问与图解」（{now}）': 'Follow “Questions & demos” ({now})',
  '跟随「追问与图解」': 'Follow “Questions & demos”',
  '右边对话里回答问题、改画布、总结成卡片': 'Answers in the chat on the right, changes the canvas, makes cards of replies',
  '换一个模型': 'Change model',

  // files sent with a message
  '一次最多发 {n} 个文件': 'Up to {n} files per message',
  '要发送的文件': 'Files to send',
  '正在上传': 'Uploading',
  '移除 {name}': 'Remove {name}',
  '添加图片或文件': 'Add pictures or files',
  '添加图片或文件（也可以粘贴、拖进来），最多 {n} 个，每个 10 MB 以内': 'Add pictures or files (or paste or drop them), up to {n}, 10 MB each',
  '添加文件': 'Add files',
  '发送的文件': 'Files sent',

  // replies made into cards
  '正在总结…': 'Summarizing…',
  '到画布上用这段回复做成的卡片': 'Go to the card made from this reply',
  '到卡片': 'Go to card',
  '把这段回复总结成一张卡片，放在画布上现在看的这一节里，可以拖到别处': 'Summarize this reply as one card, in the section you are looking at; drag it anywhere',
  '总结成卡片': 'Make a card',
  '还没有可以总结的回答': 'No replies to make cards of yet',
  '把第 {n} 个回答总结成一张卡片': 'Summarize reply {n} into one card',

  // steps while a message is answered
  '进度': 'Progress',
  '判断要做什么': 'Working out what to do',
  '找相关的页': 'Finding the pages',
  '写回答': 'Writing the answer',
  '想怎么改画布': 'Planning the changes',
  '改画布': 'Changing the canvas',
  '总结回复': 'Summarizing',
  '放到画布上': 'Putting it on the canvas',

  // conversations
  '新对话': 'New chat',
  '对话': 'Chats',
  '对话：{title}': 'Chat: {title}',
  '对话名': 'Chat name',
  '重命名对话': 'Rename Chat',
  '删除对话': 'Delete Chat',
  '删除这个对话？': 'Delete this chat?',
  '它的 {n} 问会一起删除，不能恢复。画布上的卡片不受影响。': 'Its {n} {n|question|questions} will be deleted and cannot be restored. Cards on the canvas stay.',
  '附件：{names}': 'Files: {names}',

  // the composer and the buttons under a reply
  '发送（⏎），换行（⇧⏎）': 'Send (⏎), new line (⇧⏎)',
  '总结这一讲': 'Summarize this lecture',
  '总结这门课': 'Summarize this course',
  '出三道练习题': 'Write three practice questions',
  '把相关的卡片连起来': 'Link related cards',
  '复制': 'Copy',
  '已复制': 'Copied',
  '改了 {n} 处': '{n} {n|change|changes}',
  '正在看有哪些模型…': 'Checking models…',
};
