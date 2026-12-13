'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  buildAuthHeaders,
  getActiveTenantSlug,
  setMemoryAuthToken,
} from '@/lib/auth-client';
import { usePlatformBranding } from '@/components/PlatformBrandingProvider';
import { resolveClientCustomerMenuUrl } from '@/lib/domain-routing';
import {
  getHomeRouteLabel,
  ROLE_DEFINITIONS,
  SYSTEM_ROLES,
} from '@/lib/rbac';
import type { AuthSessionResponse } from '@/types/auth';

interface PanelLoginScreenProps {
  storeName: string;
  logoImage?: string;
  setupRequired: boolean;
  contextTitle?: string;
  contextSubtitle?: string;
  onAuthenticated: (session: AuthSessionResponse) => void;
}

export function PanelLoginScreen({
  storeName,
  logoImage,
  setupRequired,
  contextTitle,
  contextSubtitle,
  onAuthenticated,
}: PanelLoginScreenProps) {
  const { branding } = usePlatformBranding();
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState(
    setupRequired ? 'admin@restaurante.com.br' : '',
  );
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuHref, setMenuHref] = useState('/cardapio');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const slug = getActiveTenantSlug();
      if (slug && slug !== 'default') {
        setMenuHref(`/t/${slug}/cardapio`);
      } else {
        setMenuHref(
          resolveClientCustomerMenuUrl(window.location.origin, {
            platformBaseDomain: branding.baseDomain,
          }),
        );
      }
    }
  }, [branding.baseDomain]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (setupRequired) {
      if (name.trim().length < 2) {
        setError('Informe o nome do administrador (mínimo 2 caracteres).');
        return;
      }
      if (identifier.trim().length < 3) {
        setError('Informe um e-mail ou usuário de acesso válido.');
        return;
      }
      if (password.length < 6) {
        setError('A senha deve ter no mínimo 6 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setError('As senhas digitadas não conferem.');
        return;
      }
    } else if (!identifier.trim() || !password) {
      setError('Informe seu e-mail/usuário e sua senha.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = setupRequired ? '/api/auth/setup' : '/api/auth/login';
      const payload = setupRequired
        ? {
            name: name.trim(),
            email: identifier.trim(),
            password,
          }
        : {
            identifier: identifier.trim(),
            password,
          };

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: buildAuthHeaders({
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as AuthSessionResponse & {
        ok?: boolean;
        error?: string;
      };

      if (!res.ok || !data.authenticated || !data.user) {
        setError(
          data.error ||
            (setupRequired
              ? 'Não foi possível concluir o cadastro do administrador.'
              : 'Credenciais inválidas. Verifique usuário e senha.'),
        );
        return;
      }

      if (data.token) {
        setMemoryAuthToken(data.token);
      }
      onAuthenticated(data);
    } catch {
      setError('Falha de conexão com o servidor. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f7f9] dark:bg-[#0c0d11] text-slate-900 dark:text-slate-100 flex flex-col justify-center px-4 py-10 sm:px-6 lg:px-8">
      <div className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Coluna Esquerda: Identidade e Estrutura de Cargos */}
        <section className="lg:col-span-6 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              {logoImage || branding.logoImage ? (
                <img
                  src={logoImage || branding.logoImage}
                  alt={storeName || branding.platformName}
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
              ) : (
                <span className="w-10 h-10 rounded-lg bg-brand-600 text-white text-base font-extrabold flex items-center justify-center shrink-0">
                  {(storeName || branding.platformName || 'G')
                    .slice(0, 1)
                    .toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <p className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white truncate">
                  {storeName || branding.platformName}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {branding.platformName} · Acesso por Cargo
                </p>
              </div>
            </div>

            <div className="pt-2">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                {contextTitle ||
                  (setupRequired
                    ? 'Configure o Administrador Total'
                    : 'Acesso restrito à equipe')}
              </h1>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {contextSubtitle ||
                  (setupRequired
                    ? 'Crie o primeiro acesso de Administrador Total para liberar o painel e cadastrar os logins da gerência, cozinha, equipe e motoboys.'
                    : 'Entre com seu e-mail, login ou celular cadastrado. Você será direcionado automaticamente para o painel do seu cargo.')}
              </p>
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-3">
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Cada cargo abre diretamente o seu painel
            </p>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {SYSTEM_ROLES.map((roleId) => {
                const role = ROLE_DEFINITIONS[roleId];
                return (
                  <div
                    key={role.id}
                    className="py-2.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {role.label}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {role.description}
                      </p>
                    </div>
                    <span className="font-mono-tabular text-[11px] font-semibold text-brand-700 dark:text-brand-400 whitespace-nowrap shrink-0">
                      {getHomeRouteLabel(role.homeRoute)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Coluna Direita: Formulário de Login ou Primeiro Acesso */}
        <section className="lg:col-span-6 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div>
            <div className="flex items-center gap-2.5 text-brand-700 dark:text-brand-400">
              {setupRequired ? (
                <ShieldCheck className="w-5 h-5 shrink-0" aria-hidden="true" />
              ) : (
                <Lock className="w-5 h-5 shrink-0" aria-hidden="true" />
              )}
              <span className="text-sm font-semibold">
                {setupRequired ? 'Primeiro Acesso' : 'Entrar no Painel'}
              </span>
            </div>

            <h2 className="mt-2 text-xl font-bold text-slate-900 dark:text-white">
              {setupRequired
                ? 'Definir conta de Administrador Total'
                : 'Identifique-se para continuar'}
            </h2>

            {setupRequired && (
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Em produção no servidor, você também pode fixar{' '}
                <code className="font-mono-tabular text-slate-800 dark:text-slate-200">
                  ADMIN_EMAIL
                </code>{' '}
                e{' '}
                <code className="font-mono-tabular text-slate-800 dark:text-slate-200">
                  ADMIN_PASSWORD
                </code>{' '}
                no arquivo <code className="font-mono-tabular">.env.local</code>.
              </p>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {setupRequired && (
                <div>
                  <label
                    htmlFor="auth-admin-name"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Nome do Administrador
                  </label>
                  <div className="relative">
                    <UserCheck
                      className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="auth-admin-name"
                      type="text"
                      required
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ex.: Carlos Eduardo"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-600"
                    />
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-identifier"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {setupRequired
                    ? 'E-mail ou usuário de login'
                    : 'E-mail, usuário ou celular'}
                </label>
                <div className="relative">
                  <Mail
                    className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-identifier"
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder={
                      setupRequired
                        ? 'admin@bellabistro.com.br'
                        : 'seu@email.com ou (11) 99999-9999'
                    }
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-600"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {setupRequired ? 'Crie uma senha forte (mín. 6 caracteres)' : 'Senha'}
                </label>
                <div className="relative">
                  <KeyRound
                    className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete={setupRequired ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-10 pr-11 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 rounded-md"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {setupRequired && (
                <div>
                  <label
                    htmlFor="auth-confirm-password"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Confirmar senha
                  </label>
                  <div className="relative">
                    <KeyRound
                      className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="auth-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repita a senha"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-600"
                    />
                  </div>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-medium text-red-800 dark:text-red-300"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                <span>
                  {submitting
                    ? 'Validando acesso...'
                    : setupRequired
                      ? 'Criar Administrador e Entrar'
                      : 'Entrar no Painel'}
                </span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </form>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Acessos rápidos para outros portais:
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-semibold">
              <a
                href={menuHref}
                className="text-brand-700 dark:text-brand-400 hover:underline whitespace-nowrap"
              >
                Cardápio Online
              </a>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <Link
                href="/cozinha"
                className="text-slate-700 dark:text-slate-300 hover:underline whitespace-nowrap"
              >
                Portal Cozinha
              </Link>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <Link
                href="/equipe"
                className="text-slate-700 dark:text-slate-300 hover:underline whitespace-nowrap"
              >
                Portal Funcionário
              </Link>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <Link
                href="/motoboy"
                className="text-slate-700 dark:text-slate-300 hover:underline whitespace-nowrap"
              >
                Portal Motoboy
              </Link>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <Link
                href="/admin"
                className="text-brand-700 dark:text-brand-400 hover:underline whitespace-nowrap"
              >
                Admin Geral {branding.platformName}
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
