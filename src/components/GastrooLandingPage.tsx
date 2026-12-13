'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Menu,
  MessageCircle,
  X,
} from 'lucide-react';
import type {
  LandingPageConfig,
  PlatformBrandingConfig,
  SaasPlan,
} from '@/types/saas';

interface GastrooLandingPageProps {
  landing: LandingPageConfig;
  branding: PlatformBrandingConfig;
  plans: SaasPlan[];
  sourcePath?: string;
}

function formatBrl(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value || 0);
}

function buildWhatsappHref(phone?: string, text?: string): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  const full = digits.startsWith('55') ? digits : `55${digits}`;
  const query = text ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${full}${query}`;
}

export function GastrooLandingPage({
  landing,
  branding,
  plans,
  sourcePath = '/landing',
}: GastrooLandingPageProps) {
  const activePlans = useMemo(
    () =>
      plans
        .filter((p) => p.active)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [plans],
  );

  const hasYearlyPricing = useMemo(
    () => activePlans.some((p) => typeof p.priceYearly === 'number' && p.priceYearly > 0),
    [activePlans],
  );

  const [billingMode, setBillingMode] = useState<'monthly' | 'yearly'>('monthly');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [openFaqId, setOpenFaqId] = useState<string | null>(
    landing.faqs[0]?.id ?? null,
  );

  // Lead Capture Form State
  const [leadForm, setLeadForm] = useState({
    name: '',
    restaurantName: '',
    email: '',
    whatsapp: '',
    interestedPlan:
      activePlans.find((p) => p.highlighted)?.name ?? activePlans[0]?.name ?? '',
    monthlyOrdersRange: 'Até 500 pedidos/mês',
    message: '',
    website: '', // honeypot
  });
  const [submittingLead, setSubmittingLead] = useState(false);
  const [leadFeedback, setLeadFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const whatsappHref = buildWhatsappHref(
    landing.whatsappCtaNumber || branding.supportWhatsapp,
    landing.whatsappCtaMessage ||
      `Olá! Quero conhecer o ${branding.platformName} para o meu restaurante.`,
  );

  const heroImageSrc =
    landing.heroImage?.trim() || '/assets/landing/gastroo-hero.jpg';
  const secondaryImageSrc =
    landing.secondaryImage?.trim() || '/assets/landing/gastroo-kitchen.jpg';

  const selectPlanAndScroll = (planName: string) => {
    setLeadForm((prev) => ({ ...prev, interestedPlan: planName }));
    const el = document.getElementById('demonstracao');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleLeadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLeadFeedback(null);

    if (leadForm.name.trim().length < 2) {
      setLeadFeedback({ type: 'error', text: 'Informe seu nome completo.' });
      return;
    }
    if (leadForm.restaurantName.trim().length < 2) {
      setLeadFeedback({
        type: 'error',
        text: 'Informe o nome do seu restaurante.',
      });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leadForm.email.trim())) {
      setLeadFeedback({ type: 'error', text: 'Informe um e-mail válido.' });
      return;
    }
    if (leadForm.whatsapp.replace(/\D/g, '').length < 10) {
      setLeadFeedback({
        type: 'error',
        text: 'Informe um WhatsApp válido com DDD.',
      });
      return;
    }

    setSubmittingLead(true);
    try {
      const res = await fetch('/api/saas/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...leadForm,
          sourcePath,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
      };
      if (!res.ok || !data.ok) {
        setLeadFeedback({
          type: 'error',
          text:
            data.error ||
            'Não foi possível enviar sua solicitação. Tente novamente.',
        });
        return;
      }
      setLeadFeedback({
        type: 'success',
        text:
          data.message ||
          'Recebemos seus dados! Nossa equipe entrará em contato em breve.',
      });
      setLeadForm((prev) => ({
        ...prev,
        name: '',
        restaurantName: '',
        email: '',
        whatsapp: '',
        message: '',
      }));
    } catch {
      setLeadFeedback({
        type: 'error',
        text: 'Erro de conexão. Tente novamente ou chame no WhatsApp.',
      });
    } finally {
      setSubmittingLead(false);
    }
  };

  const primaryCtaIsExternal =
    landing.heroPrimaryCtaUrl.startsWith('http://') ||
    landing.heroPrimaryCtaUrl.startsWith('https://');

  return (
    <div className="min-h-screen bg-[#faf9f7] text-slate-900 dark:bg-[#0c0d11] dark:text-slate-100 selection:bg-brand-600 selection:text-white">
      {/* ================= 3-ZONE TOP BAR ================= */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 dark:border-white/10 bg-[#faf9f7]/90 dark:bg-[#0c0d11]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Clean Brand Wordmark Only */}
          <a
            href="#inicio"
            className="flex items-center gap-2.5 shrink-0 focus:outline-none"
          >
            {branding.logoImage ? (
              <img
                src={branding.logoImage}
                alt={branding.platformName}
                className="w-8 h-8 rounded-lg object-contain"
              />
            ) : (
              <span className="w-8 h-8 rounded-lg bg-brand-600 text-white font-extrabold text-sm flex items-center justify-center">
                {(branding.platformName || 'G').slice(0, 1).toUpperCase()}
              </span>
            )}
            <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
              {branding.platformName || 'Gastroo'}
            </span>
          </a>

          {/* Zone 2: Single-Line Navigation */}
          <nav
            aria-label="Navegação principal"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <a
              href="#recursos"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
            >
              Recursos
            </a>
            <a
              href="#planos"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
            >
              Planos
            </a>
            <a
              href="#depoimentos"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
            >
              Depoimentos
            </a>
            <a
              href="#faq"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
            >
              Perguntas Frequentes
            </a>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center gap-3 shrink-0">
            <a
              href={landing.heroPrimaryCtaUrl}
              target={primaryCtaIsExternal ? '_blank' : undefined}
              rel={primaryCtaIsExternal ? 'noopener noreferrer' : undefined}
              className="hidden sm:inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <span>{landing.heroPrimaryCtaText}</span>
              <ArrowRight className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label="Abrir menu"
              className="md:hidden p-2 rounded-lg border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200"
            >
              {mobileNavOpen ? (
                <X className="w-5 h-5" />
              ) : (
                <Menu className="w-5 h-5" />
              )}
            </button>
          </div>
        </div>

        {mobileNavOpen && (
          <div className="md:hidden border-t border-slate-200 dark:border-white/10 bg-white dark:bg-[#111217] px-4 py-4 space-y-3">
            <div className="flex flex-col space-y-2.5 text-sm font-medium text-slate-700 dark:text-slate-200">
              <a
                href="#recursos"
                onClick={() => setMobileNavOpen(false)}
                className="py-1"
              >
                Recursos
              </a>
              <a
                href="#planos"
                onClick={() => setMobileNavOpen(false)}
                className="py-1"
              >
                Planos
              </a>
              <a
                href="#depoimentos"
                onClick={() => setMobileNavOpen(false)}
                className="py-1"
              >
                Depoimentos
              </a>
              <a
                href="#faq"
                onClick={() => setMobileNavOpen(false)}
                className="py-1"
              >
                Perguntas Frequentes
              </a>
            </div>
            <a
              href={landing.heroPrimaryCtaUrl}
              onClick={() => setMobileNavOpen(false)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold"
            >
              <span>{landing.heroPrimaryCtaText}</span>
              <ArrowRight className="w-4 h-4" />
            </a>
          </div>
        )}
      </header>

      <main id="inicio">
        {/* ================= HERO SECTION ================= */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-700 dark:text-brand-400">
                {branding.tagline || 'Plataforma para Restaurantes & Delivery'}
              </p>

              <h1 className="text-[clamp(2.25rem,4vw,3.5rem)] leading-[1.08] font-extrabold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
                {landing.heroTitle}
              </h1>

              <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                {landing.heroSubtitle}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={landing.heroPrimaryCtaUrl}
                  target={primaryCtaIsExternal ? '_blank' : undefined}
                  rel={primaryCtaIsExternal ? 'noopener noreferrer' : undefined}
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm sm:text-base font-semibold transition-colors"
                >
                  <span>{landing.heroPrimaryCtaText}</span>
                  <ArrowRight className="w-4 h-4" />
                </a>
                <a
                  href={landing.heroSecondaryCtaUrl}
                  className="inline-flex items-center gap-2 px-5 py-3.5 rounded-lg border border-slate-300 dark:border-white/15 text-slate-800 dark:text-slate-200 hover:bg-white dark:hover:bg-white/5 text-sm sm:text-base font-semibold transition-colors"
                >
                  {landing.heroSecondaryCtaText}
                </a>
              </div>

              {landing.heroTrustItems.length > 0 && (
                <ul className="pt-3 space-y-2 border-t border-slate-200/80 dark:border-white/10">
                  {landing.heroTrustItems.map((item, idx) => (
                    <li
                      key={`${item}-${idx}`}
                      className="flex items-start gap-2.5 text-sm text-slate-600 dark:text-slate-300"
                    >
                      <Check className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="lg:col-span-6">
              <div className="relative rounded-2xl overflow-hidden border border-slate-200/90 dark:border-white/10 bg-slate-900 aspect-[16/10] lg:aspect-[16/11]">
                <img
                  src={heroImageSrc}
                  alt={`${branding.platformName} — gestão de pedidos e salão em tempo real`}
                  className="w-full h-full object-cover"
                  loading="eager"
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Operação integrada · Salão, Delivery, WhatsApp IA e Comanda 80mm
                </span>
                <span className="font-mono-tabular">
                  {branding.baseDomain || 'gastroo.com.br'}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* ================= QUANTIFIED METRICS STRIP ================= */}
        {landing.metrics.length > 0 && (
          <section
            aria-label="Indicadores operacionais"
            className="border-y border-slate-200 dark:border-white/10 bg-white dark:bg-[#111217]"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-0 lg:divide-x lg:divide-slate-200 dark:lg:divide-white/10">
                {landing.metrics.map((metric) => (
                  <div
                    key={metric.id}
                    className="lg:px-8 first:lg:pl-0 last:lg:pr-0"
                  >
                    <div className="text-3xl sm:text-4xl font-extrabold font-mono-tabular tracking-tight text-slate-900 dark:text-white">
                      {metric.value}
                    </div>
                    <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-snug">
                      {metric.label}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* ================= CAPABILITIES / ASYMMETRIC BENTO ================= */}
        <section
          id="recursos"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28 space-y-12"
        >
          <div className="max-w-3xl space-y-4">
            <h2 className="text-[clamp(1.75rem,3vw,2.65rem)] leading-[1.12] font-extrabold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
              {landing.capabilitiesHeading}
            </h2>
            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
              {landing.capabilitiesSubheading}
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Editorial Kitchen Visual Card */}
            <article className="lg:col-span-5 rounded-2xl overflow-hidden border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14151a] flex flex-col">
              <div className="aspect-[4/3] w-full overflow-hidden bg-slate-900">
                <img
                  src={secondaryImageSrc}
                  alt="Expedição de cozinha organizada com pedidos sincronizados"
                  className="w-full h-full object-cover"
                  loading="lazy"
                />
              </div>
              <div className="p-6 flex-1 flex flex-col justify-between gap-4">
                <div>
                  <div className="text-xs font-mono-tabular font-semibold text-brand-700 dark:text-brand-400">
                    01. Fluxo de ponta a ponta
                  </div>
                  <h3 className="mt-2 text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {landing.features[0]?.title ||
                      'WhatsApp com IA que atende e fecha pedidos'}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {landing.features[0]?.description}
                  </p>
                </div>
                {landing.features[0]?.metricLabel && (
                  <div className="pt-4 border-t border-slate-100 dark:border-white/5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {landing.features[0].metricLabel}
                  </div>
                )}
              </div>
            </article>

            {/* Asymmetric Capabilities Stack */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-5">
              {landing.features.slice(1).map((feat, idx) => {
                const numberStr = String(idx + 2).padStart(2, '0');
                const isWide =
                  landing.features.slice(1).length % 2 === 1 &&
                  idx === landing.features.slice(1).length - 1;
                return (
                  <article
                    key={feat.id}
                    className={`rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14151a] p-6 flex flex-col justify-between gap-4 ${
                      isWide ? 'sm:col-span-2' : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono-tabular font-semibold text-brand-700 dark:text-brand-400">
                          {numberStr}.
                        </span>
                        {feat.metricLabel && (
                          <span className="text-slate-500 dark:text-slate-400 font-medium">
                            {feat.metricLabel}
                          </span>
                        )}
                      </div>
                      <h3 className="mt-3 text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                        {feat.title}
                      </h3>
                      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {feat.description}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* ================= LIVE SAAS PRICING / PACKAGES ================= */}
        <section
          id="planos"
          className="border-y border-slate-200 dark:border-white/10 bg-white dark:bg-[#111217] py-20 lg:py-28"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-3">
                <h2 className="text-[clamp(1.75rem,3vw,2.65rem)] leading-[1.12] font-extrabold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
                  {landing.pricingHeading}
                </h2>
                <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {landing.pricingSubheading}
                </p>
              </div>

              {hasYearlyPricing && (
                <div
                  role="group"
                  aria-label="Ciclo de cobrança"
                  className="inline-flex items-center rounded-lg border border-slate-200 dark:border-white/10 bg-[#faf9f7] dark:bg-[#0c0d11] p-1 self-start"
                >
                  <button
                    type="button"
                    onClick={() => setBillingMode('monthly')}
                    className={`px-4 py-2 rounded-md text-xs font-semibold transition-colors ${
                      billingMode === 'monthly'
                        ? 'bg-white dark:bg-[#1a1c23] text-slate-900 dark:text-white border border-slate-200 dark:border-white/10'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Mensal
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillingMode('yearly')}
                    className={`px-4 py-2 rounded-md text-xs font-semibold transition-colors ${
                      billingMode === 'yearly'
                        ? 'bg-white dark:bg-[#1a1c23] text-slate-900 dark:text-white border border-slate-200 dark:border-white/10'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Anual (2 meses grátis)
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {activePlans.map((plan) => {
                const yearlyMonthlyEquiv =
                  plan.priceYearly && plan.priceYearly > 0
                    ? plan.priceYearly / 12
                    : plan.priceMonthly;
                const displayPrice =
                  billingMode === 'yearly' && plan.priceYearly
                    ? yearlyMonthlyEquiv
                    : plan.priceMonthly;

                return (
                  <article
                    key={plan.id}
                    className={`rounded-2xl p-7 flex flex-col justify-between border transition-colors ${
                      plan.highlighted
                        ? 'border-brand-600 bg-[#faf9f7] dark:bg-[#161820] ring-1 ring-brand-600/30'
                        : 'border-slate-200 dark:border-white/10 bg-[#faf9f7] dark:bg-[#14151a]'
                    }`}
                  >
                    <div className="space-y-5">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                            {plan.name}
                          </h3>
                          {plan.highlighted && (
                            <span className="text-xs font-bold uppercase tracking-wider text-brand-700 dark:text-brand-400">
                              Mais escolhido
                            </span>
                          )}
                        </div>
                        {plan.audience && (
                          <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                            {plan.audience}
                          </p>
                        )}
                      </div>

                      <div className="pb-5 border-b border-slate-200/80 dark:border-white/10">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-4xl font-extrabold font-mono-tabular tracking-tight text-slate-900 dark:text-white">
                            {formatBrl(displayPrice)}
                          </span>
                          <span className="text-sm text-slate-500 dark:text-slate-400">
                            /mês
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                          {billingMode === 'yearly' && plan.priceYearly
                            ? `Cobrança anual de ${formatBrl(plan.priceYearly)}`
                            : 'Cobrança recorrente sem fidelidade'}
                          {plan.trialDays > 0
                            ? ` · ${plan.trialDays} dias de teste`
                            : ''}
                        </p>
                      </div>

                      {plan.description && (
                        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                          {plan.description}
                        </p>
                      )}

                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {plan.allowedModules.length} módulos ·{' '}
                        {plan.limits.maxUsers === null
                          ? 'Usuários ilimitados'
                          : `Até ${plan.limits.maxUsers} usuários`}{' '}
                        ·{' '}
                        {plan.limits.maxMonthlyOrders === null
                          ? 'Pedidos ilimitados'
                          : `${plan.limits.maxMonthlyOrders} pedidos/mês`}
                      </div>

                      <ul className="space-y-2.5 pt-1">
                        {plan.highlights.map((item, idx) => (
                          <li
                            key={`${plan.id}-h-${idx}`}
                            className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200"
                          >
                            <Check className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="pt-7">
                      <button
                        type="button"
                        onClick={() => selectPlanAndScroll(plan.name)}
                        className={`w-full py-3 px-4 rounded-lg text-sm font-semibold transition-colors flex items-center justify-center gap-2 ${
                          plan.highlighted
                            ? 'bg-brand-600 hover:bg-brand-700 text-white'
                            : 'bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900'
                        }`}
                      >
                        <span>Escolher {plan.name}</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* ================= PROOF / TESTIMONIALS ================= */}
        {landing.testimonials.length > 0 && (
          <section
            id="depoimentos"
            className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28 space-y-12"
          >
            <div className="max-w-2xl space-y-3">
              <h2 className="text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.14] font-extrabold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
                {landing.testimonialsHeading}
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {landing.testimonials.map((t) => (
                <article
                  key={t.id}
                  className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14151a] p-6 flex flex-col justify-between gap-6"
                >
                  <div className="space-y-4">
                    {t.resultMetric && (
                      <div className="text-sm font-bold font-mono-tabular text-brand-700 dark:text-brand-400">
                        {t.resultMetric}
                      </div>
                    )}
                    <blockquote className="text-sm sm:text-[15px] text-slate-700 dark:text-slate-200 leading-relaxed">
                      “{t.quote}”
                    </blockquote>
                  </div>

                  <footer className="pt-4 border-t border-slate-100 dark:border-white/5">
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {t.authorName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {t.authorRole} · {t.restaurantName}
                      {t.city ? ` · ${t.city}` : ''}
                    </div>
                  </footer>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* ================= FAQ ACCORDION (LINKED TO FAQ SCHEMA) ================= */}
        {landing.faqs.length > 0 && (
          <section
            id="faq"
            className="border-t border-slate-200 dark:border-white/10 bg-white dark:bg-[#111217] py-20 lg:py-24"
          >
            <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
              <div className="space-y-2">
                <h2 className="text-[clamp(1.75rem,3vw,2.4rem)] leading-[1.15] font-extrabold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
                  {landing.faqHeading}
                </h2>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-white/10 border-y border-slate-200 dark:border-white/10">
                {landing.faqs.map((faq) => {
                  const isOpen = openFaqId === faq.id;
                  return (
                    <div key={faq.id} className="py-5">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                        className="w-full flex items-center justify-between gap-4 text-left"
                      >
                        <h3 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                          {faq.question}
                        </h3>
                        <ChevronDown
                          className={`w-5 h-5 text-slate-400 shrink-0 transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="mt-3 text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed pr-8">
                          {faq.answer}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* ================= CONVERSION / LEAD CAPTURE SECTION ================= */}
        <section
          id="demonstracao"
          className="border-t border-slate-200 dark:border-white/10 py-20 lg:py-28"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#14151a] p-6 sm:p-10 lg:p-12 grid grid-cols-1 lg:grid-cols-12 gap-10">
              <div className="lg:col-span-5 flex flex-col justify-between gap-8">
                <div className="space-y-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-700 dark:text-brand-400">
                    Comece hoje mesmo
                  </p>
                  <h2 className="text-[clamp(1.75rem,3vw,2.45rem)] leading-[1.12] font-extrabold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
                    {landing.finalCtaTitle}
                  </h2>
                  <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                    {landing.finalCtaSubtitle}
                  </p>
                </div>

                <div className="space-y-4 pt-6 border-t border-slate-100 dark:border-white/5">
                  {whatsappHref && (
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>Preferir atendimento direto no WhatsApp</span>
                    </a>
                  )}
                  <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
                    {branding.supportEmail && (
                      <div>Comercial & suporte: {branding.supportEmail}</div>
                    )}
                    {landing.organizationCity && (
                      <div>{landing.organizationCity}</div>
                    )}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7">
                <form onSubmit={handleLeadSubmit} className="space-y-4" noValidate>
                  {/* Honeypot anti-spam field */}
                  <input
                    type="text"
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    value={leadForm.website}
                    onChange={(e) =>
                      setLeadForm((prev) => ({
                        ...prev,
                        website: e.target.value,
                      }))
                    }
                    className="hidden"
                    aria-hidden="true"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="lead-name"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Seu nome *
                      </label>
                      <input
                        id="lead-name"
                        type="text"
                        required
                        value={leadForm.name}
                        onChange={(e) =>
                          setLeadForm((prev) => ({
                            ...prev,
                            name: e.target.value,
                          }))
                        }
                        placeholder="Ex.: Carlos Eduardo"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-[#faf9f7] dark:bg-[#0c0d11] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="lead-restaurant"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Nome do restaurante *
                      </label>
                      <input
                        id="lead-restaurant"
                        type="text"
                        required
                        value={leadForm.restaurantName}
                        onChange={(e) =>
                          setLeadForm((prev) => ({
                            ...prev,
                            restaurantName: e.target.value,
                          }))
                        }
                        placeholder="Ex.: Cantina da Villa"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-[#faf9f7] dark:bg-[#0c0d11] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="lead-email"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        E-mail profissional *
                      </label>
                      <input
                        id="lead-email"
                        type="email"
                        required
                        value={leadForm.email}
                        onChange={(e) =>
                          setLeadForm((prev) => ({
                            ...prev,
                            email: e.target.value,
                          }))
                        }
                        placeholder="contato@seurestaurante.com.br"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-[#faf9f7] dark:bg-[#0c0d11] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="lead-whatsapp"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        WhatsApp com DDD *
                      </label>
                      <input
                        id="lead-whatsapp"
                        type="tel"
                        required
                        value={leadForm.whatsapp}
                        onChange={(e) =>
                          setLeadForm((prev) => ({
                            ...prev,
                            whatsapp: e.target.value,
                          }))
                        }
                        placeholder="(11) 99999-9999"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-[#faf9f7] dark:bg-[#0c0d11] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="lead-plan"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Pacote de interesse
                      </label>
                      <select
                        id="lead-plan"
                        value={leadForm.interestedPlan}
                        onChange={(e) =>
                          setLeadForm((prev) => ({
                            ...prev,
                            interestedPlan: e.target.value,
                          }))
                        }
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-[#faf9f7] dark:bg-[#0c0d11] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                      >
                        {activePlans.map((p) => (
                          <option key={p.id} value={p.name}>
                            {p.name} — {formatBrl(p.priceMonthly)}/mês
                          </option>
                        ))}
                        <option value="Plano sob medida / Rede">
                          Rede / Multi-unidades sob medida
                        </option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="lead-volume"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Volume mensal estimado
                      </label>
                      <select
                        id="lead-volume"
                        value={leadForm.monthlyOrdersRange}
                        onChange={(e) =>
                          setLeadForm((prev) => ({
                            ...prev,
                            monthlyOrdersRange: e.target.value,
                          }))
                        }
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-[#faf9f7] dark:bg-[#0c0d11] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                      >
                        <option value="Até 500 pedidos/mês">
                          Até 500 pedidos/mês
                        </option>
                        <option value="500 a 1.500 pedidos/mês">
                          500 a 1.500 pedidos/mês
                        </option>
                        <option value="1.500 a 4.000 pedidos/mês">
                          1.500 a 4.000 pedidos/mês
                        </option>
                        <option value="Acima de 4.000 pedidos/mês">
                          Acima de 4.000 pedidos/mês
                        </option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="lead-message"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Conte brevemente sobre sua operação (opcional)
                    </label>
                    <textarea
                      id="lead-message"
                      rows={3}
                      value={leadForm.message}
                      onChange={(e) =>
                        setLeadForm((prev) => ({
                          ...prev,
                          message: e.target.value,
                        }))
                      }
                      placeholder="Ex.: Temos delivery próprio e salão com 15 mesas, queremos automatizar pedidos no WhatsApp."
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-white/10 bg-[#faf9f7] dark:bg-[#0c0d11] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-600"
                    />
                  </div>

                  {leadFeedback && (
                    <div
                      role="status"
                      className={`p-3.5 rounded-lg border text-sm flex items-start gap-2.5 ${
                        leadFeedback.type === 'success'
                          ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                          : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/20 text-rose-800 dark:text-rose-200'
                      }`}
                    >
                      {leadFeedback.type === 'success' && (
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <span>{leadFeedback.text}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submittingLead}
                    className="w-full sm:w-auto px-6 py-3.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-2"
                  >
                    <span>
                      {submittingLead
                        ? 'Enviando solicitação...'
                        : landing.finalCtaButtonText}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* ================= QUIET FOOTER ================= */}
      <footer className="border-t border-slate-200 dark:border-white/10 bg-white dark:bg-[#111217]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              {branding.logoImage ? (
                <img
                  src={branding.logoImage}
                  alt={branding.platformName}
                  className="w-6 h-6 rounded object-contain"
                />
              ) : (
                <span className="w-6 h-6 rounded bg-brand-600 text-white font-bold text-xs flex items-center justify-center">
                  {(branding.platformName || 'G').slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="font-bold text-slate-900 dark:text-white">
                {branding.platformName || 'Gastroo'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              © {new Date().getFullYear()}{' '}
              {landing.footerLegalText ||
                `${branding.platformName || 'Gastroo'}. Todos os direitos reservados.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-slate-600 dark:text-slate-400">
            <a
              href="#recursos"
              className="hover:text-slate-900 dark:hover:text-white"
            >
              Recursos
            </a>
            <a
              href="#planos"
              className="hover:text-slate-900 dark:hover:text-white"
            >
              Planos
            </a>
            <a
              href="#faq"
              className="hover:text-slate-900 dark:hover:text-white"
            >
              FAQ
            </a>
            <Link
              href="/admin"
              className="hover:text-brand-600 dark:hover:text-brand-400"
            >
              Admin Geral
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
