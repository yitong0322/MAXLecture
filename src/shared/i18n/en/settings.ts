// English (see ./index.ts). The settings dialog (⌘,): the language, the models, the accounts.
export const SETTINGS: Record<string, string> = {
  '语言': 'Language',
  '重新检测': 'Check again',
  '正在检测…': 'Checking…',
  '读取模型状态失败：{message}': 'Could not read the model status: {message}',

  // the models
  '导入整理': 'Importing',
  '生成知识树、写每张卡片': 'Builds the outline and writes each card',
  '追问与图解': 'Questions & demos',
  '回答追问、做互动图解、找卡片之间的联系': 'Answers questions, makes interactive demos, finds links between cards',
  '{name}用的模型': 'Model for {name}',
  '没有可用的模型': 'No models available',
  '（未找到）': ' (not found)',
  '（未登录）': ' (not signed in)',
  '（没有 API Key）': ' (no API key)',
  '现在用不了，先用 {now}。': 'Not usable now; using {now} instead.',
  '正在试用…': 'Trying it…',
  '可以用': 'Works',
  '用不了：{why}': 'Does not work: {why}',
  '没保存上，再选一次试试。': 'Not saved. Choose it again.',
  '用量到上限了，过一会儿再试，或换一个型号。': 'The usage limit is reached. Try again later, or choose another model.',
  '这个账号用不了这个型号，换一个试试。': 'This account cannot use this model. Try another one.',
  '登录过期了，重新登录后再试。': 'The sign-in has expired. Sign in again, then retry.',
  '连不上，检查网络或服务是否在运行。': 'Cannot connect. Check the network, or whether the service is running.',
  '试用失败了，原因见鼠标停留提示。': 'The test failed; hover for the reason.',

  // the accounts
  '账号': 'Accounts',
  '已安装': 'Installed',
  '未找到': 'Not found',
  '装好并登录后，点右上角重新检测': 'Install it and sign in, then press Check again at the top right',
  '未登录': 'Not signed in',
  '已登录': 'Signed in',
  '打开「终端」，输入 {command}，按提示登录，再点右上角重新检测。': 'Open Terminal, type {command} and follow the steps to sign in, then press Check again at the top right.',
  '安装方法': 'How to install',
  'MAXLecture 的 AI 用的是这台电脑上你自己登录的 Claude Code、Codex 或 Antigravity。装好其中一个并登录，再点右上角重新检测。也可以在下面填自己的 API Key。':
    'MAXLecture gets its AI from Claude Code, Codex or Antigravity on this computer, signed in with your own account. Install one of them and sign in, then press Check again at the top right. You can also add your own API key below.',
  '这台电脑上没有能用的 Claude Code、Codex 或 Antigravity。现在用 {name} 的 API Key，费用由服务商另外收。':
    'Claude Code, Codex and Antigravity cannot be used on this computer now. Using your {name} API key, which the provider bills you for.',

  // the API keys
  'API Key（备用）': 'API key (backup)',
  '上面几个都用不了时，自动改用这里的 API Key。费用由服务商另外收，密钥只存在这台电脑上。':
    'Used automatically when none of the apps above can be. The provider bills you for it. The key stays on this computer.',
  '粘贴 API Key': 'Paste API key',
  '已保存 {saved}': 'Saved {saved}',
  '移除': 'Remove',
  '已保存，密钥只存在本机。': 'Saved. The key stays on this computer.',
  '已移除。': 'Removed.',
  'API Key 不对或已失效，重新填一次。': 'The API key is wrong or no longer works. Enter it again.',
};
