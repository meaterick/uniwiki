import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
// 한글 글꼴은 굵기마다 수백 KB의 @font-face가 붙으므로 실제로 쓰는 굵기만 불러온다.
import '@fontsource/ibm-plex-sans-kr/400.css';
import '@fontsource/ibm-plex-sans-kr/600.css';
import '@fontsource/hahmlet/700.css';
import '@fontsource/graduate/400.css';
import './styles/app.css';
import { AppStateProvider } from './app-state.jsx';
import { App } from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AppStateProvider>
        <App />
      </AppStateProvider>
    </BrowserRouter>
  </StrictMode>,
);
