// English (see ./index.ts). The desktop app: menus, dialogs and the page shown while it starts (desktop/).
// Menus in Title Case, as in every Mac app; "|menu" where the web app has the same Chinese in sentence case.
export const DESKTOP: Record<string, string> = {
  // the app menu
  '关于 {name}': 'About {name}',
  '设置…': 'Settings…',
  '服务': 'Services',
  '隐藏 {name}': 'Hide {name}',
  '隐藏其他': 'Hide Others',
  '全部显示|menu': 'Show All',
  '退出 {name}': 'Quit {name}',
  // File, Edit
  '文件': 'File',
  '关闭窗口': 'Close Window',
  '撤销': 'Undo',
  '重做': 'Redo',
  '剪切': 'Cut',
  '拷贝': 'Copy',
  '粘贴': 'Paste',
  '粘贴并匹配样式': 'Paste and Match Style',
  '全选': 'Select All',
  // View
  '显示': 'View',
  '回到 MAXLecture': 'Back to MAXLecture',
  '重新载入': 'Reload',
  '实际大小': 'Actual Size',
  '放大|menu': 'Zoom In',
  '缩小|menu': 'Zoom Out',
  '进入全屏幕': 'Enter Full Screen',
  '开发者工具': 'Developer Tools',
  // Window, Help
  '窗口': 'Window',
  '最小化': 'Minimize',
  '缩放': 'Zoom',
  '前置全部窗口': 'Bring All to Front',
  '帮助': 'Help',
  '打开数据文件夹': 'Open Data Folder',
  '打开日志文件夹': 'Open Logs Folder',
  // the context menu of a page
  '在浏览器中打开链接': 'Open Link in Browser',
  '拷贝链接': 'Copy Link',

  // starting, and when something stops
  'MAXLecture 正在启动…': 'MAXLecture is starting…',
  'MAXLecture 无法启动': 'MAXLecture cannot start',
  '{message}\n\n日志：{logDir}': '{message}\n\nLogs: {logDir}',
  '本机服务在 {n} 秒内没有启动': 'The local service did not start within {n} seconds',
  '本机服务没有启动（退出码 {code}）': 'The local service did not start (exit code {code})',
  'MAXLecture 的本机服务意外停止': 'The local service of MAXLecture stopped unexpectedly',
  '画布暂时无法保存，也无法调用模型。重新启动后，已保存的内容都还在。\n\n日志：{serverLog}':
    'For now the canvas cannot be saved and no model can be used. Everything saved is still there after a restart.\n\nLog: {serverLog}',
  '重新启动 MAXLecture': 'Restart MAXLecture',
  '退出': 'Quit',
  '页面意外停止了': 'The page stopped unexpectedly',
  '已保存的内容都还在。': 'Everything saved is still there.',
};
