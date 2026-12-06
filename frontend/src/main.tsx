import React from "react"
import ReactDOM from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import AppToaster from "./components/AppToaster"
import App from "./App"
import { LanguageProvider } from "./i18n/LanguageContext"
import { redirectLegacyHashRoute } from "./lib/legacyHashRoute"
import "./index.css"

// 兼容 HashRouter 时代收藏/分享出去的 `/#/overview` 等旧链接。
redirectLegacyHashRoute()

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LanguageProvider>
      <BrowserRouter>
        <App />
        <AppToaster />
      </BrowserRouter>
    </LanguageProvider>
  </React.StrictMode>,
)
