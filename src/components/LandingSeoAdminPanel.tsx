'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileCode2,
  Globe,
  Image as ImageIcon,
  MessageSquare,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { readAndCompressImage } from '@/lib/image-upload';
import type {
  LandingPageConfig,
  PlatformBrandingConfig,
  SaasLeadRecord,
  SaasLeadStatus,
} from '@/types/saas';

type LandingEditorSubTab = 'seo' | 'content' | 'leads';

interface LandingSeoAdminPanelProps {
  landing: LandingPageConfig;
  branding: PlatformBrandingConfig;
  leads: SaasLeadRecord[];
  busyActionId: string | null;
  onSaveLanding: (next: LandingPageConfig) => Promise<void>;
  onUpdateLeadStatus: (leadId: string, status: SaasLeadStatus) => Promise<void>;
  onDeleteLead: (leadId: string) => Promise<void>;
  onCopy: (id: string, text: string) => void;
  copiedId: string | null;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const LEAD_STATUS_LABELS: Record<SaasLeadStatus, string> = {
  new: 'Novo',
  contacted: 'Contatado',
  converted: 'Convertido',
  archived: 'Arquivado',
};

function formatDateBrTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function LandingSeoAdminPanel({
  landing,
  branding,
  leads,
  busyActionId,
  onSaveLanding,
  onUpdateLeadStatus,
  onDeleteLead,
  onCopy,
  copiedId,
  onNotify,
}: LandingSeoAdminPanelProps) {
  const [subTab, setSubTab] = useState<LandingEditorSubTab>('seo');
  const [form, setForm] = useState<LandingPageConfig>(landing);
  const [keywordsInput, setKeywordsInput] = useState<string>(
    (landing.seoKeywords ?? []).join(', '),
  );
  const [trustInput, setTrustInput] = useState<string>(
    (landing.heroTrustItems ?? []).join('\n'),
  );

  const heroImgRef = useRef<HTMLInputElement | null>(null);
  const secondaryImgRef = useRef<HTMLInputElement | null>(null);
  const ogImgRef = useRef<HTMLInputElement | null>(null);

  // Keep synced when parent refreshes after save
  React.useEffect(() => {
    setForm(landing);
    setKeywordsInput((landing.seoKeywords ?? []).join(', '));
    setTrustInput((landing.heroTrustItems ?? []).join('\n'));
  }, [landing]);

  const landingPublicUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/landing`
      : '/landing';

  const seoAudit = useMemo(() => {
    const titleLen = form.seoTitle.trim().length;
    const descLen = form.seoDescription.trim().length;
    const checks = [
      {
        id: 'title',
        label: `Título SEO ideal (30–60 caracteres · atual: ${titleLen})`,
        ok: titleLen >= 30 && titleLen <= 65,
      },
      {
        id: 'desc',
        label: `Meta descrição persuasiva (120–160 caracteres · atual: ${descLen})`,
        ok: descLen >= 110 && descLen <= 165,
      },
      {
        id: 'canonical',
        label: 'URL Canônica HTTPS configurada',
        ok: Boolean(form.canonicalBaseUrl?.trim().startsWith('https://')),
      },
      {
        id: 'favicon',
        label: 'Favicon crawlável ativo (/api/saas/favicon)',
        ok: true,
        detail: branding.faviconImage
          ? 'Ícone personalizado enviado'
          : 'Ícone vetorial automático com a cor da marca',
      },
      {
        id: 'og',
        label: 'Imagem OpenGraph & Twitter Card configurada',
        ok: Boolean((form.ogImage || form.heroImage)?.trim()),
      },
      {
        id: 'schema',
        label: `Dados Estruturados Schema.org (SoftwareApplication + Organization + ${form.faqs.length} FAQs)`,
        ok: form.faqs.length >= 3,
      },
      {
        id: 'robots',
        label: 'Indexação Google ativa (robots.txt + sitemap.xml dinâmico)',
        ok: form.robotsIndex,
      },
    ];
    const passed = checks.filter((c) => c.ok).length;
    return { checks, passed, total: checks.length };
  }, [form, branding.faviconImage]);

  const handleImageUpload = async (
    field: 'heroImage' | 'secondaryImage' | 'ogImage',
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await readAndCompressImage(file, {
        maxWidth: 1400,
        maxHeight: 900,
        quality: 0.85,
      });
      setForm((prev) => ({ ...prev, [field]: compressed }));
    } catch {
      onNotify('error', 'Não foi possível processar a imagem selecionada.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedKeywords = keywordsInput
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    const parsedTrust = trustInput
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    await onSaveLanding({
      ...form,
      seoKeywords: parsedKeywords,
      heroTrustItems: parsedTrust,
    });
  };

  const newLeadsCount = leads.filter((l) => l.status === 'new').length;
  const previewDomain = (
    form.canonicalBaseUrl ||
    `https://${branding.baseDomain || 'gastroo.com.br'}`
  ).replace(/^https?:\/\//, '');

  return (
    <div className="space-y-5">
      {/* Header Bar with Live Landing Link & Sub-navigation */}
      <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Landing Page Comercial & SEO Google
            </h2>
            <span className="text-xs font-mono-tabular text-emerald-700 dark:text-emerald-400 font-semibold">
              · {seoAudit.passed}/{seoAudit.total} critérios SEO ativos
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Personalize textos, imagens, FAQ, OpenGraph, Schema.org e captura de
            leads. Os pacotes de preço são sincronizados automaticamente com a aba
            Pacotes & Benefícios.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onCopy('landing-url', landingPublicUrl)}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            {copiedId === 'landing-url' ? 'Link copiado!' : 'Copiar /landing'}
          </button>
          <a
            href="/landing"
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <span>Visualizar Landing Page</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14151a] p-1">
          <button
            type="button"
            onClick={() => setSubTab('seo')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              subTab === 'seo'
                ? 'bg-brand-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            SEO Google & Social
          </button>
          <button
            type="button"
            onClick={() => setSubTab('content')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              subTab === 'content'
                ? 'bg-brand-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Conteúdo, Imagens & FAQ
          </button>
          <button
            type="button"
            onClick={() => setSubTab('leads')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              subTab === 'leads'
                ? 'bg-brand-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Leads Recebidos
            {leads.length > 0 && (
              <span className="font-mono-tabular opacity-90">
                ({newLeadsCount > 0 ? `${newLeadsCount} novo(s)` : leads.length})
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          <a
            href="/robots.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-brand-600 dark:hover:text-brand-400 inline-flex items-center gap-1"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            robots.txt
          </a>
          <span>·</span>
          <a
            href="/sitemap.xml"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-brand-600 dark:hover:text-brand-400 inline-flex items-center gap-1"
          >
            <Globe className="w-3.5 h-3.5" />
            sitemap.xml
          </a>
        </div>
      </div>

      {/* ================= SUB-TAB 1: SEO & GOOGLE ================= */}
      {subTab === 'seo' && (
        <form
          onSubmit={handleSubmit}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6"
        >
          <div className="lg:col-span-7 bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-white/5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Configurações de Ranqueamento Google (SEO Técnico)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Controla Title, Meta Description, Canonical, OpenGraph, Twitter
                  Card, Google Search Console e Schema.org JSON-LD.
                </p>
              </div>
            </div>

            {/* Serve on Base Domain Toggle */}
            <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.02] cursor-pointer">
              <input
                type="checkbox"
                checked={form.serveOnBaseDomain}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    serveOnBaseDomain: e.target.checked,
                  }))
                }
                className="mt-0.5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  Servir Landing Page na raiz do domínio principal (
                  {branding.baseDomain || 'gastroo.com.br'})
                </div>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                  Quando alguém acessar {branding.baseDomain || 'gastroo.com.br'}/
                  abre automaticamente a Landing Page comercial. Os domínios de
                  restaurantes cadastrados continuam funcionando normalmente.
                </p>
              </div>
            </label>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Título SEO (Title Tag — ideal 30 a 60 caracteres)
                </label>
                <span
                  className={`text-[11px] font-mono-tabular font-semibold ${
                    form.seoTitle.length >= 30 && form.seoTitle.length <= 60
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {form.seoTitle.length} / 60
                </span>
              </div>
              <input
                type="text"
                required
                maxLength={110}
                value={form.seoTitle}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, seoTitle: e.target.value }))
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                placeholder="Gastroo | Sistema para Restaurantes, Delivery e WhatsApp IA"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Meta Descrição (Meta Description — ideal 120 a 160 caracteres)
                </label>
                <span
                  className={`text-[11px] font-mono-tabular font-semibold ${
                    form.seoDescription.length >= 120 &&
                    form.seoDescription.length <= 160
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {form.seoDescription.length} / 160
                </span>
              </div>
              <textarea
                rows={3}
                required
                maxLength={240}
                value={form.seoDescription}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    seoDescription: e.target.value,
                  }))
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Palavras-chave Foco (separadas por vírgula)
              </label>
              <input
                type="text"
                value={keywordsInput}
                onChange={(e) => setKeywordsInput(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                placeholder="sistema para restaurantes, delivery próprio, cardápio digital whatsapp ia..."
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  URL Canônica Principal (HTTPS)
                </label>
                <input
                  type="url"
                  value={form.canonicalBaseUrl ?? ''}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      canonicalBaseUrl: e.target.value,
                    }))
                  }
                  placeholder="https://gastroo.com.br"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Token Google Search Console (opcional)
                </label>
                <input
                  type="text"
                  value={form.googleSiteVerification ?? ''}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      googleSiteVerification: e.target.value,
                    }))
                  }
                  placeholder="google-site-verification content..."
                  className="w-full px-3 py-2 text-sm font-mono-tabular rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>
            </div>

            {/* OpenGraph & Social Sharing */}
            <div className="pt-4 border-t border-slate-100 dark:border-white/5 space-y-4">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Compartilhamento Social (OpenGraph / WhatsApp / Twitter)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Título OpenGraph
                  </label>
                  <input
                    type="text"
                    value={form.ogTitle ?? ''}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, ogTitle: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Perfil X / Twitter (@handle)
                  </label>
                  <input
                    type="text"
                    value={form.twitterHandle ?? ''}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        twitterHandle: e.target.value,
                      }))
                    }
                    placeholder="@gastrooapp"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Descrição OpenGraph
                </label>
                <textarea
                  rows={2}
                  value={form.ogDescription ?? ''}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      ogDescription: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Imagem Social de Compartilhamento (1200×630 recomendado)
                </label>
                <div className="flex flex-col sm:flex-row gap-3 items-start">
                  <div className="w-36 aspect-[1200/630] rounded-lg overflow-hidden border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-[#0c0d11] shrink-0">
                    {form.ogImage ? (
                      <img
                        src={form.ogImage}
                        alt="OG preview"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-400">
                        <ImageIcon className="w-5 h-5" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 w-full space-y-2">
                    <div className="flex flex-wrap gap-2">
                      <input
                        ref={ogImgRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => void handleImageUpload('ogImage', e)}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => ogImgRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Enviar Imagem OG
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            ogImage: '/assets/landing/gastroo-hero.jpg',
                          }))
                        }
                        className="px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5"
                      >
                        Usar padrão Gastroo
                      </button>
                    </div>
                    <input
                      type="text"
                      value={
                        form.ogImage?.startsWith('data:')
                          ? ''
                          : form.ogImage ?? ''
                      }
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          ogImage: e.target.value || undefined,
                        }))
                      }
                      placeholder="/assets/landing/gastroo-hero.jpg ou https://..."
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                    <p className="text-[11px] text-slate-400">
                      Dica Google & WhatsApp: URLs públicas (HTTPS ou /assets/...)
                      são lidas diretamente pelos robôs de busca e redes sociais.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Organization Schema Info */}
            <div className="pt-4 border-t border-slate-100 dark:border-white/5 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Empresa (Schema.org)
                </label>
                <input
                  type="text"
                  value={form.organizationName ?? ''}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      organizationName: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Cidade / UF
                </label>
                <input
                  type="text"
                  value={form.organizationCity ?? ''}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      organizationCity: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Telefone Comercial
                </label>
                <input
                  type="text"
                  value={form.organizationPhone ?? ''}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      organizationPhone: e.target.value,
                    }))
                  }
                  placeholder="+55 11 99999-9999"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-2">
              <input
                type="checkbox"
                checked={form.robotsIndex}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, robotsIndex: e.target.checked }))
                }
                className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              <span>
                Permitir indexação no Google (<code>index, follow</code> e{' '}
                <code>sitemap.xml</code>)
              </span>
            </label>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={busyActionId === 'save-landing'}
                className="px-5 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold disabled:opacity-60"
              >
                {busyActionId === 'save-landing'
                  ? 'Salvando SEO...'
                  : 'Salvar Configurações SEO'}
              </button>
            </div>
          </div>

          {/* Right Column: Live Google SERP Preview + Technical SEO Checklist */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-5 space-y-4 sticky top-24">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Prévia nos Resultados do Google
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11] p-4 space-y-1.5">
                <div className="flex items-center gap-2.5">
                  <img
                    src={`/api/saas/favicon?v=${encodeURIComponent(branding.updatedAt || '1')}`}
                    alt="Favicon"
                    className="w-6 h-6 rounded-full object-contain border border-slate-200 dark:border-white/10 bg-white p-0.5"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100 leading-tight truncate">
                      {branding.platformName || 'Gastroo'}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      https://{previewDomain}
                      {form.serveOnBaseDomain ? '' : '/landing'}
                    </div>
                  </div>
                </div>
                <div className="text-base font-medium text-[#1a0dab] dark:text-[#8ab4f8] leading-snug line-clamp-2 pt-0.5">
                  {form.seoTitle || 'Título da página'}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-3">
                  {form.seoDescription || 'Descrição exibida no Google.'}
                </p>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-white/5 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Checklist Google First-Page
                  </span>
                  <span className="font-mono-tabular font-bold text-emerald-700 dark:text-emerald-400">
                    {seoAudit.passed}/{seoAudit.total}
                  </span>
                </div>
                <ul className="space-y-2">
                  {seoAudit.checks.map((check) => (
                    <li
                      key={check.id}
                      className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300"
                    >
                      {check.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div>{check.label}</div>
                        {check.detail && (
                          <div className="text-[11px] text-slate-400">
                            {check.detail}
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* ================= SUB-TAB 2: CONTENT, IMAGES & FAQ ================= */}
      {subTab === 'content' && (
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Hero Section Editor */}
          <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-6 space-y-5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              1. Dobra Principal (Hero) & Imagens
            </h3>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Título Principal (H1 único da página)
                  </label>
                  <input
                    type="text"
                    required
                    value={form.heroTitle}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        heroTitle: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Subtítulo de Proposta de Valor
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={form.heroSubtitle}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        heroSubtitle: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Botão Principal (CTA)
                    </label>
                    <input
                      type="text"
                      value={form.heroPrimaryCtaText}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          heroPrimaryCtaText: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Link do CTA Principal
                    </label>
                    <input
                      type="text"
                      value={form.heroPrimaryCtaUrl}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          heroPrimaryCtaUrl: e.target.value,
                        }))
                      }
                      placeholder="#demonstracao ou https://..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Botão Secundário
                    </label>
                    <input
                      type="text"
                      value={form.heroSecondaryCtaText}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          heroSecondaryCtaText: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Link Secundário
                    </label>
                    <input
                      type="text"
                      value={form.heroSecondaryCtaUrl}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          heroSecondaryCtaUrl: e.target.value,
                        }))
                      }
                      placeholder="#planos"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Destaques de Confiança no Hero (1 por linha)
                  </label>
                  <textarea
                    rows={3}
                    value={trustInput}
                    onChange={(e) => setTrustInput(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Imagem Principal do Hero (16:9)
                  </label>
                  <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-white/10 aspect-[16/9] bg-slate-100 dark:bg-[#0c0d11] mb-2">
                    <img
                      src={form.heroImage || '/assets/landing/gastroo-hero.jpg'}
                      alt="Hero"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={heroImgRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleImageUpload('heroImage', e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => heroImgRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Trocar Foto Hero
                    </button>
                    <input
                      type="text"
                      value={
                        form.heroImage?.startsWith('data:')
                          ? ''
                          : form.heroImage ?? ''
                      }
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          heroImage: e.target.value || undefined,
                        }))
                      }
                      placeholder="Ou cole URL HTTPS..."
                      className="flex-1 min-w-[160px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Imagem Secundária (Seção de Recursos)
                  </label>
                  <div className="flex items-center gap-3">
                    <div className="w-28 aspect-[4/3] rounded-lg overflow-hidden border border-slate-200 dark:border-white/10 shrink-0">
                      <img
                        src={
                          form.secondaryImage ||
                          '/assets/landing/gastroo-kitchen.jpg'
                        }
                        alt="Operação"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex-1 space-y-2">
                      <input
                        ref={secondaryImgRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) =>
                          void handleImageUpload('secondaryImage', e)
                        }
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => secondaryImgRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Trocar Foto Secundária
                      </button>
                      <input
                        type="text"
                        value={
                          form.secondaryImage?.startsWith('data:')
                            ? ''
                            : form.secondaryImage ?? ''
                        }
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            secondaryImage: e.target.value || undefined,
                          }))
                        }
                        placeholder="Ou cole URL HTTPS..."
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Features / Benefits Editor */}
          <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                2. Recursos & Diferenciais ({form.features.length})
              </h3>
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    features: [
                      ...prev.features,
                      {
                        id: `feat-${Date.now()}`,
                        title: 'Novo diferencial',
                        description: 'Descreva o benefício concreto para o restaurante.',
                        metricLabel: 'Incluso na plataforma',
                      },
                    ],
                  }))
                }
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/5 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Adicionar recurso
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={form.capabilitiesHeading}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    capabilitiesHeading: e.target.value,
                  }))
                }
                placeholder="Título da seção de recursos"
                className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
              />
              <input
                type="text"
                value={form.capabilitiesSubheading}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    capabilitiesSubheading: e.target.value,
                  }))
                }
                placeholder="Subtítulo da seção de recursos"
                className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {form.features.map((feat, idx) => (
                <div
                  key={feat.id}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono-tabular font-semibold text-brand-600">
                      #{String(idx + 1).padStart(2, '0')}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          features: prev.features.filter((f) => f.id !== feat.id),
                        }))
                      }
                      className="text-slate-400 hover:text-rose-600"
                      title="Remover"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={feat.title}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        features: prev.features.map((f) =>
                          f.id === feat.id ? { ...f, title: e.target.value } : f,
                        ),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-semibold rounded border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    placeholder="Título do recurso"
                  />
                  <textarea
                    rows={2}
                    value={feat.description}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        features: prev.features.map((f) =>
                          f.id === feat.id
                            ? { ...f, description: e.target.value }
                            : f,
                        ),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    placeholder="Descrição"
                  />
                  <input
                    type="text"
                    value={feat.metricLabel ?? ''}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        features: prev.features.map((f) =>
                          f.id === feat.id
                            ? { ...f, metricLabel: e.target.value }
                            : f,
                        ),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    placeholder="Destaque curto (ex.: 0% de comissão)"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* FAQ Editor (Rich Snippet Schema) */}
          <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  3. Perguntas Frequentes (Gera Rich Snippet FAQPage no Google)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Cada pergunta cadastrada aparece na Landing Page e é enviada
                  automaticamente em Schema.org JSON-LD para o Google.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    faqs: [
                      ...prev.faqs,
                      {
                        id: `faq-${Date.now()}`,
                        question: '',
                        answer: '',
                      },
                    ],
                  }))
                }
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/5 inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Adicionar FAQ
              </button>
            </div>

            <div className="space-y-3">
              {form.faqs.map((faq) => (
                <div
                  key={faq.id}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02] space-y-2"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={faq.question}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          faqs: prev.faqs.map((item) =>
                            item.id === faq.id
                              ? { ...item, question: e.target.value }
                              : item,
                          ),
                        }))
                      }
                      placeholder="Pergunta..."
                      className="flex-1 px-3 py-1.5 text-xs font-semibold rounded border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          faqs: prev.faqs.filter((item) => item.id !== faq.id),
                        }))
                      }
                      className="p-1.5 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={faq.answer}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        faqs: prev.faqs.map((item) =>
                          item.id === faq.id
                            ? { ...item, answer: e.target.value }
                            : item,
                        ),
                      }))
                    }
                    placeholder="Resposta objetiva..."
                    className="w-full px-3 py-1.5 text-xs rounded border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Final CTA, WhatsApp & Footer */}
          <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              4. Chamada Final, WhatsApp Comercial & Rodapé
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Título da Chamada Final
                </label>
                <input
                  type="text"
                  value={form.finalCtaTitle}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      finalCtaTitle: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Texto do Botão do Formulário
                </label>
                <input
                  type="text"
                  value={form.finalCtaButtonText}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      finalCtaButtonText: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Subtítulo da Chamada Final
              </label>
              <textarea
                rows={2}
                value={form.finalCtaSubtitle}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    finalCtaSubtitle: e.target.value,
                  }))
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  WhatsApp Comercial (DDD + Número)
                </label>
                <input
                  type="text"
                  value={form.whatsappCtaNumber ?? ''}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      whatsappCtaNumber: e.target.value,
                    }))
                  }
                  placeholder="5511999999999"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Mensagem Padrão WhatsApp
                </label>
                <input
                  type="text"
                  value={form.whatsappCtaMessage ?? ''}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      whatsappCtaMessage: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Texto Legal do Rodapé
                </label>
                <input
                  type="text"
                  value={form.footerLegalText ?? ''}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      footerLegalText: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11]"
                />
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={busyActionId === 'save-landing'}
                className="px-5 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold disabled:opacity-60"
              >
                {busyActionId === 'save-landing'
                  ? 'Publicando...'
                  : 'Salvar e Publicar Landing Page'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ================= SUB-TAB 3: INCOMING LEADS ================= */}
      {subTab === 'leads' && (
        <div className="bg-white dark:bg-[#14151a] border border-slate-200 dark:border-white/10 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Solicitações de Demonstração & Leads ({leads.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Restaurantes interessados que preencheram o formulário na Landing
                Page.
              </p>
            </div>
          </div>

          {leads.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Nenhum lead recebido ainda. Compartilhe sua página{' '}
              <code className="font-mono-tabular text-xs">/landing</code> para
              capturar novos restaurantes.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-white/[0.02] border-b border-slate-200 dark:border-white/10 text-slate-500 uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Restaurante / Contato</th>
                    <th className="px-4 py-3 font-semibold">Pacote & Volume</th>
                    <th className="px-4 py-3 font-semibold">Mensagem</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {leads.map((lead) => {
                    const digits = lead.whatsapp.replace(/\D/g, '');
                    const waLink =
                      digits.length >= 10
                        ? `https://wa.me/${digits.startsWith('55') ? digits : `55${digits}`}`
                        : null;
                    return (
                      <tr key={lead.id}>
                        <td className="px-4 py-3 align-top">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {lead.restaurantName}
                          </div>
                          <div className="text-slate-600 dark:text-slate-300">
                            {lead.name} · {lead.email}
                          </div>
                          <div className="text-slate-400 font-mono-tabular mt-0.5">
                            {lead.whatsapp} · {formatDateBrTime(lead.createdAt)}
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="font-medium text-slate-800 dark:text-slate-200">
                            {lead.interestedPlan || '—'}
                          </div>
                          <div className="text-slate-500">
                            {lead.monthlyOrdersRange || ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top max-w-xs text-slate-600 dark:text-slate-300">
                          {lead.message || '—'}
                        </td>
                        <td className="px-4 py-3 align-top">
                          <select
                            value={lead.status}
                            disabled={busyActionId === `lead-${lead.id}`}
                            onChange={(e) =>
                              void onUpdateLeadStatus(
                                lead.id,
                                e.target.value as SaasLeadStatus,
                              )
                            }
                            className="px-2 py-1 rounded border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c0d11] text-xs font-medium"
                          >
                            {(Object.keys(LEAD_STATUS_LABELS) as SaasLeadStatus[]).map(
                              (st) => (
                                <option key={st} value={st}>
                                  {LEAD_STATUS_LABELS[st]}
                                </option>
                              ),
                            )}
                          </select>
                        </td>
                        <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {waLink && (
                              <a
                                href={waLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2.5 py-1 rounded border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 font-semibold"
                              >
                                WhatsApp
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => void onDeleteLead(lead.id)}
                              className="p-1 text-slate-400 hover:text-rose-600"
                              title="Excluir lead"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
