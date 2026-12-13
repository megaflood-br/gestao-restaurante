'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { buildBrandCssVariables } from '@/lib/brand-theme';
import type { PlatformBrandingConfig } from '@/types/saas';

interface PlatformBrandingContextValue {
  branding: PlatformBrandingConfig;
  applyBranding: (next: PlatformBrandingConfig) => void;
  refreshBranding: () => Promise<void>;
}

const PlatformBrandingContext =
  createContext<PlatformBrandingContextValue | null>(null);

function applyCssVarsToDocument(primaryHex: string, secondaryHex: string): void {
  if (typeof document === 'undefined') return;
  const vars = buildBrandCssVariables(primaryHex, secondaryHex);
  const root = document.documentElement;
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }
}

function applyFaviconToDocument(versionKey: string): void {
  if (typeof document === 'undefined') return;
  const href = `/api/saas/favicon?v=${encodeURIComponent(versionKey || String(Date.now()))}`;
  const rels = ['icon', 'shortcut icon', 'apple-touch-icon'];
  for (const rel of rels) {
    let link = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
    if (!link) {
      link = document.createElement('link');
      link.rel = rel;
      document.head.appendChild(link);
    }
    link.href = href;
  }
}

export function PlatformBrandingProvider({
  initialBranding,
  children,
}: {
  initialBranding: PlatformBrandingConfig;
  children: React.ReactNode;
}) {
  const [branding, setBranding] =
    useState<PlatformBrandingConfig>(initialBranding);

  useEffect(() => {
    applyCssVarsToDocument(branding.primaryColor, branding.secondaryColor);
  }, [branding.primaryColor, branding.secondaryColor]);

  useEffect(() => {
    const versionKey = `${branding.updatedAt || ''}-${branding.primaryColor}-${Boolean(branding.faviconImage)}`;
    applyFaviconToDocument(versionKey);
  }, [branding.updatedAt, branding.primaryColor, branding.faviconImage]);

  const applyBranding = useCallback((next: PlatformBrandingConfig) => {
    setBranding(next);
    applyCssVarsToDocument(next.primaryColor, next.secondaryColor);
    const versionKey = `${next.updatedAt || Date.now()}-${next.primaryColor}-${Boolean(next.faviconImage)}`;
    applyFaviconToDocument(versionKey);
  }, []);

  const refreshBranding = useCallback(async () => {
    try {
      const res = await fetch('/api/saas/branding', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        branding?: PlatformBrandingConfig;
      };
      if (data.ok && data.branding) {
        applyBranding(data.branding);
      }
    } catch {
      // Ignore transient network errors
    }
  }, [applyBranding]);

  return (
    <PlatformBrandingContext.Provider
      value={{ branding, applyBranding, refreshBranding }}
    >
      {children}
    </PlatformBrandingContext.Provider>
  );
}

const FALLBACK_BRANDING: PlatformBrandingConfig = {
  platformName: 'Gastroo',
  tagline: 'Plataforma Multi-Restaurantes, Delivery & WhatsApp IA',
  primaryColor: '#ff4e2a',
  secondaryColor: '#0f172a',
  updatedAt: '',
};

export function usePlatformBranding(): PlatformBrandingContextValue {
  const ctx = useContext(PlatformBrandingContext);
  if (!ctx) {
    return {
      branding: FALLBACK_BRANDING,
      applyBranding: () => {},
      refreshBranding: async () => {},
    };
  }
  return ctx;
}
