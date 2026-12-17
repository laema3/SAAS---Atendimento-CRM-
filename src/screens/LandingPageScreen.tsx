import React, { useState } from 'react';
import {
  ArrowRight,
  Bot,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Globe,
  Kanban,
  Lock,
  Mail,
  MessageSquare,
  Shield,
  Sparkles,
  Users,
  X,
  Check,
  Zap,
  HelpCircle,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { CompanyNiche } from '../types/crm';
import { SegmentPicker } from '../components/SegmentPicker';

interface LandingPageScreenProps {
  onOpenLogin: () => void;
}

export const LandingPageScreen: React.FC<LandingPageScreenProps> = ({ onOpenLogin }) => {
  const { saveSaasCompany, showToast, saasSegments, refreshSaasSegments } = useCrm();

  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [successRegistered, setSuccessRegistered] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Form fields
  const [companyName, setCompanyName] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [masterName, setMasterName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [niche, setNiche] = useState<string>('');

  const selectedSegment = saasSegments.find((s) => s.id === niche) || null;

  const openRegisterModal = () => {
    setSuccessRegistered(false);
    setErrorMsg(null);
    setRegisterModalOpen(true);
    void refreshSaasSegments();
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!companyName.trim() || !email.trim() || !password || !masterName.trim()) {
      setErrorMsg('Por favor, preencha todos os campos obrigatórios.');
      return;
    }

    if (!niche) {
      setErrorMsg('Por favor, selecione a categoria / segmento da sua empresa.');
      return;
    }

    setSubmitting(true);
    try {
      const sanitizedId = companyName
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]/g, '_')
        .slice(0, 30) + '_' + Date.now().toString().slice(-4);

      const res = await saveSaasCompany({
        id: sanitizedId,
        name: companyName.trim(),
        cnpj: cnpj.trim() || '00.000.000/0001-00',
        niche: niche as CompanyNiche,
        hasScheduling: selectedSegment ? Boolean(selectedSegment.hasScheduling) : undefined,
        enabledFeatures: selectedSegment
          ? {
              scheduling: Boolean(selectedSegment.hasScheduling),
              whatsappOrders: Boolean(selectedSegment.hasWhatsappOrders),
            }
          : undefined,
        status: 'bloqueado', // Pending master approval / confirmation
        plan: 'profissional',
        monthlyPrice: 199,
        maxUsers: 10,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0], // 7 days trial
        masterName: masterName.trim(),
        masterEmail: email.trim().toLowerCase(),
        masterPassword: password,
      });

      if (!res.ok) {
        setErrorMsg(res.error || 'Não foi possível concluir o cadastro. Tente novamente.');
        setSubmitting(false);
        return;
      }

      setSuccessRegistered(true);
      showToast('Cadastro realizado com sucesso! Aguardando confirmação do Master.', 'success');
    } catch {
      setErrorMsg('Erro de conexão ao processar o cadastro.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 selection:bg-purple-500 selection:text-white">
      {/* Background Glows */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-7xl h-96 bg-purple-600/15 blur-[120px] pointer-events-none rounded-full" />
      <div className="absolute top-1/3 right-10 w-80 h-80 bg-emerald-500/10 blur-[100px] pointer-events-none rounded-full" />

      {/* Navbar */}
      <header className="sticky top-0 z-40 backdrop-blur-md bg-slate-950/80 border-b border-slate-800/80 px-4 lg:px-12 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-purple-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-purple-900/40 text-white font-bold text-lg">
            L
          </div>
          <div>
            <span className="font-display font-extrabold text-lg tracking-tight text-white">
              LAEMA<span className="text-purple-400">.</span>
            </span>
            <span className="hidden sm:inline-block ml-2 px-2 py-0.5 rounded-md bg-purple-500/10 text-purple-300 text-[10px] font-semibold border border-purple-500/20">
              SaaS CRM Omnichannel
            </span>
          </div>
        </div>

        <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-300">
          <a href="#recursos" className="hover:text-white transition-colors">Recursos</a>
          <a href="#beneficios" className="hover:text-white transition-colors">Vantagens</a>
          <a href="#sobre" className="hover:text-white transition-colors">Sobre</a>
        </nav>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenLogin}
            className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-300 hover:text-white hover:bg-slate-900 transition-colors"
          >
            Entrar
          </button>
          <button
            type="button"
            onClick={openRegisterModal}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs sm:text-sm font-semibold shadow-lg shadow-purple-900/30 transition-all transform active:scale-95"
          >
            Teste Grátis 7 Dias
          </button>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative px-4 lg:px-12 pt-20 pb-24 max-w-7xl mx-auto text-center space-y-8">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-purple-500/10 border border-purple-500/30 text-purple-300 text-xs font-semibold">
          <Sparkles className="w-3.5 h-3.5" />
          <span>A plataforma definitiva de atendimento para WhatsApp & Omnichannel</span>
        </div>

        <h1 className="font-display text-4xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight text-white max-w-5xl mx-auto leading-tight">
          Centralize seu <span className="text-transparent bg-clip-text bg-gradient-to-r from-purple-400 via-pink-400 to-indigo-400">WhatsApp</span> e escale suas vendas em equipe
        </h1>

        <p className="text-base sm:text-lg text-slate-400 max-w-2xl mx-auto leading-relaxed">
          Multi-atendentes, funil de vendas Kanban, chatbot com inteligência artificial, chat interno e agendamentos automáticos em um único sistema isolado e seguro.
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-4">
          <button
            type="button"
            onClick={openRegisterModal}
            className="w-full sm:w-auto px-8 py-4 rounded-2xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold text-base shadow-xl shadow-purple-900/40 flex items-center justify-center gap-3 transition-all transform hover:-translate-y-0.5"
          >
            <span>Começar 7 Dias Grátis</span>
            <ArrowRight className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={onOpenLogin}
            className="w-full sm:w-auto px-8 py-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-slate-200 font-semibold text-base border border-slate-700/80 transition-all"
          >
            Já tenho uma conta
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-6 pt-6 text-xs text-slate-400 font-medium">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>Sem necessidade de cartão de crédito</span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>Ativação em segundos</span>
          </div>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>Suporte dedicado</span>
          </div>
        </div>

        {/* Hero Mockup Preview Card */}
        <div className="relative mt-12 rounded-3xl border border-slate-800 bg-slate-900/80 p-3 sm:p-6 shadow-2xl overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-b from-purple-500/5 to-transparent pointer-events-none" />
          <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-4">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-rose-500 inline-block" />
              <span className="w-3 h-3 rounded-full bg-amber-500 inline-block" />
              <span className="w-3 h-3 rounded-full bg-emerald-500 inline-block" />
            </div>
            <div className="text-xs text-slate-400 font-mono">laemadesign.com.br/dashboard</div>
            <div className="w-16" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-left">
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Caixa de Entrada</span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 font-bold">Ao vivo</span>
              </div>
              <div className="text-lg font-bold text-white">Atendimentos Ativos</div>
              <p className="text-xs text-slate-400">Múltiplos operadores conectados ao mesmo número de WhatsApp sem queda.</p>
            </div>
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Funil de Vendas</span>
                <span className="px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-400 font-bold">Kanban</span>
              </div>
              <div className="text-lg font-bold text-white">Gestão de Leads</div>
              <p className="text-xs text-slate-400">Arraste cards entre colunas, agende follow-ups e feche contratos rapidamente.</p>
            </div>
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Atendimento IA</span>
                <span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 font-bold">Triagem</span>
              </div>
              <div className="text-lg font-bold text-white">Assistente Virtual</div>
              <p className="text-xs text-slate-400">IA conversacional que entende o cliente e transfere para o setor correto.</p>
            </div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="recursos" className="px-4 lg:px-12 py-24 max-w-7xl mx-auto space-y-16">
        <div className="text-center space-y-4">
          <h2 className="font-display text-3xl sm:text-4xl font-bold text-white">
            Tudo o que sua empresa precisa para dominar o atendimento
          </h2>
          <p className="text-slate-400 max-w-xl mx-auto text-sm sm:text-base">
            Recursos avançados desenvolvidos para eliminar gargalos e profissionalizar a comunicação com seus clientes.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <div className="bg-slate-9orra bg-slate-900/60 border border-slate-800 rounded-3xl p-6 space-y-4 hover:border-purple-500/50 transition-colors">
            <div className="w-12 h-12 rounded-2xl bg-purple-600/10 text-purple-400 flex items-center justify-center">
              <MessageSquare className="w-6 h-6" />
            </div>
            <h3 className="font-display font-bold text-lg text-white">WhatsApp Multi-Atendente</h3>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Vários operadores atendendo pelo mesmo número de WhatsApp simultaneamente com distribuição inteligente de filas.
            </p>
          </div>

          <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 space-y-4 hover:border-purple-500/50 transition-colors">
            <div className="w-12 h-12 rounded-2xl bg-emerald-600/10 text-emerald-400 flex items-center justify-center">
              <Kanban className="w-6 h-6" />
            </div>
            <h3 className="font-display font-bold text-lg text-white">Funil de Vendas Kanban</h3>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Acompanhe cada negociação em colunas personalizáveis, controle valores, responsáveis e histórico completo.
            </p>
          </div>

          <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 space-y-4 hover:border-purple-500/50 transition-colors">
            <div className="w-12 h-12 rounded-2xl bg-indigo-600/10 text-indigo-400 flex items-center justify-center">
              <Bot className="w-6 h-6" />
            </div>
            <h3 className="font-display font-bold text-lg text-white">Chatbot & Agente de IA</h3>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Respostas automáticas, menus numerados ou Agente de IA para triagem de primeiro contato e roteamento por setor.
            </p>
          </div>

          <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 space-y-4 hover:border-purple-500/50 transition-colors">
            <div className="w-12 h-12 rounded-2xl bg-pink-600/10 text-pink-400 flex items-center justify-center">
              <Users className="w-6 h-6" />
            </div>
            <h3 className="font-display font-bold text-lg text-white">Chat Interno & Monitor</h3>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Comunique-se em grupo ou em chat privado com outros atendentes, com indicador de mensagens não lidas em tempo real.
            </p>
          </div>

          <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 space-y-4 hover:border-purple-500/50 transition-colors">
            <div className="w-12 h-12 rounded-2xl bg-amber-600/10 text-amber-400 flex items-center justify-center">
              <Calendar className="w-6 h-6" />
            </div>
            <h3 className="font-display font-bold text-lg text-white">Agendamentos & Link Público</h3>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Permita que clientes agendem horários automaticamente pelo WhatsApp ou através de um link online personalizado.
            </p>
          </div>

          <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-6 space-y-4 hover:border-purple-500/50 transition-colors">
            <div className="w-12 h-12 rounded-2xl bg-cyan-600/10 text-cyan-400 flex items-center justify-center">
              <Shield className="w-6 h-6" />
            </div>
            <h3 className="font-display font-bold text-lg text-white">Segurança & Domínio Próprio</h3>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Ambiente robusto hospedado na nuvem com seu próprio domínio (laemadesign.com.br) e isolamento total de dados.
            </p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-800/80 px-4 lg:px-12 py-12 text-center text-xs text-slate-500 space-y-4">
        <div className="flex items-center justify-center gap-2">
          <span className="font-display font-bold text-slate-300">LAEMA · Soluções Digitais</span>
          <span>·</span>
          <span>Todos os direitos reservados</span>
        </div>
        <p>Plataforma SaaS CRM Omnichannel para Atendimento e Vendas.</p>
      </footer>

      {/* Registration Modal (7 Days Free Trial) */}
      {registerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="relative w-full max-w-lg max-h-[92dvh] overflow-y-auto bg-slate-900 border border-slate-800 rounded-[24px] shadow-2xl p-5 sm:p-8 space-y-5">
            <button
              type="button"
              onClick={() => setRegisterModalOpen(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white p-1.5 rounded-lg bg-slate-800/50 cursor-pointer"
              aria-label="Fechar cadastro"
            >
              <X className="w-5 h-5" />
            </button>

            {!successRegistered ? (
              <form onSubmit={(e) => void handleRegister(e)} className="space-y-4">
                <div className="space-y-1 pr-8">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-purple-500/10 text-purple-300 text-[11px] font-bold border border-purple-500/20">
                    <Zap className="w-3.5 h-3.5" />
                    TESTE GRATUITO DE 7 DIAS
                  </div>
                  <h3 className="font-display text-xl font-bold text-white pt-1">
                    Cadastre sua empresa
                  </h3>
                  <p className="text-xs text-slate-400">
                    Preencha os dados abaixo e escolha sua categoria/segmento. Sua conta receberá 7 dias gratuitos já vinculada ao seu ramo de atuação.
                  </p>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                    {errorMsg}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Nome da Empresa / Negócio *
                  </label>
                  <input
                    type="text"
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="Ex.: Auto Escola Guimarães"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Categoria / Segmento da Empresa *
                  </label>
                  <SegmentPicker
                    variant="dark"
                    segments={saasSegments}
                    value={niche}
                    onChange={(id) => {
                      setNiche(id);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder="Selecione a categoria / segmento do seu negócio..."
                  />
                  {selectedSegment ? (
                    <p className="mt-1.5 text-[11px] text-emerald-400 leading-snug">
                      Sua conta será vinculada automaticamente à categoria{' '}
                      <strong className="text-emerald-300">{selectedSegment.label}</strong>
                      {selectedSegment.hasScheduling && selectedSegment.hasWhatsappOrders
                        ? ' (com Agendamento e Pedidos WhatsApp).'
                        : selectedSegment.hasScheduling
                        ? ' (com sistema de Agendamento incluso).'
                        : selectedSegment.hasWhatsappOrders
                        ? ' (com módulo de Pedidos WhatsApp incluso).'
                        : '.'}
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-400">
                      Escolha seu segmento para configurar automaticamente o sistema para o seu negócio.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">
                      CNPJ (Opcional)
                    </label>
                    <input
                      type="text"
                      value={cnpj}
                      onChange={(e) => setCnpj(e.target.value)}
                      placeholder="00.000.000/0001-00"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">
                      Seu Nome (Master) *
                    </label>
                    <input
                      type="text"
                      required
                      value={masterName}
                      onChange={(e) => setMasterName(e.target.value)}
                      placeholder="Ex.: Carlos Silva"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    E-mail de Acesso *
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="carlos@suaempresa.com.br"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Senha de Acesso *
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold text-sm shadow-lg shadow-purple-900/40 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {submitting ? 'Cadastrando...' : 'Concluir Cadastro (7 Dias Grátis)'}
                </button>
              </form>
            ) : (
              <div className="text-center space-y-5 py-4">
                <div className="w-16 h-16 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
                  <Check className="w-8 h-8" />
                </div>
                <div className="space-y-2">
                  <h3 className="font-display text-2xl font-bold text-white">
                    Cadastro Realizado com Sucesso!
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    Sua empresa recebeu <strong className="text-emerald-400">7 dias gratuitos</strong> de teste
                    {selectedSegment ? (
                      <>
                        {' '}e já foi vinculada à categoria{' '}
                        <strong className="text-purple-300">{selectedSegment.label}</strong>
                      </>
                    ) : null}
                    . O acesso está aguardando a confirmação/aprovação do administrador Master. Assim que aprovado, você poderá entrar no sistema!
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRegisterModalOpen(false);
                    onOpenLogin();
                  }}
                  className="px-6 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-semibold text-sm transition-colors cursor-pointer"
                >
                  Ir para a Tela de Login
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
