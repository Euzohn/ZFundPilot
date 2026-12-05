import { useState } from "react"
import { api } from "@/api/client"
import { setToken } from "@/lib/auth"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Lock, User } from "lucide-react"
import { toast } from "sonner"
import { useLang } from "@/i18n/LanguageContext"
import FieldError from "@/components/FieldError"
import Logo from "@/components/Logo"
import { translateBackendError } from "@/lib/backendLabels"

export default function Login({ onSuccess }: { onSuccess: () => void }) {
  const { t } = useLang()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<{ username?: string; password?: string }>({})

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs: typeof errors = {}
    if (!username) errs.username = t.login.usernameRequired
    if (!password) errs.password = t.login.passwordRequired
    if (Object.keys(errs).length) { setErrors(errs); return }
    setErrors({})
    setLoading(true)
    try {
      const res = await api.login(username, password)
      if (res.token) setToken(res.token)
      toast.success(t.login.loginSuccess)
      onSuccess()
    } catch (e) {
      // F-A 已豁免 /auth/login 的 401 全局刷新，这里能正常展示失败文案
      const msg = translateBackendError(e instanceof Error ? e.message : String(e))
      toast.error(`${t.login.loginFailed}: ${msg}`)
      // 401 = 用户名/密码错误：同步显示在密码字段下，避免 toast 消失后错误被忽略
      if ((e as { status?: number }).status === 401) setErrors({ password: msg })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="safe-page-x safe-top safe-bottom flex min-h-[100dvh] items-center justify-center bg-muted">
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center text-center">
          <Logo className="h-12 w-12" />
          <CardTitle className="text-xl">ZFundPilot</CardTitle>
          <p className="text-sm text-muted-foreground">{t.home.tagline}</p>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="login-username" className="mb-1.5 block">{t.login.usernamePlaceholder}</Label>
              <div className="relative">
                <User className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  id="login-username"
                  type="text"
                  value={username}
                  onChange={(e) => { setUsername(e.target.value); setErrors(prev => ({ ...prev, username: undefined })) }}
                  placeholder={t.login.usernamePlaceholder}
                  className="pl-9"
                  autoComplete="username"
                  autoFocus
                  aria-invalid={!!errors.username}
                  aria-describedby={errors.username ? "login-username-error" : undefined}
                />
              </div>
              <FieldError id="login-username-error" error={errors.username} />
            </div>
            <div>
              <Label htmlFor="login-password" className="mb-1.5 block">{t.login.passwordPlaceholder}</Label>
              <div className="relative">
                <Lock className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  id="login-password"
                  type="password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setErrors(prev => ({ ...prev, password: undefined })) }}
                  placeholder={t.login.passwordPlaceholder}
                  className="pl-9"
                  autoComplete="current-password"
                  aria-invalid={!!errors.password}
                  aria-describedby={errors.password ? "login-password-error" : undefined}
                />
              </div>
              <FieldError id="login-password-error" error={errors.password} />
            </div>
            <Button type="submit" disabled={loading} className="w-full">
              {loading ? t.login.loggingIn : t.login.submit}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
