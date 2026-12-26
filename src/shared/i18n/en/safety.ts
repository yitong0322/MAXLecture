// English (see ./index.ts). Data safety: the trash at the foot of the sidebar, deleting into it, and the backups in the
// settings. "Trash" is a name, as on the Mac.
export const SAFETY: Record<string, string> = {
  // deleting goes to the trash
  '里面的 {n} 份文档会一起放进回收站，{days} 天内可以在侧栏下方的回收站里恢复。':
    'The {n} {n|document|documents} in it will go to the Trash at the bottom of the sidebar, where you can put them back for {days} days.',
  '文档会放进回收站，{days} 天内可以在侧栏下方的回收站里恢复。':
    'It will go to the Trash at the bottom of the sidebar, where you can put it back for {days} days.',

  // the trash
  '回收站': 'Trash',
  '回收站（删掉的文档在这里放 {n} 天）': 'Trash (deleted documents stay here for {n} days)',
  '清空回收站': 'Empty Trash',
  '清空回收站：里面的一切永久删除': 'Empty Trash: everything in it is deleted for good',
  '清空': 'Empty',
  '读不到回收站（{why}）': 'Cannot read the Trash ({why})',
  '回收站是空的': 'The Trash is empty',
  '删掉的文档和文件夹会在这里放 {n} 天': 'Deleted documents and folders stay here for {n} days',
  '{n} 份文档': '{n} {n|document|documents}',
  '还剩 {n} 天': '{n} {n|day|days} left',
  '恢复「{name}」': 'Put back “{name}”',
  '恢复到原来的位置': 'Put back where it was',
  '清空回收站？': 'Empty the Trash?',
  '里面的 {n} 份文档会永久删除，连同它们的卡片、笔记和导入的原文件，无法恢复。':
    'The {n} {n|document|documents} in it will be deleted for good, with their cards, notes and imported files. This cannot be undone.',
  '里面的文件夹会永久删除，无法恢复。': 'The folders in it will be deleted for good. This cannot be undone.',
  '恢复没有成功': 'Could not put it back',
  '清空回收站没有成功': 'Could not empty the Trash',

  // the backups
  '备份': 'Backups',
  '立即备份': 'Back up now',
  '现在就备份一次（每天会自动备份一次）': 'Make a backup now (one is also made every day)',
  '今天 {time}': 'Today {time}',
  '昨天 {time}': 'Yesterday {time}',
  '备份在 iCloud 云盘的「{folder}」文件夹里': 'Backups are in the “{folder}” folder in iCloud Drive',
  'iCloud 云盘没有打开，备份存在这台 Mac 上': 'iCloud Drive is off, so backups are kept on this Mac',
  '存不进 iCloud 云盘，备份存在这台 Mac 上': 'iCloud Drive cannot be written to, so backups are kept on this Mac',
  '备份存在这台 Mac 上': 'Backups are kept on this Mac',
  '备份存在这台电脑上': 'Backups are kept on this computer',
  '{where} · 共 {size}': '{where} · {size} in all',
  '正在备份…': 'Backing up…',
  '正在恢复…': 'Restoring…',
  '读不到备份': 'Cannot read the backups',
  '出了问题': 'Something went wrong',
  '没有备份：{why}': 'Not backed up: {why}',
  '没有恢复：{why}': 'Not restored: {why}',
  '磁盘空间不够': 'the disk is full',
  'iCloud 或磁盘空间不够': 'iCloud or the disk is full',
  '没有权限写进备份文件夹': 'no permission to write to the backup folder',
  '备份文件夹不能写入': 'the backup folder is read-only',
  '找不到备份文件夹或要备份的文件': 'the backup folder, or a file to back up, is missing',
  '今天的备份没有成功（{why}），过一会儿会自动再试。': 'Today’s backup failed ({why}). It will be tried again soon.',
  '上次备份没有成功（{why}）。': 'The last backup failed ({why}).',
  '还没有备份。{app} 每天会自动备份一次。': 'No backups yet. {app} makes one every day.',
  '选一份备份': 'Choose a backup',
  '恢复备份之前自动做的一份': 'Made by itself before a restore',
  '恢复前': 'Before restore',
  '{n} 份文档 · {size}': '{n} {n|document|documents} · {size}',
  '正在导入「{name}」，等导入完成再恢复': '“{name}” is being imported. Restore when it is done.',
  '先选一份备份': 'Choose a backup first',
  '恢复到这一天': 'Restore this backup',
  '恢复到「{when}」的备份？': 'Restore the backup “{when}”?',
  '现在的文档、卡片和笔记会换成那时的样子。恢复前会先把现在的样子再备份一次，恢复错了可以从那份备份回去。':
    'Your documents, cards and notes will be as they were then. What you have now is backed up first, so you can go back to it.',
  '恢复': 'Restore',

  // what the local service says
  '正在备份或恢复，或者有导入、回答还在进行。等它做完再试一次。':
    'A backup, a restore, an import or an answer is under way. Try again when it is done.',
  '这份备份缺了文件或已经损坏，没法恢复。可以换一份备份。': 'This backup is missing files or is damaged, so it cannot be restored. Choose another one.',
  '正在恢复备份，这一步没有保存。恢复完成后窗口会重新打开。': 'A backup is being restored, so this was not saved. The window opens again when it is done.',
};
