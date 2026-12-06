'use client';

import { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, UtensilsCrossed, X, ZoomIn } from 'lucide-react';
import { formatCurrencyBRL } from '@/lib/formatters';
import type { AddonGroup, MenuItem, OrderItem, SelectedAddon } from '@/types/delivery';

function formatAddonRuleLabel(group: AddonGroup): string {
  const max = Math.max(1, group.maxSelect || 1);
  const min = group.required ? Math.max(1, Math.min(group.minSelect || 1, max)) : 0;
  if (group.required) {
    if (max === 1) return 'Obrigatório · Escolha 1 opção';
    if (min === max) return `Obrigatório · Escolha ${max} opções`;
    if (min <= 1) return `Obrigatório · Escolha até ${max} opções`;
    return `Obrigatório · Escolha de ${min} a ${max} opções`;
  }
  if (max === 1) return 'Opcional · Escolha até 1 opção';
  return `Opcional · Escolha até ${max} opções`;
}

interface ProductCustomizeModalProps {
  item: MenuItem | null;
  onClose: () => void;
  onAddToCart: (orderItem: OrderItem) => void;
}

export function ProductCustomizeModal({
  item,
  onClose,
  onAddToCart,
}: ProductCustomizeModalProps) {
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');
  const [imgFailed, setImgFailed] = useState(false);
  const [zoomPhotoOpen, setZoomPhotoOpen] = useState(false);

  useEffect(() => {
    if (!item) return;
    const defaults: Record<string, string[]> = {};
    for (const group of item.addonGroups) {
      if (group.required && Math.max(1, group.maxSelect) === 1 && group.options.length > 0) {
        const firstAvailable = group.options.find((o) => o.available);
        defaults[group.id] = firstAvailable ? [firstAvailable.id] : [];
      } else {
        defaults[group.id] = [];
      }
    }
    setSelections(defaults);
    setQuantity(1);
    setNotes('');
    setImgFailed(false);
    setZoomPhotoOpen(false);
  }, [item]);

  useEffect(() => {
    if (!item) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (zoomPhotoOpen) {
          setZoomPhotoOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [item, zoomPhotoOpen, onClose]);

  const basePrice = item ? (item.promoPrice ?? item.price) : 0;

  const selectedAddons: SelectedAddon[] = useMemo(() => {
    if (!item) return [];
    const list: SelectedAddon[] = [];
    for (const group of item.addonGroups) {
      const pickedIds = selections[group.id] ?? [];
      for (const optionId of pickedIds) {
        const opt = group.options.find((o) => o.id === optionId);
        if (opt) {
          list.push({
            groupId: group.id,
            groupTitle: group.title,
            optionId: opt.id,
            optionName: opt.name,
            price: opt.price,
          });
        }
      }
    }
    return list;
  }, [item, selections]);

  const missingRequiredGroup = useMemo(() => {
    if (!item) return null;
    return (
      item.addonGroups.find((group) => {
        if (!group.required) return false;
        const count = (selections[group.id] ?? []).length;
        return count < Math.max(1, group.minSelect);
      }) ?? null
    );
  }, [item, selections]);

  if (!item) return null;

  const addonsSum = selectedAddons.reduce((sum, a) => sum + a.price, 0);
  const unitPrice = basePrice + addonsSum;
  const totalPrice = Number((unitPrice * quantity).toFixed(2));
  const hasPhoto = Boolean(item.image) && !imgFailed;

  const toggleOption = (
    groupId: string,
    optionId: string,
    maxSelect: number,
    required: boolean,
  ) => {
    const limit = Math.max(1, maxSelect || 1);
    setSelections((prev) => {
      const current = prev[groupId] ?? [];
      if (limit === 1) {
        if (!required && current.includes(optionId)) {
          return { ...prev, [groupId]: [] };
        }
        return { ...prev, [groupId]: [optionId] };
      }
      if (current.includes(optionId)) {
        return { ...prev, [groupId]: current.filter((id) => id !== optionId) };
      }
      if (current.length >= limit) {
        return prev;
      }
      return { ...prev, [groupId]: [...current, optionId] };
    });
  };

  const handleConfirm = () => {
    if (missingRequiredGroup) return;
    onAddToCart({
      id: `cart-${item.id}-${Date.now()}`,
      menuItemId: item.id,
      name: item.name,
      quantity,
      unitPrice,
      totalPrice,
      notes: notes.trim() || undefined,
      selectedAddons,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customize-dish-title"
    >
      <div
        className="fixed inset-0 bg-slate-950/60"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full sm:max-w-3xl max-h-[92vh] sm:max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden shadow-xl">
        {/* Compact top bar with dish title on mobile and close button */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-white dark:bg-slate-900">
          <div className="min-w-0">
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Preparo ~{item.prepMinutes} min · {item.serves}
            </p>
            <h2
              id="customize-dish-title"
              className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate"
            >
              {item.name}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes do prato"
            className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Main body: 2 columns on desktop, single clean scroll column on mobile */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden">
          {/* Dish summary + bounded compact photo */}
          <aside className="md:w-[290px] lg:w-[310px] shrink-0 md:overflow-y-auto p-5 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
            <div className="flex md:flex-col gap-4 items-start">
              <div className="relative w-24 h-24 sm:w-28 sm:h-28 md:w-full md:h-44 rounded-lg overflow-hidden bg-slate-200/70 dark:bg-slate-800 shrink-0 border border-slate-200/80 dark:border-slate-800">
                {!hasPhoto ? (
                  <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 p-2 text-center">
                    <UtensilsCrossed className="w-6 h-6 mb-1" aria-hidden="true" />
                    <span className="text-[11px] font-medium line-clamp-2">{item.name}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setZoomPhotoOpen(true)}
                    aria-label="Ampliar foto do prato"
                    className="group relative w-full h-full block cursor-zoom-in focus-visible:outline-2 focus-visible:outline-brand-600"
                  >
                    <img
                      src={item.image}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      onError={() => setImgFailed(true)}
                      className="w-full h-full object-cover block"
                    />
                    <span className="absolute bottom-2 right-2 p-1.5 rounded-md bg-slate-950/65 text-white opacity-85 group-hover:opacity-100 transition-opacity">
                      <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                  </button>
                )}
              </div>

              <div className="flex-1 min-w-0 md:w-full space-y-2.5">
                <div className="flex items-baseline gap-2.5 font-mono-tabular">
                  <span className="text-lg font-bold text-slate-900 dark:text-white">
                    {formatCurrencyBRL(basePrice)}
                  </span>
                  {item.promoPrice && (
                    <span className="text-xs line-through text-slate-400">
                      {formatCurrencyBRL(item.price)}
                    </span>
                  )}
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {item.description}
                </p>
              </div>
            </div>
          </aside>

          {/* Options & kitchen notes column */}
          <div className="flex-1 min-w-0 md:overflow-y-auto p-5 sm:p-6 space-y-6">
            {item.addonGroups.length > 0 ? (
              item.addonGroups.map((group) => {
                const picked = selections[group.id] ?? [];
                const maxLimit = Math.max(1, group.maxSelect || 1);
                const isSingleRequired = group.required && maxLimit === 1;
                return (
                  <section key={group.id} className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                          {group.title}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {formatAddonRuleLabel(group)}
                        </p>
                      </div>
                      <span className="text-xs font-mono-tabular font-medium text-slate-500 dark:text-slate-400 shrink-0 pt-0.5">
                        {picked.length}/{maxLimit}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                      {group.options.map((option) => {
                        const isSelected = picked.includes(option.id);
                        return (
                          <label
                            key={option.id}
                            className={`flex items-center justify-between gap-3 px-4 py-3.5 min-h-[48px] text-sm cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-brand-50/70 dark:bg-brand-950/30'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            } ${!option.available ? 'opacity-50 cursor-not-allowed' : ''}`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <input
                                type={isSingleRequired ? 'radio' : 'checkbox'}
                                name={group.id}
                                disabled={!option.available}
                                checked={isSelected}
                                onChange={() =>
                                  toggleOption(
                                    group.id,
                                    option.id,
                                    group.maxSelect,
                                    group.required,
                                  )
                                }
                                className="accent-brand-600 w-4 h-4 shrink-0"
                              />
                              <span className="text-slate-900 dark:text-slate-100 leading-snug">
                                {option.name}
                              </span>
                            </div>
                            <span className="font-mono-tabular text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0">
                              {option.price > 0
                                ? `+ ${formatCurrencyBRL(option.price)}`
                                : 'Incluso'}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </section>
                );
              })
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Este item não possui adicionais opcionais. Você pode informar observações para a cozinha abaixo.
              </p>
            )}

            <div className={item.addonGroups.length > 0 ? 'pt-5 border-t border-slate-200 dark:border-slate-800' : ''}>
              <label
                htmlFor="dish-notes"
                className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-2"
              >
                Observações para a cozinha (opcional)
              </label>
              <textarea
                id="dish-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ex.: Sem cebola, enviar talheres..."
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-2 focus:outline-brand-600"
              />
            </div>
          </div>
        </div>

        {/* Sticky footer */}
        <div className="px-5 sm:px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-4 shrink-0">
          <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 rounded-lg">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              aria-label="Diminuir quantidade"
              className="w-10 h-10 inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="px-3 text-sm font-mono-tabular font-semibold text-slate-900 dark:text-white">
              {quantity}
            </span>
            <button
              type="button"
              onClick={() => setQuantity((q) => q + 1)}
              aria-label="Aumentar quantidade"
              className="w-10 h-10 inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            disabled={Boolean(missingRequiredGroup)}
            onClick={handleConfirm}
            className="flex-1 min-h-[44px] py-2.5 px-4 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg transition-colors disabled:opacity-50 font-mono-tabular whitespace-nowrap"
          >
            {missingRequiredGroup
              ? `Escolha: ${missingRequiredGroup.title}`
              : `Adicionar · ${formatCurrencyBRL(totalPrice)}`}
          </button>
        </div>

        {/* Optional photo lightbox when user taps the thumbnail */}
        {zoomPhotoOpen && hasPhoto && (
          <div
            className="fixed inset-0 z-[60] bg-slate-950/85 flex items-center justify-center p-4"
            onClick={() => setZoomPhotoOpen(false)}
          >
            <div
              className="relative max-w-2xl max-h-[85vh] flex flex-col items-center"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setZoomPhotoOpen(false)}
                aria-label="Fechar foto ampliada"
                className="self-end mb-2 w-10 h-10 inline-flex items-center justify-center rounded-lg bg-white/15 hover:bg-white/25 text-white transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
              <img
                src={item.image}
                alt={item.name}
                referrerPolicy="no-referrer"
                className="max-h-[76vh] w-auto max-w-full rounded-xl object-contain"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
