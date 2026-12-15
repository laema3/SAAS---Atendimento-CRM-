import React, { useState } from 'react';
import { Download, MonitorSmartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showManualGuide, setShowManualGuide] = useState(false);

  // Already running as an installed standalone PWA — hide button
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowManualGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        title="Instalar como aplicativo no computador ou celular para ver o selo vermelho no ícone da barra de tarefas mesmo minimizado"
        className={
          compact
            ? 'px-3 h-9 rounded-full border border-violet-200 bg-violet-50/80 hover:bg-violet-100 flex items-center gap-1.5 text-[#6D28D9] text-xs font-semibold transition-colors shadow-2xs cursor-pointer'
            : 'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold transition-colors cursor-pointer'
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className={compact ? 'hidden lg:inline' : ''}>
          Instalar App
        </span>
      </button>

      {showManualGuide && (
        <div className="fixed inset-0 z-[70] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[14px] border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-violet-100 text-[#6D28D9] flex items-center justify-center shrink-0">
                  <MonitorSmartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-sm text-slate-900">
                    Instalar LAEMA CRM como Aplicativo
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Ativa o selo vermelho de mensagens direto no ícone da barra de tarefas
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowManualGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="text-xs text-slate-700 space-y-2 leading-relaxed">
                <p>No iPhone ou iPad (Safari):</p>
                <ol className="list-decimal pl-4 space-y-1">
                  <li>
                    Toque no botão <strong>Compartilhar</strong> na barra do Safari.
                  </li>
                  <li>
                    Role para baixo e toque em{' '}
                    <strong>Adicionar à Tela de Início</strong>.
                  </li>
                </ol>
              </div>
            ) : (
              <div className="text-xs text-slate-700 space-y-2 leading-relaxed">
                <p>
                  No <strong>Google Chrome</strong> ou <strong>Microsoft Edge</strong> (Windows / Mac):
                </p>
                <ol className="list-decimal pl-4 space-y-1.5">
                  <li>
                    Clique no ícone de <strong>Instalar</strong> (monitor com setinha) no canto direito da barra de endereço — ou abra o menu <strong>⋮</strong> (três pontinhos) no topo direito.
                  </li>
                  <li>
                    Selecione <strong>Transmitir, salvar e compartilhar → Instalar página como app</strong>.
                  </li>
                  <li>
                    Depois de instalado, o sistema terá seu <strong>próprio ícone na barra de tarefas</strong> com o selo vermelho de novas mensagens mesmo minimizado.
                  </li>
                </ol>
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowManualGuide(false)}
                className="px-4 py-2 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold cursor-pointer"
              >
                Entendi
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
