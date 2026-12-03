import { useEffect, useState } from "react"
import { Toaster } from "sonner"

const isDarkTheme = () => document.documentElement.classList.contains("dark")

/** 让 Sonner 跟随应用的主题类（手动 light/dark/system），并避开移动端顶部吸顶栏。 */
export default function AppToaster() {
  const [dark, setDark] = useState(isDarkTheme)

  useEffect(() => {
    const observer = new MutationObserver(() => setDark(isDarkTheme()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [])

  return (
    <Toaster
      theme={dark ? "dark" : "light"}
      position="bottom-right"
      offset={16}
      mobileOffset={16}
      richColors
    />
  )
}
