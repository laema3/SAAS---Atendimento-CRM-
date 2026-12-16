import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { useTheme } from '../context/ThemeContext';
import { applyAppUpdate, useAppUpdateStatus } from '../utils/appUpdate';

interface LoginScreenProps {
  onBackToHome?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onBackToHome }) => {
  const { smartLogin } = useCrm();
  const { resolvedTheme, toggleTheme } = useTheme();
  const appUpdate = useAppUpdateStatus();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [blockedError, setBlockedError] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBlockedError(null);
    setLoginError(null);

    const cleanEmail = email.trim();
    const cleanPassword = password;

    if (!cleanEmail || !cleanPassword) {
      setLoginError('Preencha o e-mail e a senha para entrar.');
      return;
    }

    if (showPassword) {
      setShowPassword(false);
    }

    setSubmitting(true);
    try {
      const res = await smartLogin(cleanEmail, cleanPassword);
      if (!res.ok) {
        if (res.blocked) {
          setBlockedError(
            res.error ||
              'O acesso desta empresa está temporariamente bloqueado. Entre em contato com o suporte.'
          );
        } else {
          setLoginError(
            res.error || 'E-mail ou senha incorretos. Verifique os dados informados.'
          );
        }
      } else {
        try {
          const win = window as Window & {
            PasswordCredential?: new (data: {
              id: string;
              password: string;
              name?: string;
            }) => Credential;
          };
          if (
            typeof win.PasswordCredential === 'function' &&
            navigator.credentials &&
            typeof navigator.credentials.store === 'function'
          ) {
            const cred = new win.PasswordCredential({
              id: cleanEmail,
              password: cleanPassword,
              name: res.companyName ? `${cleanEmail} (${res.companyName})` : cleanEmail,
            });
            await navigator.credentials.store(cred);
          }
        } catch {
          // Ignore if browser or context does not support Credential Management API
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-purple-900/40 via-slate-900 to-slate-950 pointer-events-none" />

      <div className="relative w-full max-w-md bg-white/95 backdrop-blur-md rounded-[20px] shadow-2xl border border-white/20 p-8 space-y-6">
        <div className="flex items-center justify-between gap-2">
          {onBackToHome ? (
            <button
              type="button"
              onClick={onBackToHome}
              className="text-xs font-semibold text-purple-700 hover:text-purple-900 inline-flex items-center gap-1"
            >
              ← Voltar para o Início
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
            title={
              resolvedTheme === 'dark'
                ? 'Alternar para tema claro'
                : 'Alternar para tema escuro'
            }
          >
            {resolvedTheme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                <span>Claro</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5 text-slate-600" />
                <span>Escuro</span>
              </>
            )}
          </button>
        </div>
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-[#6D28D9]/10 text-[#6D28D9] flex items-center justify-center mx-auto mb-3">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-purple-50 border border-purple-200 text-[#6D28D9] text-[11px] font-bold">
            <Building2 className="w-3.5 h-3.5" />
            LOGIN INTELIGENTE MULTI-EMPRESAS
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900 pt-1">
            Laema CRM · Plataforma SaaS
          </h1>
          <p className="text-xs text-slate-500 leading-relaxed">
            Digite seu e-mail e senha. O sistema identifica automaticamente a sua empresa e carrega o seu ambiente isolado.
          </p>
        </div>

        {blockedError && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-xs text-red-800">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold text-red-900">Acesso da Empresa Suspenso</div>
              <div>{blockedError}</div>
            </div>
          </div>
        )}

        {appUpdate.updateAvailable && (
          <div className="p-3 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-between gap-2.5 text-xs">
            <div className="flex items-center gap-2 min-w-0 text-purple-900">
              <Sparkles className="w-4 h-4 text-[#6D28D9] shrink-0" />
              <span className="font-semibold truncate">
                Nova versão disponível{appUpdate.remoteVersion ? ` (v${appUpdate.remoteVersion})` : ''}
              </span>
            </div>
            <button
              type="button"
              disabled={appUpdate.isUpdating}
              onClick={() => void applyAppUpdate()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white font-bold shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`w-3 h-3 ${appUpdate.isUpdating ? 'animate-spin' : ''}`}
              />
              {appUpdate.isUpdating ? 'Atualizando...' : 'Atualizar'}
            </button>
          </div>
        )}

        {loginError && !blockedError && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-2.5 text-xs text-amber-900"
          >
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="font-medium leading-relaxed">{loginError}</div>
          </div>
        )}

        <form
          method="post"
          action="/login"
          autoComplete="on"
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-4"
        >
          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              E-mail de acesso
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Mail className="w-4 h-4" />
              </span>
              <input
                id="login-email"
                name="username"
                type="email"
                inputMode="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (loginError) setLoginError(null);
                }}
                placeholder="seu.email@empresa.com.br"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent bg-slate-50/50"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Senha
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Lock className="w-4 h-4" />
              </span>
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (loginError) setLoginError(null);
                }}
                placeholder="••••••"
                className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#6D28D9] focus:border-transparent bg-slate-50/50"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600"
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-sm font-semibold shadow-lg shadow-purple-900/20 flex items-center justify-center gap-2 transition-all transform active:scale-[0.99]"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Identificando empresa...
              </>
            ) : (
              <>
                Entrar no sistema
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        <div className="pt-2 text-center">
          <p className="text-[11px] text-slate-400">
            Ambientes 100% isolados por empresa (PostgreSQL & WhatsApp Multi-Sessão).
          </p>
        </div>
      </div>
    </div>
  );
};
