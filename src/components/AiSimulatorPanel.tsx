'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  CheckCheck,
  CheckCircle2,
  FlaskConical,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Send,
  ShoppingBag,
  Sparkles,
  User,
} from 'lucide-react';
import { formatCurrencyBRL, formatTimeBR } from '@/lib/formatters';
import { authFetch } from '@/lib/auth-client';
import {
  findCustomerByPhone,
  formatPhoneBR,
  normalizePhoneDigits,
} from '@/lib/crm-engine';
import type {
  CrmCustomer,
  DeliveryStoreState,
  LoyaltyReward,
  LoyaltyTransaction,
  Order,
  StockIngredient,
  StockMovement,
  WhatsappLog,
} from '@/types/delivery';

interface AiSimulatorPanelProps {
  state: DeliveryStoreState;
  onAppendLogs?: (logs: WhatsappLog[]) => void;
  onOrderCreatedFromBot?: (
    order: Order,
    stockMovements?: StockMovement[],
    ingredients?: StockIngredient[],
    crmSideEffects?: {
      customers?: CrmCustomer[];
      loyaltyRewards?: LoyaltyReward[];
      loyaltyTransactions?: LoyaltyTransaction[];
    },
  ) => void;
  onOpenOrders?: () => void;
}

const SIMULATED_PRESETS = [
  'Oi, tudo bem?',
  'Qual o cardápio de hoje?',
  'Quero 1 Frango Grelhado tamanho M, qual o valor?',
  'Quero pagar no Pix, qual a chave?',
  'Quantos pontos eu tenho de fidelidade?',
  'Quero 1 Frango Grelhado para entregar na Rua das Flores 210, Centro, pagamento Pix',
  'Quero falar com um atendente',
  'Já avaliei vocês no Google!',
];

const DEFAULT_TEST_PHONE = '5511999990001';
const DEFAULT_TEST_NAME = 'Cliente Simulado';

export function AiSimulatorPanel({
  state,
  onAppendLogs,
  onOrderCreatedFromBot,
  onOpenOrders,
}: AiSimulatorPanelProps) {
  const { store, whatsappLogs } = state;
  const { evolution } = store;
  const assistantName = evolution.assistantName?.trim() || 'Brenda';
  const customers = useMemo(() => state.customers ?? [], [state.customers]);

  const [testPhone, setTestPhone] = useState(DEFAULT_TEST_PHONE);
  const [testName, setTestName] = useState(DEFAULT_TEST_NAME);
  const [selectedCrmId, setSelectedCrmId] = useState<string>('custom');
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [isBotTyping, setIsBotTyping] = useState(false);
  const [sessionCutoffIso, setSessionCutoffIso] = useState<string | null>(null);
  const [localFallbackLogs, setLocalFallbackLogs] = useState<WhatsappLog[]>([]);
  const [lastCreatedOrder, setLastCreatedOrder] = useState<Order | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    message: string;
  } | null>(null);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const normalizedTestPhone = useMemo(
    () => normalizePhoneDigits(testPhone) || DEFAULT_TEST_PHONE,
    [testPhone],
  );

  const matchedCrmCustomer = useMemo(
    () => findCustomerByPhone(customers, normalizedTestPhone),
    [customers, normalizedTestPhone],
  );

  const activeThread = useMemo(() => {
    const suffix = normalizedTestPhone.slice(-8);
    const mergedMap = new Map<string, WhatsappLog>();
    for (const log of [...whatsappLogs, ...localFallbackLogs]) {
      mergedMap.set(log.id, log);
    }
    return Array.from(mergedMap.values())
      .filter((log) => {
        const clean = normalizePhoneDigits(log.phone);
        if (!clean || !suffix) return false;
        if (clean !== normalizedTestPhone && !clean.endsWith(suffix)) {
          return false;
        }
        if (sessionCutoffIso && log.timestamp < sessionCutoffIso) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }, [whatsappLogs, localFallbackLogs, normalizedTestPhone, sessionCutoffIso]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [activeThread.length, isBotTyping]);

  function handleSelectCrmPreset(crmId: string) {
    setSelectedCrmId(crmId);
    setLastCreatedOrder(null);
    setFeedback(null);
    if (crmId === 'custom') {
      setTestPhone(DEFAULT_TEST_PHONE);
      setTestName(DEFAULT_TEST_NAME);
      return;
    }
    const customer = customers.find((c) => c.id === crmId);
    if (customer) {
      setTestPhone(normalizePhoneDigits(customer.phone) || DEFAULT_TEST_PHONE);
      setTestName(customer.name);
    }
  }

  function handleStartFreshTestSession() {
    const randomSuffix = String(Math.floor(1000 + Math.random() * 8999));
    setSelectedCrmId('custom');
    setTestPhone(`551199999${randomSuffix}`);
    setTestName(`Teste #${randomSuffix}`);
    setSessionCutoffIso(new Date().toISOString());
    setLastCreatedOrder(null);
    setFeedback({
      type: 'ok',
      message: 'Nova sessão de teste limpa iniciada com número fictício.',
    });
    inputRef.current?.focus();
  }

  function handleClearTranscriptView() {
    setSessionCutoffIso(new Date().toISOString());
    setLastCreatedOrder(null);
    setFeedback(null);
  }

  async function handleSimulateInbound(textOverride?: string) {
    const text = (textOverride ?? messageText).trim();
    if (!text || sending) return;

    const cleanPhone = normalizePhoneDigits(testPhone);
    if (cleanPhone.length < 8) {
      setFeedback({
        type: 'err',
        message: 'Informe um telefone de teste válido (DDD + número).',
      });
      return;
    }

    const senderName = testName.trim() || matchedCrmCustomer?.name || DEFAULT_TEST_NAME;
    setSending(true);
    setIsBotTyping(true);
    setFeedback(null);
    if (!textOverride) setMessageText('');

    try {
      const res = await authFetch('/api/evolution/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          simulated: true,
          phone: cleanPhone,
          customerName: senderName,
          message: text,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          message: data.error || 'Falha ao simular atendimento da IA.',
        });
      } else {
        const newLogs: WhatsappLog[] = Array.isArray(data.logs)
          ? data.logs
          : [];
        if (newLogs.length > 0) {
          if (onAppendLogs) {
            onAppendLogs(newLogs);
          } else {
            setLocalFallbackLogs((prev) => [...newLogs, ...prev]);
          }
        }

        if (data.createdOrder) {
          setLastCreatedOrder(data.createdOrder);
          onOrderCreatedFromBot?.(
            data.createdOrder,
            data.stockMovements,
            data.ingredients,
            {
              customers: data.customers,
              loyaltyRewards: data.loyaltyRewards,
              loyaltyTransactions: data.loyaltyTransactions,
            },
          );
          setFeedback({
            type: 'ok',
            message: `Pedido #${data.createdOrder.orderNumber} criado automaticamente na simulação (${formatCurrencyBRL(data.createdOrder.total)}).`,
          });
        } else if (data.handoffTriggered) {
          setFeedback({
            type: 'ok',
            message:
              'Transbordo acionado: a IA pausou este contato para atendimento humano.',
          });
        } else if (data.optOutTriggered) {
          setFeedback({
            type: 'ok',
            message:
              'Opt-out detectado ("PARAR"): este número foi bloqueado contra novos disparos.',
          });
        }
      }
    } catch {
      setFeedback({
        type: 'err',
        message: 'Erro de comunicação ao testar a IA.',
      });
    } finally {
      setSending(false);
      setIsBotTyping(false);
    }
  }

  return (
    <section
      id="ai-simulator-panel"
      className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-brand-50 dark:bg-brand-950/50 border border-brand-200/70 dark:border-brand-800/60 flex items-center justify-center shrink-0">
            <FlaskConical
              className="w-5 h-5 text-brand-600 dark:text-brand-400"
              aria-hidden="true"
            />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Simulador e Testes da IA ({assistantName})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Valide respostas, cardápio diário, tamanhos dos pratos, pagamento Pix, pontos de fidelidade e criação de pedidos sem disparar mensagens reais no WhatsApp.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
          <button
            type="button"
            onClick={handleClearTranscriptView}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Limpar Tela</span>
          </button>
          <button
            type="button"
            onClick={handleStartFreshTestSession}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-900/40 rounded-lg whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Novo Teste</span>
          </button>
        </div>
      </div>

      {/* Test Persona Controls */}
      <div className="px-6 py-3.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-4">
          <label
            htmlFor="sim-crm-select"
            className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
          >
            Simular como cliente do CRM ou avulso
          </label>
          <select
            id="sim-crm-select"
            value={selectedCrmId}
            onChange={(e) => handleSelectCrmPreset(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
          >
            <option value="custom">Contato fictício de teste</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {formatPhoneBR(c.phone)} ({c.pointsBalance} pts)
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-4">
          <label
            htmlFor="sim-customer-name"
            className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
          >
            Nome do remetente de teste
          </label>
          <input
            id="sim-customer-name"
            value={testName}
            onChange={(e) => {
              setSelectedCrmId('custom');
              setTestName(e.target.value);
            }}
            placeholder="Ex.: Cliente Simulado"
            className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="md:col-span-4">
          <label
            htmlFor="sim-customer-phone"
            className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
          >
            Telefone de teste (apenas simulação local)
          </label>
          <input
            id="sim-customer-phone"
            value={testPhone}
            onChange={(e) => {
              setSelectedCrmId('custom');
              setTestPhone(e.target.value);
            }}
            placeholder="5511999990001"
            className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
          />
        </div>

        <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <User className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            {matchedCrmCustomer ? (
              <span>
                CRM reconhecido:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {matchedCrmCustomer.name}
                </strong>{' '}
                · {matchedCrmCustomer.ordersCount} pedido(s) ·{' '}
                <span className="font-mono-tabular font-semibold text-brand-600 dark:text-brand-400">
                  {matchedCrmCustomer.pointsBalance} pts
                </span>
                {matchedCrmCustomer.address
                  ? ` · ${matchedCrmCustomer.address}`
                  : ''}
              </span>
            ) : (
              <span>
                Simulando como cliente novo (sem cadastro prévio no CRM).
              </span>
            )}
          </div>
          {!evolution.autoReplyEnabled && (
            <span className="text-amber-700 dark:text-amber-400 font-medium">
              Atenção: &ldquo;Atendimento automático 24h&rdquo; está desligado acima — salve ligado para testar respostas automáticas.
            </span>
          )}
        </div>
      </div>

      {/* Feedback & Created Order Notice */}
      {feedback && (
        <div
          className={`px-6 py-2.5 border-b text-xs font-medium ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {lastCreatedOrder && (
        <div className="px-6 py-3 bg-emerald-50/80 dark:bg-emerald-950/30 border-b border-emerald-200 dark:border-emerald-800/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>
              <strong>Pedido #{lastCreatedOrder.orderNumber}</strong> gerado pela IA para{' '}
              <strong>{lastCreatedOrder.customerName}</strong> ·{' '}
              <span className="font-mono-tabular font-semibold">
                {formatCurrencyBRL(lastCreatedOrder.total)}
              </span>
            </span>
          </div>
          {onOpenOrders && (
            <button
              type="button"
              onClick={onOpenOrders}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Abrir Gestor de Pedidos</span>
            </button>
          )}
        </div>
      )}

      {/* Simulated Chat Transcript */}
      <div
        ref={chatScrollRef}
        className="h-[340px] overflow-y-auto p-5 bg-[#efeae2] dark:bg-[#0d1418] space-y-3"
      >
        {activeThread.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-xs text-slate-600 dark:text-slate-400">
            <div className="px-5 py-4 bg-white/95 dark:bg-[#202c33] rounded-xl border border-black/5 dark:border-white/5 max-w-md space-y-1.5">
              <MessageSquare
                className="w-5 h-5 mx-auto text-brand-600 dark:text-brand-400"
                aria-hidden="true"
              />
              <p className="font-semibold text-slate-900 dark:text-white">
                Ambiente seguro de testes
              </p>
              <p>
                Clique em uma das mensagens prontas abaixo ou escreva como se fosse o cliente para testar como a{' '}
                <strong>{assistantName}</strong> responde.
              </p>
            </div>
          </div>
        ) : (
          activeThread.map((item) => {
            const isCustomer = item.direction === 'inbound';
            const senderLabel = isCustomer
              ? item.customerName || testName || DEFAULT_TEST_NAME
              : item.engine === 'openai'
                ? `${assistantName} · OpenAI`
                : item.engine === 'assistente_local'
                  ? `${assistantName} · Motor Local`
                  : item.event === 'AUTO_REPLY_MENU_IMAGE'
                    ? `${assistantName} · Cardápio em Imagem`
                    : `${assistantName} · IA`;

            return (
              <div
                key={item.id}
                className={`flex flex-col ${
                  isCustomer ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[85%] px-3.5 py-2.5 rounded-xl text-xs leading-relaxed whitespace-pre-line shadow-xs ${
                    isCustomer
                      ? 'bg-[#d9fdd3] text-slate-900 dark:bg-[#005c4b] dark:text-slate-100'
                      : 'bg-white text-slate-900 dark:bg-[#202c33] dark:text-slate-100'
                  }`}
                >
                  <p className="text-[10px] font-bold mb-1 text-brand-700 dark:text-brand-400">
                    {senderLabel}
                    {item.orderNumber ? ` · Pedido #${item.orderNumber}` : ''}
                  </p>
                  {item.message}
                  <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[10px] font-mono-tabular text-slate-500 dark:text-slate-300/70">
                    {item.direction === 'outbound' && item.delayMs ? (
                      <span title="Delay humanizado de digitação">
                        {(item.delayMs / 1000).toFixed(1)}s ·
                      </span>
                    ) : null}
                    <span>{formatTimeBR(item.timestamp)}</span>
                    <CheckCheck
                      className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              </div>
            );
          })
        )}

        {isBotTyping && (
          <div className="flex flex-col items-start">
            <div className="px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#202c33] text-slate-700 dark:text-slate-200 text-xs shadow-xs flex items-center gap-2">
              <Bot className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
              <span className="font-semibold text-brand-600 dark:text-brand-400">
                {assistantName}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                está formulando a resposta...
              </span>
              <RefreshCw
                className="w-3 h-3 text-brand-600 dark:text-brand-400 animate-spin"
                aria-hidden="true"
              />
            </div>
          </div>
        )}
      </div>

      {/* Presets & Test Input */}
      <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13151c] space-y-3">
        <div>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
            Cenários rápidos de teste (clique para simular mensagem do cliente):
          </p>
          <div className="flex flex-wrap gap-1.5">
            {SIMULATED_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={sending}
                onClick={() => handleSimulateInbound(preset)}
                className="px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-brand-950/50 dark:hover:text-brand-300 rounded-lg transition-colors text-left disabled:opacity-50"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSimulateInbound();
          }}
          className="flex gap-2"
        >
          <input
            ref={inputRef}
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            placeholder="Digite uma mensagem como se fosse o cliente (ex.: Quero 1 Frango Grelhado tamanho M no Pix)..."
            className="flex-1 min-w-0 px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-brand-600"
          />
          <button
            type="submit"
            disabled={sending || !messageText.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {sending ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Enviar Teste</span>
          </button>
        </form>
      </div>
    </section>
  );
}
