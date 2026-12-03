import React from "react"
import ReactDOM from "react-dom/client"
import { HashRouter } from "react-router-dom"
import AppToaster from "./components/AppToaster"
import App from "./App"
import { LanguageProvider } from "./i18n/LanguageContext"
import "./index.css"

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LanguageProvider>
      <HashRouter>
        <App />
        <AppToaster />
      </HashRouter>
    </LanguageProvider>
  </React.StrictMode>,
)
