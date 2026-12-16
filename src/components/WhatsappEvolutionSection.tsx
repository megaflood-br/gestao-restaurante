'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bot,
  Check,
  CheckCheck,
  Clock,
  Edit3,
  KeyRound,
  Link2,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  ShieldOff,
  ShoppingBag,
  Star,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  formatCurrencyBRL,
  formatTimeBR,
  ORDER_STATUS_META,
} from '@/lib/formatters';
import { authFetch } from '@/lib/auth-client';
import {
  findCustomerByPhone,
  formatPhoneBR,
  getAvailableRewardsForCustomer,
  getCustomerOrders,
  normalizePhoneDigits,
} from '@/lib/crm-engine';
import type { SettingsTabId } from '@/components/SettingsSection';
import type {
  CrmCustomer,
  DeliveryStoreState,
  EvolutionConfig,
  LoyaltyReward,
  WhatsappLog,
} from '@/types/delivery';

interface WhatsappEvolutionSectionProps {
  state: DeliveryStoreState;
  onUpdateEvolution: (evolution: EvolutionConfig) => void;
  onAppendLogs: (logs: WhatsappLog[]) => void;
  onUpsertCustomer: (customer: CrmCustomer) => Promise<void> | void;
  onSendRewardOffer?: (
    customerId: string,
    rewardId: string,
    customMessage?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onLaunchOrderForCustomer?: (customer: CrmCustomer) => void;
  onOpenOrders?: () => void;
  onOpenSettings?: (tab?: SettingsTabId) => void;
}

interface ConversationSummary {
  phone: string;
  name: string;
  lastMessage: string;
  lastTimestamp: string;
  lastDirection: 'inbound' | 'outbound';
  messageCount: number;
  isHandoff: boolean;
  isOptOut: boolean;
  crmCustomer?: CrmCustomer;
}

interface WebhookDiagnostic {
  webhookUrl: string | null;
  webhookEnabled: boolean;
  webhookEvents: string[];
  webhookError?: string | null;
  totalReceived: number;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'WA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function WhatsappEvolutionSection({
  state,
  onUpdateEvolution,
  onAppendLogs,
  onUpsertCustomer,
  onSendRewardOffer,
  onLaunchOrderForCustomer,
  onOpenOrders,
  onOpenSettings,
}: WhatsappEvolutionSectionProps) {
  const { store, whatsappLogs, orders } = state;
  const { evolution } = store;
  const customers = useMemo(() => state.customers ?? [], [state.customers]);
  const loyaltyRewards = useMemo(
    () => state.loyaltyRewards ?? [],
    [state.loyaltyRewards],
  );

  const assistantName = evolution.assistantName?.trim() || 'Brenda';

  const [selectedPhone, setSelectedPhone] = useState<string>('');
  const [draftContacts, setDraftContacts] = useState<
    Array<{ phone: string; name: string }>
  >([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [conversationFilter, setConversationFilter] = useState<
    'todas' | 'humano' | 'ia'
  >('todas');
  const [showNewChatForm, setShowNewChatForm] = useState(false);
  const [newChatCrmId, setNewChatCrmId] = useState<string>('');
  const [newChatPhone, setNewChatPhone] = useState('');
  const [newChatName, setNewChatName] = useState('');

  const [composerText, setComposerText] = useState('');
  const [pauseAiOnSend, setPauseAiOnSend] = useState(true);
  const [sendingMsg, setSendingMsg] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    message: string;
  } | null>(null);

  const [envStatus, setEnvStatus] = useState<{
    isConfigured: boolean;
    openAiConfigured: boolean;
    openAiModel: string;
  }>({
    isConfigured: false,
    openAiConfigured: false,
    openAiModel: 'gpt-4o-mini',
  });
  const [webhookDiag, setWebhookDiag] = useState<WebhookDiagnostic | null>(null);

  // Integrated CRM inline edit / create state
  const [isEditingCrm, setIsEditingCrm] = useState(false);
  const [crmFormName, setCrmFormName] = useState('');
  const [crmFormAddress, setCrmFormAddress] = useState('');
  const [crmFormNeighborhood, setCrmFormNeighborhood] = useState('');
  const [crmFormComplement, setCrmFormComplement] = useState('');
  const [crmFormNotes, setCrmFormNotes] = useState('');
  const [savingCrm, setSavingCrm] = useState(false);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);

  const handoffPhones = useMemo(
    () => evolution.humanHandoffPhones ?? [],
    [evolution.humanHandoffPhones],
  );
  const optOutPhones = useMemo(
    () => evolution.optOutPhones ?? [],
    [evolution.optOutPhones],
  );

  const isPhoneInList = useCallback((list: string[], phone: string): boolean => {
    const clean = normalizePhoneDigits(phone);
    if (!clean) return false;
    const suffix = clean.slice(-8);
    return list.some((p) => normalizePhoneDigits(p).endsWith(suffix));
  }, []);

  const refreshServerState = useCallback(
    async (silent = true) => {
      if (!silent) setBusyAction('refresh');
      try {
        const res = await authFetch('/api/evolution/instance');
        if (!res.ok) return;
        const data = await res.json();
        if (data.evolution) onUpdateEvolution(data.evolution);
        if (data.env) setEnvStatus(data.env);
        if (data.webhookDiagnostic) setWebhookDiag(data.webhookDiagnostic);
        if (Array.isArray(data.whatsappLogs) && data.whatsappLogs.length > 0) {
          onAppendLogs(data.whatsappLogs);
        }
      } catch {
        // silent poll
      } finally {
        if (!silent) setBusyAction(null);
      }
    },
    [onUpdateEvolution, onAppendLogs],
  );

  useEffect(() => {
    refreshServerState(true);
  }, [refreshServerState]);

  const conversations = useMemo<ConversationSummary[]>(() => {
    const byPhone = new Map<
      string,
      {
        phone: string;
        name: string;
        logs: WhatsappLog[];
      }
    >();

    for (const log of whatsappLogs) {
      const clean = normalizePhoneDigits(log.phone);
      if (!clean) continue;
      const existing = byPhone.get(clean);
      if (!existing) {
        byPhone.set(clean, {
          phone: clean,
          name: log.customerName || formatPhoneBR(clean),
          logs: [log],
        });
      } else {
        existing.logs.push(log);
        if (
          log.customerName &&
          log.customerName !== 'Cliente WhatsApp' &&
          existing.name === 'Cliente WhatsApp'
        ) {
          existing.name = log.customerName;
        }
      }
    }

    // Add operator-initiated draft contacts not yet in logs
    for (const draft of draftContacts) {
      const clean = normalizePhoneDigits(draft.phone);
      if (!clean || byPhone.has(clean)) continue;
      byPhone.set(clean, {
        phone: clean,
        name: draft.name || formatPhoneBR(clean),
        logs: [],
      });
    }

    const list: ConversationSummary[] = [];

    for (const entry of byPhone.values()) {
      // Hide purely simulated test threads created inside Settings -> IA Simulator
      const isPureSimulatorThread =
        entry.logs.length > 0 &&
        entry.phone.startsWith('551199999') &&
        entry.logs.every(
          (l) =>
            l.status === 'simulada' &&
            l.event !== 'MANUAL_SEND_TEXT' &&
            l.event !== 'HUMAN_PHONE_REPLY' &&
            l.event !== 'RECOVERY_MESSAGE' &&
            l.event !== 'LOYALTY_REWARD_OFFER',
        );
      if (isPureSimulatorThread) continue;

      const sorted = [...entry.logs].sort((a, b) =>
        b.timestamp.localeCompare(a.timestamp),
      );
      const latest = sorted[0];
      const crmCustomer = findCustomerByPhone(customers, entry.phone);
      const resolvedName =
        crmCustomer?.name ||
        (entry.name && entry.name !== 'Cliente WhatsApp'
          ? entry.name
          : formatPhoneBR(entry.phone));

      list.push({
        phone: entry.phone,
        name: resolvedName,
        lastMessage: latest?.message ?? 'Nova conversa pronta para iniciar',
        lastTimestamp: latest?.timestamp ?? new Date().toISOString(),
        lastDirection: latest?.direction ?? 'outbound',
        messageCount: entry.logs.length,
        isHandoff: isPhoneInList(handoffPhones, entry.phone),
        isOptOut: isPhoneInList(optOutPhones, entry.phone),
        crmCustomer,
      });
    }

    return list.sort((a, b) => b.lastTimestamp.localeCompare(a.lastTimestamp));
  }, [
    whatsappLogs,
    draftContacts,
    customers,
    handoffPhones,
    optOutPhones,
    isPhoneInList,
  ]);

  // Select first available conversation automatically when none selected
  useEffect(() => {
    if (!selectedPhone && conversations.length > 0) {
      setSelectedPhone(conversations[0].phone);
    }
  }, [selectedPhone, conversations]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((conv) => {
      if (conversationFilter === 'humano' && !conv.isHandoff && evolution.autoReplyEnabled) {
        return false;
      }
      if (conversationFilter === 'ia' && (conv.isHandoff || !evolution.autoReplyEnabled)) {
        return false;
      }
      if (!q) return true;
      return (
        conv.name.toLowerCase().includes(q) ||
        conv.phone.includes(q.replace(/\D/g, '') || q) ||
        conv.lastMessage.toLowerCase().includes(q)
      );
    });
  }, [conversations, searchQuery, conversationFilter, evolution.autoReplyEnabled]);

  const activeConversation = useMemo(
    () =>
      conversations.find(
        (c) =>
          normalizePhoneDigits(c.phone) === normalizePhoneDigits(selectedPhone),
      ) ?? null,
    [conversations, selectedPhone],
  );

  const activeThread = useMemo(() => {
    const cleanSelected = normalizePhoneDigits(selectedPhone);
    if (!cleanSelected) return [];
    const suffix = cleanSelected.slice(-8);
    return whatsappLogs
      .filter((l) => {
        const clean = normalizePhoneDigits(l.phone);
        return clean === cleanSelected || (suffix && clean.endsWith(suffix));
      })
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }, [whatsappLogs, selectedPhone]);

  const activeCrmCustomer = useMemo(
    () =>
      selectedPhone ? findCustomerByPhone(customers, selectedPhone) : undefined,
    [customers, selectedPhone],
  );

  const activeCrmOrders = useMemo(
    () =>
      activeCrmCustomer ? getCustomerOrders(orders, activeCrmCustomer) : [],
    [orders, activeCrmCustomer],
  );

  const activeRedeemableRewards = useMemo(
    () =>
      activeCrmCustomer
        ? getAvailableRewardsForCustomer(
            activeCrmCustomer.pointsBalance,
            loyaltyRewards,
          )
        : [],
    [activeCrmCustomer, loyaltyRewards],
  );

  const activeIsHandoff = selectedPhone
    ? isPhoneInList(handoffPhones, selectedPhone)
    : false;
  const activeIsOptOut = selectedPhone
    ? isPhoneInList(optOutPhones, selectedPhone)
    : false;
  const activeAiResponding = evolution.autoReplyEnabled && !activeIsHandoff;

  // Sync CRM form fields whenever active contact changes
  useEffect(() => {
    setIsEditingCrm(false);
    if (activeCrmCustomer) {
      setCrmFormName(activeCrmCustomer.name);
      setCrmFormAddress(activeCrmCustomer.address || '');
      setCrmFormNeighborhood(activeCrmCustomer.neighborhood || '');
      setCrmFormComplement(activeCrmCustomer.complement || '');
      setCrmFormNotes(activeCrmCustomer.notes || '');
    } else {
      setCrmFormName(activeConversation?.name || '');
      setCrmFormAddress('');
      setCrmFormNeighborhood('');
      setCrmFormComplement('');
      setCrmFormNotes('');
    }
  }, [selectedPhone, activeCrmCustomer, activeConversation?.name]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [activeThread.length, selectedPhone]);

  async function handleToggleGlobalAi() {
    const nextState = !evolution.autoReplyEnabled;
    setBusyAction('toggle_global_ai');
    setFeedback(null);
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_config',
          autoReplyEnabled: nextState,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          message: data.error || 'Não foi possível alterar o status da IA.',
        });
      } else if (data.evolution) {
        onUpdateEvolution(data.evolution);
        setFeedback({
          type: 'ok',
          message: nextState
            ? `IA (${assistantName}) ligada — respostas automáticas ativadas no WhatsApp.`
            : 'IA desligada — atendimento 100% humano até você religar.',
        });
      }
    } catch {
      setFeedback({
        type: 'err',
        message: 'Falha de rede ao alterar status global da IA.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleHandoff(phone: string, silent = false) {
    const clean = normalizePhoneDigits(phone);
    if (!clean) return;
    if (!silent) {
      setBusyAction(`handoff-${clean}`);
      setFeedback(null);
    }
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_handoff', phone: clean }),
      });
      const data = await res.json();
      if (res.ok && data.evolution) {
        onUpdateEvolution(data.evolution);
        if (!silent) {
          setFeedback({
            type: 'ok',
            message: data.activeHumanHandoff
              ? 'IA pausada para este cliente. Você assumiu o atendimento humano.'
              : `IA (${assistantName}) reativada para este cliente.`,
          });
        }
      }
    } catch {
      if (!silent) {
        setFeedback({
          type: 'err',
          message: 'Erro ao alternar modo humano/IA deste contato.',
        });
      }
    } finally {
      if (!silent) setBusyAction(null);
    }
  }

  async function handleRemoveOptOut(phone: string) {
    const clean = normalizePhoneDigits(phone);
    if (!clean) return;
    setBusyAction(`optout-${clean}`);
    setFeedback(null);
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove_opt_out', phone: clean }),
      });
      const data = await res.json();
      if (res.ok && data.evolution) {
        onUpdateEvolution(data.evolution);
        setFeedback({
          type: 'ok',
          message: 'Bloqueio de opt-out removido para este contato.',
        });
      }
    } catch {
      setFeedback({
        type: 'err',
        message: 'Erro ao remover bloqueio de opt-out.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRegisterWebhookNow() {
    setBusyAction('set_webhook');
    setFeedback(null);
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_webhook' }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          message:
            data.error ||
            'Não foi possível ativar o webhook na Evolution API.',
        });
      } else {
        if (data.evolution) onUpdateEvolution(data.evolution);
        setFeedback({
          type: 'ok',
          message: 'Webhook ativado com sucesso na Evolution API.',
        });
        await refreshServerState(true);
      }
    } catch {
      setFeedback({
        type: 'err',
        message: 'Erro de comunicação ao ativar webhook.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSendHumanMessage(textOverride?: string) {
    const text = (textOverride ?? composerText).trim();
    if (!text || !selectedPhone || sendingMsg) return;

    const cleanPhone = normalizePhoneDigits(selectedPhone);
    const customerName =
      activeCrmCustomer?.name ||
      activeConversation?.name ||
      formatPhoneBR(cleanPhone);

    setSendingMsg(true);
    setFeedback(null);
    if (!textOverride) setComposerText('');

    try {
      // Optionally pause AI for this contact automatically when human operator replies
      if (pauseAiOnSend && evolution.autoReplyEnabled && !activeIsHandoff) {
        await handleToggleHandoff(cleanPhone, true);
      }

      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_manual',
          phone: cleanPhone,
          customerName,
          message: text,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          message: data.error || 'Falha ao enviar mensagem pelo WhatsApp.',
        });
      } else if (data.log) {
        onAppendLogs([data.log]);
        if (data.log.status === 'erro') {
          setFeedback({
            type: 'err',
            message:
              'A Evolution API recusou o envio. Verifique a conexão do WhatsApp em Configurações.',
          });
        } else if (data.log.status === 'simulada') {
          setFeedback({
            type: 'ok',
            message:
              'Mensagem registrada localmente (conecte o WhatsApp em Configurações para envio real).',
          });
        }
      }
    } catch {
      setFeedback({
        type: 'err',
        message: 'Erro de conexão ao enviar mensagem manual.',
      });
    } finally {
      setSendingMsg(false);
    }
  }

  async function handleSendRecovery() {
    if (!selectedPhone) return;
    const cleanPhone = normalizePhoneDigits(selectedPhone);
    const customerName =
      activeCrmCustomer?.name || activeConversation?.name || 'Cliente';

    setBusyAction('recovery');
    setFeedback(null);
    try {
      const res = await authFetch('/api/evolution/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_recovery',
          phone: cleanPhone,
          customerName,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          message: data.error || 'Falha ao enviar mensagem de recuperação.',
        });
      } else if (data.log) {
        onAppendLogs([data.log]);
        setFeedback({
          type: 'ok',
          message: `Mensagem de recuperação enviada para ${customerName}.`,
        });
      }
    } catch {
      setFeedback({
        type: 'err',
        message: 'Erro ao enviar recuperação de venda.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSendCrmRewardOffer(
    customer: CrmCustomer,
    reward: LoyaltyReward,
  ) {
    setBusyAction(`reward-${reward.id}`);
    setFeedback(null);
    try {
      if (onSendRewardOffer) {
        const result = await onSendRewardOffer(customer.id, reward.id);
        if (!result.ok) {
          setFeedback({
            type: 'err',
            message: result.error || 'Não foi possível enviar oferta.',
          });
        } else {
          setFeedback({
            type: 'ok',
            message: `Oferta "${reward.title}" enviada no WhatsApp de ${customer.name}.`,
          });
          await refreshServerState(true);
        }
        return;
      }

      const res = await authFetch('/api/crm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_reward_offer',
          customerId: customer.id,
          rewardId: reward.id,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          message: data.error || 'Não foi possível enviar oferta.',
        });
      } else {
        if (data.log) onAppendLogs([data.log]);
        setFeedback({
          type: 'ok',
          message: `Oferta "${reward.title}" enviada no WhatsApp de ${customer.name}.`,
        });
      }
    } catch {
      setFeedback({
        type: 'err',
        message: 'Erro de comunicação ao enviar oferta de fidelidade.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  function handleStartNewChat(e: React.FormEvent) {
    e.preventDefault();
    let cleanPhone = normalizePhoneDigits(newChatPhone);
    let contactName = newChatName.trim();

    if (newChatCrmId) {
      const found = customers.find((c) => c.id === newChatCrmId);
      if (found) {
        cleanPhone = normalizePhoneDigits(found.phone);
        contactName = found.name;
      }
    }

    if (cleanPhone.length < 10) {
      setFeedback({
        type: 'err',
        message: 'Informe um número de WhatsApp com DDD (ex.: 5511988887777).',
      });
      return;
    }

    if (cleanPhone.length === 10 || cleanPhone.length === 11) {
      cleanPhone = `55${cleanPhone}`;
    }

    const displayName = contactName || formatPhoneBR(cleanPhone);
    setDraftContacts((prev) => [
      { phone: cleanPhone, name: displayName },
      ...prev.filter((d) => normalizePhoneDigits(d.phone) !== cleanPhone),
    ]);
    setSelectedPhone(cleanPhone);
    setShowNewChatForm(false);
    setNewChatCrmId('');
    setNewChatPhone('');
    setNewChatName('');
    setFeedback(null);
    setTimeout(() => composerInputRef.current?.focus(), 50);
  }

  async function handleSaveCrmProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPhone) return;
    const trimmedName = crmFormName.trim();
    if (!trimmedName) {
      setFeedback({
        type: 'err',
        message: 'Informe o nome do cliente para salvar no CRM.',
      });
      return;
    }

    const now = new Date().toISOString();
    const cleanPhone = normalizePhoneDigits(selectedPhone);

    const payload: CrmCustomer = activeCrmCustomer
      ? {
          ...activeCrmCustomer,
          name: trimmedName,
          address: crmFormAddress.trim(),
          neighborhood: crmFormNeighborhood.trim(),
          complement: crmFormComplement.trim() || undefined,
          notes: crmFormNotes.trim() || undefined,
          updatedAt: now,
        }
      : {
          id: `cust-${Date.now()}`,
          name: trimmedName,
          phone: cleanPhone,
          address: crmFormAddress.trim(),
          neighborhood: crmFormNeighborhood.trim(),
          complement: crmFormComplement.trim() || undefined,
          notes: crmFormNotes.trim() || undefined,
          pointsBalance: 0,
          totalPointsEarned: 0,
          totalRedeemed: 0,
          ordersCount: 0,
          totalSpent: 0,
          createdAt: now,
          updatedAt: now,
        };

    setSavingCrm(true);
    setFeedback(null);
    try {
      await onUpsertCustomer(payload);
      setIsEditingCrm(false);
      setFeedback({
        type: 'ok',
        message: activeCrmCustomer
          ? 'Cadastro do cliente atualizado no CRM.'
          : `${trimmedName} cadastrado no CRM com sucesso.`,
      });
    } catch {
      setFeedback({
        type: 'err',
        message: 'Não foi possível salvar os dados no CRM.',
      });
    } finally {
      setSavingCrm(false);
    }
  }

  async function handleToggleGoogleReviewed() {
    if (!activeCrmCustomer) return;
    const now = new Date().toISOString();
    const nextVal = !activeCrmCustomer.googleReviewed;
    setBusyAction('toggle_google_review');
    try {
      await onUpsertCustomer({
        ...activeCrmCustomer,
        googleReviewed: nextVal,
        googleReviewedAt: nextVal ? now : undefined,
        updatedAt: now,
      });
      setFeedback({
        type: 'ok',
        message: nextVal
          ? 'Cliente marcado como já avaliado no Google.'
          : 'Marcação de avaliação no Google removida.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  function handleInsertPixMessage() {
    const pixKey = store.pixKey?.trim();
    if (!pixKey) {
      setFeedback({
        type: 'err',
        message:
          'Nenhuma chave Pix cadastrada ainda. Configure em Configurações → Dados da Loja.',
      });
      return;
    }
    const holder = store.pixRecipientName?.trim();
    const bank = store.pixBankName?.trim();
    const lines = [
      'Segue nossa chave Pix para pagamento:',
      `*Chave:* ${pixKey}`,
      ...(holder ? [`*Favorecido:* ${holder}`] : []),
      ...(bank ? [`*Banco:* ${bank}`] : []),
      'Assim que concluir, pode me enviar o comprovante por aqui!',
    ];
    setComposerText(lines.join('\n'));
    composerInputRef.current?.focus();
  }

  function handleInsertStoreInfo() {
    const parts: string[] = [];
    if (store.address?.trim()) {
      parts.push(`*Endereço:* ${store.address.trim()}`);
    }
    if (store.openingHours?.trim()) {
      parts.push(`*Horário:* ${store.openingHours.trim()}`);
    }
    if (parts.length === 0) return;
    setComposerText(
      `Informações da *${store.name}*:\n${parts.join('\n')}`,
    );
    composerInputRef.current?.focus();
  }

  const connectionLabel =
    evolution.connectionStatus === 'conectado'
      ? 'WhatsApp Conectado'
      : evolution.connectionStatus === 'aguardando_qr'
        ? 'Aguardando QR Code'
        : 'WhatsApp Desconectado';

  const connectionColor =
    evolution.connectionStatus === 'conectado'
      ? 'text-emerald-700 dark:text-emerald-400'
      : evolution.connectionStatus === 'aguardando_qr'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-red-700 dark:text-red-400';

  const needsWebhookWarning =
    envStatus.isConfigured &&
    evolution.connectionStatus === 'conectado' &&
    webhookDiag &&
    (!webhookDiag.webhookEnabled || !webhookDiag.webhookUrl);

  return (
    <div className="space-y-4">
      {/* Top Action Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Atendimento WhatsApp
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
            <span className={`font-semibold ${connectionColor}`}>
              {connectionLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">
              Instância {evolution.instanceName}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={
                evolution.autoReplyEnabled
                  ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                  : 'font-semibold text-slate-600 dark:text-slate-300'
              }
            >
              {evolution.autoReplyEnabled
                ? `IA Ligada (${assistantName})`
                : 'IA Desligada (100% Humano)'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Global AI On/Off Toggle */}
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleToggleGlobalAi}
            aria-pressed={evolution.autoReplyEnabled}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
              evolution.autoReplyEnabled
                ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white'
                : 'bg-white dark:bg-[#13151c] hover:bg-slate-50 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Power className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {busyAction === 'toggle_global_ai'
                ? 'Atualizando...'
                : evolution.autoReplyEnabled
                  ? 'IA Ligada · Desligar'
                  : 'IA Desligada · Ligar'}
            </span>
          </button>

          {onOpenSettings && (
            <button
              type="button"
              onClick={() => onOpenSettings('ia')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Settings className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Configurar IA e Testes</span>
            </button>
          )}
        </div>
      </div>

      {/* Webhook Inactive Alert */}
      {needsWebhookWarning && (
        <div className="px-4 py-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle
              className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold">
                Webhook não está ativo na Evolution API — novas mensagens recebidas não chegarão neste chat.
              </p>
              <p className="text-amber-800/90 dark:text-amber-300/90 mt-0.5">
                Clique ao lado para registrar o webhook automaticamente na instância{' '}
                <strong className="font-mono-tabular">
                  {evolution.instanceName}
                </strong>
                .
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleRegisterWebhookNow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {busyAction === 'set_webhook'
                ? 'Ativando...'
                : 'Ativar Webhook Agora'}
            </span>
          </button>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fechar aviso"
            className="p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Unified 3-Pane WhatsApp Human Support + Integrated CRM Workspace */}
      <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 lg:h-[calc(100vh-14.5rem)] lg:min-h-[600px]">
        {/* PANE 1: CONVERSATIONS LIST */}
        <aside className="lg:col-span-3 flex flex-col min-h-[340px] lg:min-h-0 overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Conversas
                </h2>
                <span className="text-xs font-mono-tabular font-semibold text-slate-400 dark:text-slate-500">
                  ({filteredConversations.length})
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => refreshServerState(false)}
                  disabled={busyAction === 'refresh'}
                  title="Atualizar conversas"
                  className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      busyAction === 'refresh' ? 'animate-spin' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewChatForm((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 hover:bg-brand-100 dark:hover:bg-brand-900/40 rounded-md whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Nova</span>
                </button>
              </div>
            </div>

            {showNewChatForm && (
              <form
                onSubmit={handleStartNewChat}
                className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
              >
                <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  Iniciar conversa no WhatsApp
                </p>
                {customers.length > 0 && (
                  <select
                    value={newChatCrmId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setNewChatCrmId(id);
                      const found = customers.find((c) => c.id === id);
                      if (found) {
                        setNewChatPhone(found.phone);
                        setNewChatName(found.name);
                      }
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100"
                  >
                    <option value="">Escolher cliente do CRM...</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {formatPhoneBR(c.phone)}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  value={newChatPhone}
                  onChange={(e) => {
                    setNewChatCrmId('');
                    setNewChatPhone(e.target.value);
                  }}
                  placeholder="WhatsApp com DDD (ex.: 11988887777)"
                  className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100"
                />
                <input
                  value={newChatName}
                  onChange={(e) => setNewChatName(e.target.value)}
                  placeholder="Nome do cliente (opcional)"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowNewChatForm(false)}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-md"
                  >
                    Abrir Chat
                  </button>
                </div>
              </form>
            )}

            {/* Search */}
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar nome ou telefone..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-brand-600"
              />
            </div>

            {/* Segmented Filter */}
            <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 dark:bg-slate-900 rounded-lg">
              {(
                [
                  { id: 'todas', label: 'Todas' },
                  { id: 'humano', label: 'Humano' },
                  { id: 'ia', label: 'Com IA' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setConversationFilter(tab.id)}
                  className={`py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                    conversationFilter === tab.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Conversation List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredConversations.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                <MessageSquare
                  className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-600"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Nenhuma conversa encontrada
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    As mensagens recebidas no WhatsApp aparecerão aqui em tempo real, ou você pode iniciar uma nova conversa.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewChatForm(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Iniciar Nova Conversa</span>
                </button>
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isSelected =
                  normalizePhoneDigits(selectedPhone) ===
                  normalizePhoneDigits(conv.phone);
                const modeLabel = conv.isOptOut
                  ? 'Opt-out'
                  : !evolution.autoReplyEnabled || conv.isHandoff
                    ? 'Humano'
                    : 'IA ativa';
                const modeColor = conv.isOptOut
                  ? 'text-red-600 dark:text-red-400'
                  : !evolution.autoReplyEnabled || conv.isHandoff
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-emerald-700 dark:text-emerald-400';

                return (
                  <button
                    key={conv.phone}
                    type="button"
                    onClick={() => setSelectedPhone(conv.phone)}
                    className={`w-full px-3.5 py-3 text-left transition-colors flex items-start gap-2.5 ${
                      isSelected
                        ? 'bg-brand-50/75 dark:bg-brand-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-lg shrink-0 flex items-center justify-center text-xs font-bold ${
                        conv.crmCustomer
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                          : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {getInitials(conv.name)}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {conv.name}
                        </p>
                        <span className="text-[10px] font-mono-tabular text-slate-400 dark:text-slate-500 shrink-0">
                          {formatTimeBR(conv.lastTimestamp)}
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {conv.lastDirection === 'outbound' ? 'Você: ' : ''}
                        {conv.lastMessage}
                      </p>

                      <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                        <span className={`font-semibold ${modeColor}`}>
                          {modeLabel}
                        </span>
                        {conv.crmCustomer && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular">
                              {conv.crmCustomer.ordersCount} ped. ·{' '}
                              {conv.crmCustomer.pointsBalance} pts
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* PANE 2: WHATSAPP HUMAN SUPPORT CHAT */}
        <section className="lg:col-span-5 flex flex-col min-h-[480px] lg:min-h-0 overflow-hidden">
          {!selectedPhone ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#efeae2]/50 dark:bg-[#0d1418] space-y-3">
              <div className="w-12 h-12 rounded-xl bg-white dark:bg-[#1f2c34] border border-slate-200 dark:border-slate-800 flex items-center justify-center">
                <MessageSquare
                  className="w-6 h-6 text-[#075E54] dark:text-emerald-400"
                  aria-hidden="true"
                />
              </div>
              <div className="max-w-sm space-y-1">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Central de Atendimento WhatsApp
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Selecione uma conversa à esquerda ou clique em{' '}
                  <strong>Nova</strong> para atender seus clientes com o histórico completo do CRM ao lado.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* WhatsApp Contact Header */}
              <div className="px-4 py-3 bg-[#075E54] dark:bg-[#1f2c34] text-white flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-white/15 shrink-0 flex items-center justify-center text-xs font-bold text-white">
                    {getInitials(
                      activeCrmCustomer?.name ||
                        activeConversation?.name ||
                        selectedPhone,
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h2 className="text-sm font-bold truncate">
                        {activeCrmCustomer?.name ||
                          activeConversation?.name ||
                          formatPhoneBR(selectedPhone)}
                      </h2>
                    </div>
                    <p className="text-[11px] text-emerald-100/90 truncate font-mono-tabular">
                      {formatPhoneBR(selectedPhone)} ·{' '}
                      <span className="font-sans">
                        {!evolution.autoReplyEnabled
                          ? 'IA desligada (atendimento humano)'
                          : activeIsHandoff
                            ? 'Atendimento humano (IA pausada)'
                            : `IA ativa (${assistantName})`}
                      </span>
                    </p>
                  </div>
                </div>

                {/* Per-Contact AI Toggle */}
                {evolution.autoReplyEnabled && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleToggleHandoff(selectedPhone)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      activeIsHandoff
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : 'bg-white/15 hover:bg-white/25 text-white'
                    }`}
                  >
                    {activeIsHandoff ? (
                      <>
                        <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reativar IA</span>
                      </>
                    ) : (
                      <>
                        <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Assumir Humano</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Opt-Out Warning Bar */}
              {activeIsOptOut && (
                <div className="px-4 py-2 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 flex items-center justify-between gap-2 text-xs text-red-900 dark:text-red-200 shrink-0">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Contato em opt-out (&ldquo;PARAR&rdquo;) — disparos automáticos bloqueados.
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleRemoveOptOut(selectedPhone)}
                    className="text-[11px] font-semibold underline hover:no-underline whitespace-nowrap shrink-0"
                  >
                    Remover bloqueio
                  </button>
                </div>
              )}

              {/* Chat Messages Area (Operator Perspective: Inbound Left, Outbound Right) */}
              <div
                ref={chatScrollRef}
                className="flex-1 overflow-y-auto p-4 bg-[#efeae2] dark:bg-[#0d1418] space-y-2.5"
              >
                {activeThread.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-center">
                    <div className="px-4 py-3 bg-white/95 dark:bg-[#202c33] rounded-xl text-xs text-slate-600 dark:text-slate-300 max-w-xs border border-black/5 dark:border-white/5">
                      Nenhuma mensagem trocada ainda com este contato. Escreva abaixo para enviar pelo WhatsApp.
                    </div>
                  </div>
                ) : (
                  activeThread.map((item) => {
                    const isOutbound = item.direction === 'outbound';
                    const senderLabel = !isOutbound
                      ? activeCrmCustomer?.name ||
                        item.customerName ||
                        formatPhoneBR(selectedPhone)
                      : item.event === 'MANUAL_SEND_TEXT'
                        ? 'Atendente (Você)'
                        : item.event === 'HUMAN_PHONE_REPLY'
                          ? 'Atendente (WhatsApp)'
                          : item.event === 'RECOVERY_MESSAGE'
                          ? 'Recuperação de Venda'
                          : item.event === 'POST_CLOSING_REVIEW'
                            ? 'Avaliação Pós-Fechamento'
                            : item.event === 'LOYALTY_REWARD_OFFER'
                              ? 'Oferta de Fidelidade'
                              : item.event === 'AUTO_REPLY_MENU_IMAGE'
                                ? `${assistantName} (IA · Imagem)`
                                : item.engine === 'openai' ||
                                    item.engine === 'assistente_local'
                                  ? `${assistantName} (IA)`
                                  : 'Aviso do Pedido';

                    return (
                      <div
                        key={item.id}
                        className={`flex flex-col ${
                          isOutbound ? 'items-end' : 'items-start'
                        }`}
                      >
                        <div
                          className={`max-w-[85%] px-3.5 py-2.5 rounded-xl text-xs leading-relaxed whitespace-pre-line shadow-xs ${
                            isOutbound
                              ? 'bg-[#d9fdd3] text-slate-900 dark:bg-[#005c4b] dark:text-slate-100'
                              : 'bg-white text-slate-900 dark:bg-[#202c33] dark:text-slate-100'
                          }`}
                        >
                          <p
                            className={`text-[10px] font-bold mb-1 ${
                              isOutbound
                                ? 'text-emerald-800 dark:text-emerald-200'
                                : 'text-brand-700 dark:text-brand-400'
                            }`}
                          >
                            {senderLabel}
                            {item.orderNumber
                              ? ` · Pedido #${item.orderNumber}`
                              : ''}
                          </p>

                          {item.message}

                          <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[10px] font-mono-tabular text-slate-500 dark:text-slate-300/75">
                            {isOutbound && item.status === 'erro' && (
                              <span className="font-sans font-semibold text-red-600 dark:text-red-300">
                                falha ·
                              </span>
                            )}
                            {isOutbound && item.status === 'simulada' && (
                              <span className="font-sans text-slate-500 dark:text-slate-300">
                                local ·
                              </span>
                            )}
                            <span>{formatTimeBR(item.timestamp)}</span>
                            {isOutbound && (
                              <CheckCheck
                                className={`w-3.5 h-3.5 ${
                                  item.status === 'erro'
                                    ? 'text-red-500'
                                    : 'text-sky-600 dark:text-sky-400'
                                }`}
                                aria-hidden="true"
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Quick Operator Shortcuts + Human Message Composer */}
              <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13151c] space-y-2.5 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleInsertPixMessage}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
                    >
                      <KeyRound className="w-3 h-3" aria-hidden="true" />
                      <span>Enviar Pix</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleInsertStoreInfo}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
                    >
                      <Clock className="w-3 h-3" aria-hidden="true" />
                      <span>Endereço/Horário</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleSendRecovery}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md whitespace-nowrap disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Recuperar Venda</span>
                    </button>
                  </div>

                  {activeAiResponding && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={pauseAiOnSend}
                        onChange={(e) => setPauseAiOnSend(e.target.checked)}
                        className="accent-brand-600 w-3.5 h-3.5"
                      />
                      <span>Pausar IA ao responder</span>
                    </label>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendHumanMessage();
                  }}
                  className="flex gap-2"
                >
                  <input
                    ref={composerInputRef}
                    value={composerText}
                    onChange={(e) => setComposerText(e.target.value)}
                    placeholder="Digite sua resposta no WhatsApp..."
                    className="flex-1 min-w-0 px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-brand-600"
                  />
                  <button
                    type="submit"
                    disabled={sendingMsg || !composerText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#075E54] hover:bg-[#064e46] dark:bg-emerald-700 dark:hover:bg-emerald-600 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {sendingMsg ? (
                      <RefreshCw
                        className="w-3.5 h-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>Enviar</span>
                  </button>
                </form>

                {evolution.connectionStatus !== 'conectado' && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 flex items-center justify-between gap-2">
                    <span>
                      WhatsApp desconectado — conecte o QR Code para entregar mensagens reais.
                    </span>
                    {onOpenSettings && (
                      <button
                        type="button"
                        onClick={() => onOpenSettings('whatsapp')}
                        className="font-semibold underline hover:no-underline whitespace-nowrap shrink-0"
                      >
                        Conectar agora
                      </button>
                    )}
                  </p>
                )}
              </div>
            </>
          )}
        </section>

        {/* PANE 3: INTEGRATED CRM SIDEBAR */}
        <aside className="lg:col-span-4 flex flex-col min-h-[380px] lg:min-h-0 overflow-y-auto bg-slate-50/50 dark:bg-[#101218]">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#13151c] flex items-center justify-between gap-2 shrink-0">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              CRM Integrado
            </h2>
            {activeCrmCustomer && !isEditingCrm && (
              <button
                type="button"
                onClick={() => setIsEditingCrm(true)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
              >
                <Edit3 className="w-3 h-3" aria-hidden="true" />
                <span>Editar</span>
              </button>
            )}
          </div>

          {!selectedPhone ? (
            <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Selecione uma conversa para visualizar e atualizar a ficha do cliente no CRM.
            </div>
          ) : activeCrmCustomer && !isEditingCrm ? (
            <div className="p-4 space-y-4">
              {/* Customer Identity */}
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {activeCrmCustomer.name}
                </h3>
                <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  <p className="flex items-center gap-1.5 font-mono-tabular">
                    <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    <span>{formatPhoneBR(activeCrmCustomer.phone)}</span>
                  </p>
                  <p className="flex items-start gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      {activeCrmCustomer.address
                        ? `${activeCrmCustomer.address}${
                            activeCrmCustomer.neighborhood
                              ? ` · ${activeCrmCustomer.neighborhood}`
                              : ''
                          }${
                            activeCrmCustomer.complement
                              ? ` (${activeCrmCustomer.complement})`
                              : ''
                          }`
                        : 'Endereço ainda não cadastrado'}
                    </span>
                  </p>
                </div>
              </div>

              {/* Primary CRM Actions */}
              <div className="flex flex-wrap gap-2">
                {onLaunchOrderForCustomer && (
                  <button
                    type="button"
                    onClick={() => onLaunchOrderForCustomer(activeCrmCustomer)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Lançar Pedido</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={busyAction === 'toggle_google_review'}
                  onClick={handleToggleGoogleReviewed}
                  title="Marcar ou desmarcar se o cliente já avaliou no Google"
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                    activeCrmCustomer.googleReviewed
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                      : 'bg-white dark:bg-[#13151c] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {activeCrmCustomer.googleReviewed ? (
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Star className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {activeCrmCustomer.googleReviewed
                      ? 'Avaliou Google'
                      : 'Marcar Google'}
                  </span>
                </button>
              </div>

              {/* Tabular KPI Strip (Flat, zero nested cards) */}
              <div className="grid grid-cols-3 divide-x divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800 py-3">
                <div className="pr-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Pedidos
                  </p>
                  <p className="mt-0.5 text-sm font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {activeCrmOrders.length || activeCrmCustomer.ordersCount}
                  </p>
                </div>
                <div className="px-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Total Gasto
                  </p>
                  <p className="mt-0.5 text-sm font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {formatCurrencyBRL(activeCrmCustomer.totalSpent)}
                  </p>
                </div>
                <div className="pl-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Fidelidade
                  </p>
                  <p className="mt-0.5 text-sm font-bold font-mono-tabular text-brand-600 dark:text-brand-400">
                    {activeCrmCustomer.pointsBalance} pts
                  </p>
                </div>
              </div>

              {/* Notes & Preferences */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Observações e Preferências
                  </h4>
                  <button
                    type="button"
                    onClick={() => setIsEditingCrm(true)}
                    className="text-[11px] font-medium text-brand-600 dark:text-brand-400 hover:underline"
                  >
                    {activeCrmCustomer.notes ? 'Alterar' : 'Adicionar'}
                  </button>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {activeCrmCustomer.notes ||
                    'Nenhuma preferência registrada (ex.: sem cebola, troco, ponto da carne).'}
                </p>
              </div>

              {/* Available Loyalty Rewards */}
              {activeRedeemableRewards.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Award className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    <span>Prêmios Disponíveis para Resgate</span>
                  </h4>
                  <div className="space-y-1.5">
                    {activeRedeemableRewards.slice(0, 3).map((reward) => (
                      <div
                        key={reward.id}
                        className="flex items-center justify-between gap-2 py-1.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {reward.title}
                          </p>
                          <p className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                            {reward.pointsCost} pts
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() =>
                            handleSendCrmRewardOffer(activeCrmCustomer, reward)
                          }
                          className="px-2.5 py-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-md whitespace-nowrap shrink-0"
                        >
                          Enviar oferta
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Recent Orders History */}
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Histórico de Pedidos
                  </h4>
                  {onOpenOrders && activeCrmOrders.length > 0 && (
                    <button
                      type="button"
                      onClick={onOpenOrders}
                      className="text-[11px] font-medium text-brand-600 dark:text-brand-400 hover:underline"
                    >
                      Ver painel
                    </button>
                  )}
                </div>

                {activeCrmOrders.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Nenhum pedido registrado ainda para este cliente.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                    {activeCrmOrders.slice(0, 5).map((order) => {
                      const statusMeta = ORDER_STATUS_META[order.status];
                      const itemsSummary = order.items
                        .map((i) => `${i.quantity}x ${i.name}`)
                        .join(', ');
                      return (
                        <div key={order.id} className="py-2 space-y-0.5">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                              #{order.orderNumber}
                            </span>
                            <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              {statusMeta?.label ?? order.status}
                            </span>
                            <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                              {formatCurrencyBRL(order.total)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {itemsSummary}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Create or Edit CRM Profile Form */
            <form onSubmit={handleSaveCrmProfile} className="p-4 space-y-3">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <UserPlus
                    className="w-4 h-4 text-brand-600 dark:text-brand-400"
                    aria-hidden="true"
                  />
                  <span>
                    {activeCrmCustomer
                      ? 'Editar Cliente no CRM'
                      : 'Cadastrar Contato no CRM'}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {activeCrmCustomer
                    ? 'Atualize endereço e preferências para agilizar os próximos pedidos.'
                    : `Salve ${formatPhoneBR(selectedPhone)} no CRM para acompanhar pedidos, endereço e pontos de fidelidade.`}
                </p>
              </div>

              <div>
                <label
                  htmlFor="crm-chat-name"
                  className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Nome do Cliente
                </label>
                <input
                  id="crm-chat-name"
                  required
                  value={crmFormName}
                  onChange={(e) => setCrmFormName(e.target.value)}
                  placeholder="Ex.: Mariana Silva"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="crm-chat-address"
                  className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Endereço
                </label>
                <input
                  id="crm-chat-address"
                  value={crmFormAddress}
                  onChange={(e) => setCrmFormAddress(e.target.value)}
                  placeholder="Rua, número"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="crm-chat-neighborhood"
                    className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Bairro
                  </label>
                  <input
                    id="crm-chat-neighborhood"
                    value={crmFormNeighborhood}
                    onChange={(e) => setCrmFormNeighborhood(e.target.value)}
                    placeholder="Ex.: Centro"
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="crm-chat-complement"
                    className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Complemento
                  </label>
                  <input
                    id="crm-chat-complement"
                    value={crmFormComplement}
                    onChange={(e) => setCrmFormComplement(e.target.value)}
                    placeholder="Apto / bloco"
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="crm-chat-notes"
                  className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Observações / Preferências
                </label>
                <textarea
                  id="crm-chat-notes"
                  rows={3}
                  value={crmFormNotes}
                  onChange={(e) => setCrmFormNotes(e.target.value)}
                  placeholder="Ex.: Sem cebola, prefere Pix, portaria lateral..."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                {activeCrmCustomer && (
                  <button
                    type="button"
                    onClick={() => setIsEditingCrm(false)}
                    className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  >
                    Cancelar
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingCrm}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {savingCrm
                      ? 'Salvando...'
                      : activeCrmCustomer
                        ? 'Salvar Alterações'
                        : 'Cadastrar no CRM'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </aside>
      </div>
    </div>
  );
}
