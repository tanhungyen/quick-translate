import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { isQuickWindow } from './infrastructure/desktop'
import { QuickView } from './QuickView'
import App from './App'
import './styles.css'
import { isScreenPopup } from './infrastructure/screen'
import { ScreenPopup } from './ScreenView'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isScreenPopup() ? <ScreenPopup /> : isQuickWindow() ? <QuickView /> : <App />}
  </StrictMode>,
)
