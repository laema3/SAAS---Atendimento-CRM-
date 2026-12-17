import React, { useEffect } from 'react';
import { RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { applyAppUpdate, useAppUpdateStatus } from '../utils/appUpdate';
import { APP_RELEASE_DATE, APP_VERSION } from '../version';

export const MandatoryUpdateModal: React.FC = () => {
  const appUpdate = useAppUpdateStatus();

  useEffect(() => {
    if (!appUpdate.updateAvailable) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const blockEscapeAndShortcuts = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', blockEscapeAndShortcuts, true);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', blockEscapeAndShortcuts, true);
    };
  }, [appUpdate.updateAvailable]);

  if (!appUpdate.updateAvailable) {
    return null;
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="mandatory-update-title"
      aria-describedby="mandatory-update-desc"
      className="fixed inset-0 z-[9999] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4 select-none"
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-purple-200 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        <div className="bg-gradient-to-r from-[#6D28D9] via-[#5B21B6] to-[#4F46E5] px-6 py-5 text-white">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0 shadow-sm">
              <Sparkles className="w-6 h-6 text-amber-300 animate-pulse" />
            </div>
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[10px] font-bold uppercase tracking-wider">
                Atualização obrigatória
              </span>
              <h2
                id="mandatory-update-title"
                className="font-display font-bold text-lg leading-tight mt-1 text-white"
              >
                Nova versão disponível
              </h2>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <p
            id="mandatory-update-desc"
            className="text-sm text-slate-700 leading-relaxed"
          >
            Uma nova atualização do sistema foi publicada. Para continuar utilizando
            o sistema com segurança e acesso às melhorias mais recentes, clique no
            botão abaixo para atualizar agora.
          </p>

          <div className="rounded-xl border border-purple-200/80 bg-purple-50/70 px-4 py-3 flex items-center justify-between gap-3 text-xs">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Sua versão atual
              </div>
              <div className="font-mono font-bold text-slate-800 mt-0.5">
                v{APP_VERSION}
              </div>
            </div>
            <div className="text-purple-400 font-bold text-base">→</div>
            <div className="text-right">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#6D28D9]">
                Nova versão
              </div>
              <div className="font-mono font-bold text-[#6D28D9] mt-0.5">
                {appUpdate.remoteVersion
                  ? `v${appUpdate.remoteVersion}`
                  : 'Mais recente'}
                {appUpdate.remoteReleaseDate || APP_RELEASE_DATE
                  ? ` · ${appUpdate.remoteReleaseDate || APP_RELEASE_DATE}`
                  : ''}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900 font-medium leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              A atualização leva apenas alguns segundos e mantém todas as suas
              conversas, sessões do WhatsApp e dados salvos intactos.
            </span>
          </div>

          <button
            type="button"
            disabled={appUpdate.isUpdating}
            onClick={() => void applyAppUpdate()}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-75 text-white text-sm font-bold shadow-lg shadow-purple-600/25 transition-all cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${appUpdate.isUpdating ? 'animate-spin' : ''}`}
            />
            {appUpdate.isUpdating
              ? 'Atualizando sistema...'
              : 'Atualizar agora para continuar'}
          </button>
        </div>
      </div>
    </div>
  );
};
