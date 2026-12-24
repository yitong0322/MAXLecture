import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { languageFirst } from './store/language';
import './styles/global.css';
import { App } from './App';
import { installDesktopBridge } from './desktopBridge';

installDesktopBridge();
// drawn once the server has said which language it keeps (or the language of last time, if it is slow to say)
void languageFirst().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
