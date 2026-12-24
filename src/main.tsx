import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import AppRecovery from './components/AppRecovery'
import AppUpdates from './components/AppUpdates'
import EmailPreferences from './components/EmailPreferences'
import './index.css'

const isEmailPreferences = window.location.pathname.replace(/\/$/, '').endsWith('/email-preferences')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppUpdates />
    <AppRecovery>
      {isEmailPreferences ? <EmailPreferences /> : <App />}
    </AppRecovery>
  </React.StrictMode>,
)
