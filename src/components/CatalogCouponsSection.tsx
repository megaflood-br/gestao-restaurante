'use client';

import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bot,
  CalendarDays,
  Camera,
  CheckCircle2,
  PauseCircle,
  Pencil,
  Plus,
  Search,
  Tags,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { formatCurrencyBRL } from '@/lib/formatters';
import {
  calculateItemCmv,
  hasMenuItemDirectCost,
  hasMenuItemTechnicalSheet,
} from '@/lib/stock-engine';
import { readAndCompressImage } from '@/lib/image-upload';
import {
  DISPLAY_WEEKDAY_ORDER,
  WEEKDAY_OPTIONS,
  formatMenuItemDaysLabel,
  getStoreAvailability,
  isMenuItemAvailableOnDay,
  normalizeMenuItemDays,
} from '@/lib/store-hours';
import type {
  AddonGroup,
  Coupon,
  DeliveryStoreState,
  MenuCategory,
  MenuItem,
} from '@/types/delivery';

interface CatalogCouponsSectionProps {
  mode?: 'cardapio' | 'promocoes';
  state: DeliveryStoreState;
  onAddMenuItem: (item: MenuItem) => void;
  onUpdateMenuItem: (id: string, updates: Partial<MenuItem>) => void;
  onDeleteMenuItem: (id: string) => void;
  onAddCategory: (category: MenuCategory) => void;
  onToggleCategory: (id: string, active: boolean) => void;
  onUpdateCategory?: (id: string, updates: Partial<MenuCategory>) => void;
  onDeleteCategory?: (id: string) => void;
  onReorderCategories?: (categories: MenuCategory[]) => void;
  onAddCoupon: (coupon: Coupon) => void;
  onToggleCoupon: (id: string, active: boolean) => void;
  onDeleteCoupon: (id: string) => void;
  onOpenTechnicalSheet?: () => void;
}

const IMAGE_PRESETS = [
  {
    label: 'Frango Grelhado na Brasa',
    url: '/images/dish_frango_grelhado_1794779703159.jpg',
  },
  {
    label: 'Bife Acebolado da Casa',
    url: '/images/dish_bife_acebolado_1794779706518.jpg',
  },
  {
    label: 'Strogonoff Artesanal',
    url: '/images/dish_strogonoff_carne_1794779704740.jpg',
  },
  {
    label: 'Tilápia ao Molho de Limão',
    url: '/images/dish_tilapia_limao_1794779704941.jpg',
  },
  {
    label: 'Banner Marmitaria / Bebidas',
    url: '/images/hero_marmitaria_executiva_1794779703057.jpg',
  },
];

export function CatalogCouponsSection({
  mode = 'cardapio',
  state,
  onAddMenuItem,
  onUpdateMenuItem,
  onDeleteMenuItem,
  onAddCategory,
  onToggleCategory,
  onUpdateCategory,
  onDeleteCategory,
  onReorderCategories,
  onAddCoupon,
  onToggleCoupon,
  onDeleteCoupon,
  onOpenTechnicalSheet,
}: CatalogCouponsSectionProps) {
  const [catalogTab, setCatalogTab] = useState<'pratos' | 'categorias'>('pratos');
  const activeTab: 'pratos' | 'categorias' | 'cupons' =
    mode === 'promocoes' ? 'cupons' : catalogTab;
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('todas');
  const [dayFilter, setDayFilter] = useState<string>('todos');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [confirmDeleteItemId, setConfirmDeleteItemId] = useState<string | null>(null);
  const [confirmDeleteCouponId, setConfirmDeleteCouponId] = useState<string | null>(null);

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemCategory, setItemCategory] = useState(state.categories[0]?.id || '');
  const [itemDescription, setItemDescription] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [itemPromoPrice, setItemPromoPrice] = useState('');
  const [itemDirectCost, setItemDirectCost] = useState('');
  const [itemPrepMinutes, setItemPrepMinutes] = useState('20');
  const [itemServes, setItemServes] = useState('Serve 1 pessoa');
  const [itemImage, setItemImage] = useState(IMAGE_PRESETS[0].url);
  const [previewImgError, setPreviewImgError] = useState(false);
  const [uploadingImg, setUploadingImg] = useState(false);
  const [imgUploadError, setImgUploadError] = useState('');
  const [itemAddonGroups, setItemAddonGroups] = useState<AddonGroup[]>([]);
  const [itemScheduleMode, setItemScheduleMode] = useState<'todos' | 'especificos'>('todos');
  const [itemAvailableDays, setItemAvailableDays] = useState<number[]>([]);
  const [scheduleError, setScheduleError] = useState('');
  const [savingItem, setSavingItem] = useState(false);

  const [couponCode, setCouponCode] = useState('');
  const [couponDesc, setCouponDesc] = useState('');
  const [couponType, setCouponType] = useState<'percent' | 'fixed'>('percent');
  const [couponValue, setCouponValue] = useState('10');
  const [couponMinOrder, setCouponMinOrder] = useState('35');
  const [couponError, setCouponError] = useState('');

  const [editingCategory, setEditingCategory] = useState<MenuCategory | null>(null);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catPosition, setCatPosition] = useState('');
  const [catActive, setCatActive] = useState(true);
  const [catSendInAi, setCatSendInAi] = useState(true);
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);

  const sortedCategories = useMemo(
    () =>
      [...state.categories].sort(
        (a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999),
      ),
    [state.categories],
  );

  const availableCount = state.menuItems.filter((i) => i.available).length;
  const pausedCount = state.menuItems.length - availableCount;
  const activeCouponsCount = state.coupons.filter((c) => c.active).length;

  const currentDayIndex = useMemo(
    () => getStoreAvailability(state.store).currentDayIndex,
    [state.store],
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.menuItems.filter((item) => {
      if (categoryFilter !== 'todas' && item.categoryId !== categoryFilter) return false;
      if (dayFilter === 'hoje') {
        if (!isMenuItemAvailableOnDay(item, currentDayIndex)) return false;
      } else if (dayFilter === 'agendados') {
        if (!normalizeMenuItemDays(item.availableDays)) return false;
      } else if (dayFilter !== 'todos') {
        const dayNum = Number(dayFilter);
        if (!isMenuItemAvailableOnDay(item, dayNum)) return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [state.menuItems, categoryFilter, dayFilter, currentDayIndex, search]);

  const openCreateModal = () => {
    setEditingItem(null);
    setItemName('');
    setItemCategory(state.categories[0]?.id || 'cat-executivas');
    setItemDescription('');
    setItemPrice('');
    setItemPromoPrice('');
    setItemDirectCost('');
    setItemPrepMinutes('20');
    setItemServes('Serve 1 pessoa');
    setItemImage(IMAGE_PRESETS[0].url);
    setPreviewImgError(false);
    setImgUploadError('');
    setItemAddonGroups([]);
    setItemScheduleMode('todos');
    setItemAvailableDays([]);
    setScheduleError('');
    setItemModalOpen(true);
  };

  const openEditModal = (item: MenuItem) => {
    setEditingItem(item);
    setItemName(item.name);
    setItemCategory(item.categoryId);
    setItemDescription(item.description);
    setItemPrice(String(item.price));
    setItemPromoPrice(item.promoPrice ? String(item.promoPrice) : '');
    setItemDirectCost(item.directCost ? String(item.directCost) : '');
    setItemPrepMinutes(String(item.prepMinutes));
    setItemServes(item.serves);
    setItemImage(item.image);
    setPreviewImgError(false);
    setImgUploadError('');
    setItemAddonGroups(structuredClone(item.addonGroups));
    const normalizedDays = normalizeMenuItemDays(item.availableDays);
    if (normalizedDays) {
      setItemScheduleMode('especificos');
      setItemAvailableDays(normalizedDays);
    } else {
      setItemScheduleMode('todos');
      setItemAvailableDays([]);
    }
    setScheduleError('');
    setItemModalOpen(true);
  };

  const handleToggleDishDay = (day: number) => {
    setScheduleError('');
    setItemAvailableDays((prev) => {
      const exists = prev.includes(day);
      const next = exists ? prev.filter((d) => d !== day) : [...prev, day];
      return next.sort((a, b) => a - b);
    });
  };

  const handleDishImageFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImgUploadError('');
    setUploadingImg(true);
    try {
      const dataUrl = await readAndCompressImage(file, {
        maxWidth: 800,
        maxHeight: 800,
        quality: 0.82,
      });
      setItemImage(dataUrl);
      setPreviewImgError(false);
    } catch (err) {
      setImgUploadError(
        err instanceof Error ? err.message : 'Falha ao carregar imagem.',
      );
    } finally {
      setUploadingImg(false);
    }
  };

  const handleToggleAddonAvailability = (groupId: string, optionId: string) => {
    setItemAddonGroups((prev) =>
      prev.map((grp) =>
        grp.id !== groupId
          ? grp
          : {
              ...grp,
              options: grp.options.map((opt) =>
                opt.id === optionId ? { ...opt, available: !opt.available } : opt,
              ),
            },
      ),
    );
  };

  const formatAddonGroupRule = (grp: AddonGroup) => {
    const max = Math.max(1, grp.maxSelect || 1);
    const min = grp.required ? Math.max(1, Math.min(grp.minSelect || 1, max)) : 0;
    if (grp.required) {
      if (max === 1) return 'Obrigatório · Escolha 1 opção';
      if (min === max) return `Obrigatório · Escolha ${max} opções`;
      if (min <= 1) return `Obrigatório · Escolha até ${max} opções`;
      return `Obrigatório · Escolha de ${min} a ${max} opções`;
    }
    return max === 1
      ? 'Opcional · Escolha até 1 opção'
      : `Opcional · Escolha até ${max} opções`;
  };

  const handleAddQuickAddonGroup = () => {
    const newGroup: AddonGroup = {
      id: `grp-${Date.now()}`,
      title: 'Adicionais do Prato',
      required: false,
      minSelect: 0,
      maxSelect: 1,
      options: [
        { id: `opt-${Date.now()}-1`, name: 'Porção extra', price: 5, available: true },
      ],
    };
    setItemAddonGroups((prev) => [...prev, newGroup]);
  };

  const handleRemoveAddonGroup = (groupId: string) => {
    setItemAddonGroups((prev) => prev.filter((grp) => grp.id !== groupId));
  };

  const handleSetGroupRequired = (groupId: string, required: boolean) => {
    setItemAddonGroups((prev) =>
      prev.map((grp) => {
        if (grp.id !== groupId) return grp;
        const max = Math.max(1, grp.maxSelect || 1);
        return {
          ...grp,
          required,
          minSelect: required ? Math.max(1, Math.min(grp.minSelect || 1, max)) : 0,
          maxSelect: max,
        };
      }),
    );
  };

  const handleSetGroupMaxSelect = (groupId: string, rawValue: string) => {
    const parsed = Math.max(1, Math.min(20, Math.floor(Number(rawValue) || 1)));
    setItemAddonGroups((prev) =>
      prev.map((grp) => {
        if (grp.id !== groupId) return grp;
        return {
          ...grp,
          maxSelect: parsed,
          minSelect: grp.required
            ? Math.max(1, Math.min(grp.minSelect || 1, parsed))
            : 0,
        };
      }),
    );
  };

  const handleSetGroupMinSelect = (groupId: string, rawValue: string) => {
    setItemAddonGroups((prev) =>
      prev.map((grp) => {
        if (grp.id !== groupId) return grp;
        const max = Math.max(1, grp.maxSelect || 1);
        const parsed = Math.max(1, Math.min(max, Math.floor(Number(rawValue) || 1)));
        return {
          ...grp,
          required: true,
          minSelect: parsed,
        };
      }),
    );
  };

  const handleAddOptionToGroup = (groupId: string) => {
    setItemAddonGroups((prev) =>
      prev.map((grp) =>
        grp.id !== groupId
          ? grp
          : {
              ...grp,
              options: [
                ...grp.options,
                {
                  id: `opt-${Date.now()}`,
                  name: 'Nova opção',
                  price: 0,
                  available: true,
                },
              ],
            },
      ),
    );
  };

  const handleRemoveOptionFromGroup = (groupId: string, optionId: string) => {
    setItemAddonGroups((prev) =>
      prev.map((grp) =>
        grp.id !== groupId
          ? grp
          : {
              ...grp,
              options: grp.options.filter((opt) => opt.id !== optionId),
            },
      ),
    );
  };

  const handleSaveMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim()) return;
    if (itemScheduleMode === 'especificos' && itemAvailableDays.length === 0) {
      setScheduleError(
        'Selecione pelo menos um dia da semana ou altere para "Todos os dias".',
      );
      return;
    }

    setSavingItem(true);

    const parsedPrice = Math.max(0, Number(itemPrice) || 0);
    const parsedPromo = Number(itemPromoPrice);
    const promoPrice =
      parsedPromo > 0 && parsedPromo < parsedPrice ? parsedPromo : undefined;
    const parsedDirectCost = Number(itemDirectCost.replace(',', '.'));
    const directCost =
      Number.isFinite(parsedDirectCost) && parsedDirectCost > 0
        ? Number(parsedDirectCost.toFixed(4))
        : undefined;
    const normalizedDays =
      itemScheduleMode === 'todos'
        ? undefined
        : normalizeMenuItemDays(itemAvailableDays);

    const normalizedAddonGroups: AddonGroup[] = itemAddonGroups.map((grp) => {
      const maxSelect = Math.max(1, Math.min(20, Math.floor(Number(grp.maxSelect) || 1)));
      const minSelect = grp.required
        ? Math.max(1, Math.min(Math.floor(Number(grp.minSelect) || 1), maxSelect))
        : 0;
      return {
        ...grp,
        title: grp.title.trim() || 'Adicionais',
        required: Boolean(grp.required),
        minSelect,
        maxSelect,
      };
    });

    const payload = {
      categoryId: itemCategory,
      name: itemName.trim(),
      description: itemDescription.trim(),
      price: parsedPrice,
      promoPrice,
      directCost,
      availableDays: normalizedDays,
      prepMinutes: Math.max(1, Number(itemPrepMinutes) || 20),
      serves: itemServes.trim() || 'Serve 1 pessoa',
      image: itemImage.trim() || IMAGE_PRESETS[0].url,
      addonGroups: normalizedAddonGroups,
    };

    try {
      if (editingItem) {
        onUpdateMenuItem(editingItem.id, payload);
        setFailedImages((prev) => {
          const next = { ...prev };
          delete next[editingItem.id];
          return next;
        });
        await fetch('/api/catalog', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            entity: 'menu_item',
            id: editingItem.id,
            updates: {
              ...payload,
              directCost: directCost ?? null,
              availableDays: normalizedDays ?? [],
            },
          }),
        }).catch(() => {});
      } else {
        const res = await fetch('/api/catalog', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entity: 'menu_item', data: payload }),
        });
        const data = (await res.json()) as { ok: boolean; item?: MenuItem };
        if (data.ok && data.item) {
          onAddMenuItem(data.item);
        } else {
          onAddMenuItem({
            id: `item-${Date.now()}`,
            available: true,
            ...payload,
          });
        }
      }
      setItemModalOpen(false);
    } finally {
      setSavingItem(false);
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setCouponError('');
    const normalized = couponCode.trim().toUpperCase();
    if (!normalized) {
      setCouponError('Informe o código promocional.');
      return;
    }
    if (state.coupons.some((c) => c.code.toUpperCase() === normalized)) {
      setCouponError('Já existe um cupom cadastrado com este código.');
      return;
    }

    const res = await fetch('/api/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entity: 'coupon',
        data: {
          code: normalized,
          description: couponDesc.trim() || `Desconto com cupom ${normalized}`,
          type: couponType,
          value: Math.max(1, Number(couponValue) || 5),
          minOrderValue: Math.max(0, Number(couponMinOrder) || 0),
        },
      }),
    }).catch(() => null);

    const data = res ? ((await res.json()) as { ok: boolean; coupon?: Coupon }) : null;
    if (data?.ok && data.coupon) {
      onAddCoupon(data.coupon);
    } else {
      onAddCoupon({
        id: `cup-${Date.now()}`,
        code: normalized,
        description: couponDesc.trim() || `Desconto com cupom ${normalized}`,
        type: couponType,
        value: Math.max(1, Number(couponValue) || 5),
        minOrderValue: Math.max(0, Number(couponMinOrder) || 0),
        active: true,
        usageCount: 0,
      });
    }
    setCouponCode('');
    setCouponDesc('');
  };

  const handleMoveCategory = (fromIndex: number, toIndex: number) => {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= sortedCategories.length ||
      toIndex >= sortedCategories.length
    ) {
      return;
    }
    const next = [...sortedCategories];
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) return;
    next.splice(toIndex, 0, moved);
    const normalized = next.map((cat, idx) => ({ ...cat, sortOrder: idx + 1 }));
    onReorderCategories?.(normalized);
  };

  const startEditCategory = (cat: MenuCategory, index: number) => {
    setEditingCategory(cat);
    setCatName(cat.name);
    setCatDesc(cat.description || '');
    setCatPosition(String(index + 1));
    setCatActive(cat.active);
    setCatSendInAi(cat.sendInWhatsappAi !== false);
    setConfirmDeleteCatId(null);
  };

  const cancelEditCategory = () => {
    setEditingCategory(null);
    setCatName('');
    setCatDesc('');
    setCatPosition('');
    setCatActive(true);
    setCatSendInAi(true);
  };

  const handleSubmitCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) return;

    if (editingCategory) {
      const parsedPos = Number(catPosition);
      const sortOrder =
        Number.isFinite(parsedPos) && parsedPos >= 1
          ? Math.max(1, Math.min(sortedCategories.length, Math.floor(parsedPos)))
          : editingCategory.sortOrder;

      onUpdateCategory?.(editingCategory.id, {
        name: catName.trim(),
        description: catDesc.trim(),
        sortOrder,
        active: catActive,
        sendInWhatsappAi: catSendInAi,
      });
      cancelEditCategory();
      return;
    }

    const parsedPos = Number(catPosition);
    const sortOrder =
      Number.isFinite(parsedPos) && parsedPos >= 1
        ? Math.min(sortedCategories.length + 1, Math.floor(parsedPos))
        : sortedCategories.length + 1;

    const res = await fetch('/api/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entity: 'category',
        data: {
          name: catName.trim(),
          description: catDesc.trim(),
          sortOrder,
          active: catActive,
          sendInWhatsappAi: catSendInAi,
        },
      }),
    }).catch(() => null);
    const data = res
      ? ((await res.json()) as {
          ok: boolean;
          category?: MenuCategory;
          categories?: MenuCategory[];
        })
      : null;

    if (data?.ok && Array.isArray(data.categories) && onReorderCategories) {
      onReorderCategories(data.categories);
    } else if (data?.ok && data.category) {
      onAddCategory(data.category);
    } else {
      const next = [...sortedCategories];
      const newCat: MenuCategory = {
        id: `cat-${Date.now()}`,
        name: catName.trim(),
        description: catDesc.trim(),
        sortOrder,
        active: catActive,
        sendInWhatsappAi: catSendInAi,
      };
      next.splice(sortOrder - 1, 0, newCat);
      if (onReorderCategories) {
        onReorderCategories(next.map((c, idx) => ({ ...c, sortOrder: idx + 1 })));
      } else {
        onAddCategory(newCat);
      }
    }
    cancelEditCategory();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            {mode === 'promocoes' ? 'Promoções e Cupons' : 'Gestão de Cardápio'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {mode === 'promocoes'
              ? 'Crie códigos promocionais e regras de desconto para o Cardápio Online e Atendimento WhatsApp.'
              : 'Cadastre pratos, ajuste preços promocionais, pause itens esgotados em 1 clique e organize categorias.'}
          </p>
        </div>

        {mode === 'cardapio' && (
          <div
            role="tablist"
            aria-label="Seções do cardápio"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg self-start sm:self-auto"
          >
            {(
              [
                { id: 'pratos', label: 'Pratos e Pausas' },
                { id: 'categorias', label: 'Categorias' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={catalogTab === tab.id}
                onClick={() => setCatalogTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  catalogTab === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <section
        aria-label={mode === 'promocoes' ? 'Resumo de promoções' : 'Resumo do catálogo'}
        className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800"
      >
        {mode === 'promocoes' ? (
          <>
            <div className="p-4 sm:p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Cupons Cadastrados</p>
              <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                {state.coupons.length}
              </p>
            </div>
            <div className="p-4 sm:p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Cupons Ativos</p>
              <p className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                {activeCouponsCount}
              </p>
            </div>
            <div className="p-4 sm:p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Usos Registrados</p>
              <p className="mt-1 text-2xl font-bold font-mono-tabular text-brand-600 dark:text-brand-400">
                {state.coupons.reduce((acc, c) => acc + c.usageCount, 0)}
              </p>
            </div>
            <div className="p-4 sm:p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Pratos em Oferta</p>
              <p className="mt-1 text-2xl font-bold font-mono-tabular text-amber-700 dark:text-amber-400">
                {state.menuItems.filter((i) => i.promoPrice && i.promoPrice < i.price).length}
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="p-4 sm:p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Total de Pratos</p>
              <p className="mt-1 text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                {state.menuItems.length}
              </p>
            </div>
            <div className="p-4 sm:p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Disponíveis no Cardápio</p>
              <p className="mt-1 text-2xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                {availableCount}
              </p>
            </div>
            <div className="p-4 sm:p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Pausados / Esgotados</p>
              <p className="mt-1 text-2xl font-bold font-mono-tabular text-amber-700 dark:text-amber-400">
                {pausedCount}
              </p>
            </div>
            <div className="p-4 sm:p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Categorias Ativas</p>
              <p className="mt-1 text-2xl font-bold font-mono-tabular text-brand-600 dark:text-brand-400">
                {state.categories.length}
              </p>
            </div>
          </>
        )}
      </section>

      {activeTab === 'pratos' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
              <div className="relative w-full sm:max-w-xs">
                <Search
                  className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar prato..."
                  aria-label="Buscar prato no catálogo"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="Filtrar por categoria"
                className="px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="todas">Todas as categorias</option>
                {sortedCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={dayFilter}
                onChange={(e) => setDayFilter(e.target.value)}
                aria-label="Filtrar por dia da semana"
                className="px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="todos">Todos os dias da semana</option>
                <option value="hoje">
                  Disponíveis hoje ({WEEKDAY_OPTIONS[currentDayIndex]?.short})
                </option>
                <option value="agendados">Com dias específicos</option>
                {DISPLAY_WEEKDAY_ORDER.map((dayNum) => (
                  <option key={dayNum} value={String(dayNum)}>
                    {WEEKDAY_OPTIONS[dayNum]?.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Novo Prato</span>
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-5">Prato</th>
                    <th className="py-3 px-4">Categoria</th>
                    <th className="py-3 px-4">Dias no Cardápio</th>
                    <th className="py-3 px-4">Preço</th>
                    <th className="py-3 px-4">Ficha / CMV</th>
                    <th className="py-3 px-4">Adicionais</th>
                    <th className="py-3 px-4">Disponibilidade</th>
                    <th className="py-3 px-5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {filteredItems.map((item) => {
                    const cat = state.categories.find((c) => c.id === item.categoryId);
                    const broken = failedImages[item.id];
                    const sheetCount = item.technicalSheet?.length ?? 0;
                    const variantSheetCount = Object.values(
                      item.variantTechnicalSheets ?? {},
                    ).filter((s) => Array.isArray(s) && s.length > 0).length;
                    const hasAnySheet = hasMenuItemTechnicalSheet(item);
                    const cmv = calculateItemCmv(item, state.ingredients);
                    return (
                      <tr
                        key={item.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-3 px-5 min-w-[260px]">
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              title="Alterar foto ou editar prato"
                              aria-label={`Alterar foto de ${item.name}`}
                              className="group relative w-12 h-12 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 flex items-center justify-center border border-slate-200 dark:border-slate-700"
                            >
                              {broken ? (
                                <UtensilsCrossed className="w-5 h-5 text-slate-400" />
                              ) : (
                                <img
                                  src={item.image}
                                  alt={item.name}
                                  referrerPolicy="no-referrer"
                                  onError={() =>
                                    setFailedImages((prev) => ({
                                      ...prev,
                                      [item.id]: true,
                                    }))
                                  }
                                  className="w-full h-full object-cover"
                                />
                              )}
                              <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                                <Camera className="w-4 h-4" aria-hidden="true" />
                              </span>
                            </button>
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 dark:text-white truncate">
                                {item.name}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                ~{item.prepMinutes} min · {item.serves}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {cat?.name || 'Sem categoria'}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {(() => {
                            const hasRestrictedDays = Boolean(
                              normalizeMenuItemDays(item.availableDays),
                            );
                            const availableToday = isMenuItemAvailableOnDay(
                              item,
                              currentDayIndex,
                            );
                            return (
                              <div>
                                <p
                                  className={
                                    hasRestrictedDays
                                      ? 'font-semibold text-brand-700 dark:text-brand-300'
                                      : 'text-slate-500 dark:text-slate-400'
                                  }
                                >
                                  {formatMenuItemDaysLabel(item.availableDays)}
                                </p>
                                {!availableToday && (
                                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                                    Fora de hoje ({WEEKDAY_OPTIONS[currentDayIndex]?.short})
                                  </p>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-xs whitespace-nowrap">
                          {item.promoPrice ? (
                            <div>
                              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                {formatCurrencyBRL(item.promoPrice)}
                              </span>{' '}
                              <span className="line-through text-slate-400">
                                {formatCurrencyBRL(item.price)}
                              </span>
                            </div>
                          ) : (
                            <span className="font-bold text-slate-900 dark:text-white">
                              {formatCurrencyBRL(item.price)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap font-mono-tabular">
                          {hasAnySheet ? (
                            <button
                              type="button"
                              onClick={onOpenTechnicalSheet}
                              className="text-left text-brand-600 dark:text-brand-400 hover:underline"
                            >
                              {variantSheetCount > 0
                                ? `${variantSheetCount} ${
                                    variantSheetCount === 1 ? 'tamanho' : 'tamanhos'
                                  } · ${formatCurrencyBRL(cmv)}`
                                : `${sheetCount} insumos · ${formatCurrencyBRL(cmv)}`}
                            </button>
                          ) : hasMenuItemDirectCost(item) ? (
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              title="Produto pronto com custo unitário direto (sem ficha técnica)"
                              className="text-left text-emerald-700 dark:text-emerald-400 hover:underline"
                            >
                              Custo direto · {formatCurrencyBRL(cmv)}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={onOpenTechnicalSheet}
                              className="text-amber-700 dark:text-amber-400 hover:underline"
                            >
                              Vincular ficha
                            </button>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap font-mono-tabular">
                          {item.addonGroups.length}{' '}
                          {item.addonGroups.length === 1 ? 'grupo' : 'grupos'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateMenuItem(item.id, {
                                available: !item.available,
                              })
                            }
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors ${
                              item.available
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                                : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                            }`}
                          >
                            {item.available ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Disponível</span>
                              </>
                            ) : (
                              <>
                                <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Pausado</span>
                              </>
                            )}
                          </button>
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              aria-label={`Editar ${item.name}`}
                              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            {confirmDeleteItemId === item.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteMenuItem(item.id);
                                  setConfirmDeleteItemId(null);
                                }}
                                className="px-2 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md"
                              >
                                Confirmar
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteItemId(item.id)}
                                aria-label={`Excluir ${item.name}`}
                                className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'cupons' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <section className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Tags className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
              <span>Criar Cupom Promocional</span>
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Cupons ativos funcionam imediatamente no checkout do Cardápio Digital e no Bot WhatsApp.
            </p>

            <form onSubmit={handleCreateCoupon} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="cup-code"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Código do Cupom
                </label>
                <input
                  id="cup-code"
                  required
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                  placeholder="Ex.: EXECUTIVO15"
                  className="w-full px-3 py-2 text-sm font-mono-tabular uppercase bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>

              <div>
                <label
                  htmlFor="cup-desc"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Descrição da Regra
                </label>
                <input
                  id="cup-desc"
                  value={couponDesc}
                  onChange={(e) => setCouponDesc(e.target.value)}
                  placeholder="Ex.: 15% off no almoço executivo"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="cup-type"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Tipo
                  </label>
                  <select
                    id="cup-type"
                    value={couponType}
                    onChange={(e) =>
                      setCouponType(e.target.value as 'percent' | 'fixed')
                    }
                    className="w-full px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  >
                    <option value="percent">% Percentual</option>
                    <option value="fixed">R$ Fixo</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="cup-val"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Desconto
                  </label>
                  <input
                    id="cup-val"
                    type="number"
                    min="1"
                    step="0.5"
                    required
                    value={couponValue}
                    onChange={(e) => setCouponValue(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cup-min"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Pedido Mín.
                  </label>
                  <input
                    id="cup-min"
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={couponMinOrder}
                    onChange={(e) => setCouponMinOrder(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>
              </div>

              {couponError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">
                  {couponError}
                </p>
              )}

              <button
                type="submit"
                className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg"
              >
                Cadastrar Cupom
              </button>
            </form>
          </section>

          <section className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Cupons Cadastrados
              </h2>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-5">Código</th>
                    <th className="py-3 px-4">Regra</th>
                    <th className="py-3 px-4">Usos</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-5 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {state.coupons.map((coupon) => (
                    <tr
                      key={coupon.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="py-3.5 px-5 font-mono-tabular font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        {coupon.code}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {coupon.type === 'percent'
                            ? `${coupon.value}% de desconto`
                            : `${formatCurrencyBRL(coupon.value)} de desconto`}{' '}
                          · mín. {formatCurrencyBRL(coupon.minOrderValue)}
                        </div>
                        <div className="text-slate-500">{coupon.description}</div>
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {coupon.usageCount}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onToggleCoupon(coupon.id, !coupon.active)}
                          className={`font-semibold ${
                            coupon.active
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {coupon.active ? 'Ativo' : 'Pausado'}
                        </button>
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {confirmDeleteCouponId === coupon.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteCoupon(coupon.id);
                              setConfirmDeleteCouponId(null);
                            }}
                            className="px-2 py-1 text-xs font-semibold text-white bg-red-600 rounded-md"
                          >
                            Confirmar
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCouponId(coupon.id)}
                            aria-label={`Remover cupom ${coupon.code}`}
                            className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'categorias' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section
            className={`lg:col-span-5 bg-white dark:bg-slate-900 border rounded-xl p-6 transition-colors ${
              editingCategory
                ? 'border-brand-500 ring-1 ring-brand-500/20 dark:border-brand-500'
                : 'border-slate-200 dark:border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {editingCategory ? 'Editar Categoria' : 'Nova Categoria'}
              </h2>
              {editingCategory && (
                <button
                  type="button"
                  onClick={cancelEditCategory}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cancelar</span>
                </button>
              )}
            </div>
            {editingCategory && (
              <p className="mt-1 text-xs text-brand-700 dark:text-brand-400">
                Editando <span className="font-semibold">{editingCategory.name}</span>. Os pratos vinculados serão atualizados automaticamente.
              </p>
            )}
            <form onSubmit={handleSubmitCategory} className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="cat-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Nome da Categoria
                </label>
                <input
                  id="cat-name"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="Ex.: Sobremesas Caseiras"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
              <div>
                <label
                  htmlFor="cat-desc"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Subtítulo
                </label>
                <input
                  id="cat-desc"
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  placeholder="Descrição curta exibida ao cliente"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
              <div>
                <label
                  htmlFor="cat-position"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Posição na ordem do cardápio
                </label>
                <input
                  id="cat-position"
                  type="number"
                  min={1}
                  max={
                    editingCategory
                      ? Math.max(1, sortedCategories.length)
                      : sortedCategories.length + 1
                  }
                  value={catPosition}
                  onChange={(e) => setCatPosition(e.target.value)}
                  placeholder={
                    editingCategory
                      ? `1 a ${sortedCategories.length}`
                      : `Ex.: ${sortedCategories.length + 1} (final da lista)`
                  }
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
              {editingCategory && (
                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={catActive}
                    onChange={(e) => setCatActive(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  <span className="text-xs leading-relaxed">
                    <span className="font-semibold text-slate-900 dark:text-white block">
                      Categoria visível no cardápio
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Desmarque para ocultar temporariamente esta categoria na loja online.
                    </span>
                  </span>
                </label>
              )}
              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={catSendInAi}
                  onChange={(e) => setCatSendInAi(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                <span className="text-xs leading-relaxed">
                  <span className="font-semibold text-slate-900 dark:text-white block">
                    Enviar na IA do WhatsApp
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    Quando ativado, a IA inclui os pratos desta categoria ao responder o cardápio para o cliente.
                  </span>
                </span>
              </label>
              <div className="flex items-center gap-2 pt-1">
                {editingCategory && (
                  <button
                    type="button"
                    onClick={cancelEditCategory}
                    className="py-2.5 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                  >
                    Cancelar
                  </button>
                )}
                <button
                  type="submit"
                  className="flex-1 py-2.5 px-4 text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg"
                >
                  {editingCategory ? 'Salvar Alterações' : 'Adicionar Categoria'}
                </button>
              </div>
            </form>
          </section>

          <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Ordem de Exibição &amp; Envio pela IA
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Edite nome e subtítulo, reorganize a ordem do cardápio, defina se a categoria fica visível na loja e escolha se a IA envia esta categoria.
                </p>
              </div>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {sortedCategories.map((cat, index) => {
                const count = state.menuItems.filter(
                  (i) => i.categoryId === cat.id,
                ).length;
                const sendsInAi = cat.sendInWhatsappAi !== false;
                const isEditingThis = editingCategory?.id === cat.id;
                return (
                  <div
                    key={cat.id}
                    className={`p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                      isEditingThis
                        ? 'bg-brand-50/60 dark:bg-brand-950/20'
                        : ''
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <select
                        aria-label={`Posição da categoria ${cat.name}`}
                        value={index + 1}
                        onChange={(e) =>
                          handleMoveCategory(index, Number(e.target.value) - 1)
                        }
                        className="w-16 px-2 py-1.5 text-xs font-mono-tabular font-semibold bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white shrink-0"
                      >
                        {sortedCategories.map((_, posIdx) => (
                          <option key={posIdx + 1} value={posIdx + 1}>
                            {posIdx + 1}º
                          </option>
                        ))}
                      </select>

                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {cat.name}{' '}
                          <span className="font-mono-tabular font-normal text-xs text-slate-500">
                            · {count} {count === 1 ? 'item' : 'itens'}
                          </span>
                        </p>
                        {cat.description && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {cat.description}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-auto">
                      <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden bg-white dark:bg-slate-950">
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={() => handleMoveCategory(index, index - 1)}
                          aria-label={`Mover ${cat.name} para cima`}
                          title="Mover para cima"
                          className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={index === sortedCategories.length - 1}
                          onClick={() => handleMoveCategory(index, index + 1)}
                          aria-label={`Mover ${cat.name} para baixo`}
                          title="Mover para baixo"
                          className="p-1.5 border-l border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onUpdateCategory?.(cat.id, {
                            sendInWhatsappAi: !sendsInAi,
                          })
                        }
                        aria-pressed={sendsInAi}
                        title={
                          sendsInAi
                            ? 'A IA envia os itens desta categoria quando o cliente pergunta os pratos. Clique para desativar.'
                            : 'A IA NÃO envia esta categoria ao listar os pratos. Clique para ativar.'
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border whitespace-nowrap transition-colors ${
                          sendsInAi
                            ? 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800'
                            : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                        }`}
                      >
                        <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{sendsInAi ? 'IA: Envia' : 'IA: Não envia'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleCategory(cat.id, !cat.active)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md border whitespace-nowrap ${
                          cat.active
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                            : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                        }`}
                      >
                        {cat.active ? 'Visível' : 'Oculta'}
                      </button>

                      <button
                        type="button"
                        onClick={() => startEditCategory(cat, index)}
                        aria-label={`Editar categoria ${cat.name}`}
                        title="Editar nome, subtítulo e configurações"
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border whitespace-nowrap transition-colors ${
                          isEditingThis
                            ? 'bg-brand-600 text-white border-brand-600'
                            : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Editar</span>
                      </button>

                      {onDeleteCategory &&
                        (confirmDeleteCatId === cat.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                if (editingCategory?.id === cat.id) {
                                  cancelEditCategory();
                                }
                                onDeleteCategory(cat.id);
                                setConfirmDeleteCatId(null);
                              }}
                              className="px-2 py-1.5 text-xs font-semibold rounded-md bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
                            >
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCatId(null)}
                              className="px-2 py-1.5 text-xs font-medium rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                            >
                              Não
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={count > 0}
                            onClick={() => setConfirmDeleteCatId(cat.id)}
                            aria-label={`Excluir categoria ${cat.name}`}
                            title={
                              count > 0
                                ? `Mova os ${count} prato(s) desta categoria antes de excluir`
                                : 'Excluir categoria'
                            }
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:border-red-200 dark:hover:text-red-400 dark:hover:border-red-900 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {itemModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="item-editor-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/55"
            onClick={() => setItemModalOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2
                id="item-editor-title"
                className="text-base font-bold text-slate-900 dark:text-white"
              >
                {editingItem ? `Editar: ${editingItem.name}` : 'Novo Prato do Cardápio'}
              </h2>
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                aria-label="Fechar editor de prato"
                className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMenuItem} className="flex-1 flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto p-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="ed-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Nome do Prato
                    </label>
                    <input
                      id="ed-name"
                      required
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      placeholder="Ex.: Parmegiana de Frango"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ed-cat"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Categoria
                    </label>
                    <select
                      id="ed-cat"
                      value={itemCategory}
                      onChange={(e) => setItemCategory(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      {sortedCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="ed-desc"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Descrição e Acompanhamentos
                  </label>
                  <textarea
                    id="ed-desc"
                    rows={2}
                    value={itemDescription}
                    onChange={(e) => setItemDescription(e.target.value)}
                    placeholder="Ingredientes, acompanhamentos e detalhes da marmita..."
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label
                      htmlFor="ed-price"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Preço (R$)
                    </label>
                    <input
                      id="ed-price"
                      type="number"
                      step="0.1"
                      min="1"
                      required
                      value={itemPrice}
                      onChange={(e) => setItemPrice(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ed-promo"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Promocional (R$)
                    </label>
                    <input
                      id="ed-promo"
                      type="number"
                      step="0.1"
                      min="0"
                      value={itemPromoPrice}
                      onChange={(e) => setItemPromoPrice(e.target.value)}
                      placeholder="Opcional"
                      className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ed-prep"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Preparo (min)
                    </label>
                    <input
                      id="ed-prep"
                      type="number"
                      min="1"
                      value={itemPrepMinutes}
                      onChange={(e) => setItemPrepMinutes(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ed-serves"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Porção
                    </label>
                    <input
                      id="ed-serves"
                      value={itemServes}
                      onChange={(e) => setItemServes(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <label
                      htmlFor="ed-direct-cost"
                      className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
                    >
                      Custo Unitário Direto — Produto Pronto / Revenda (opcional)
                    </label>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Para bebidas e itens prontos (água, refrigerante, sobremesa), informe o custo aqui sem precisar criar ficha técnica.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      id="ed-direct-cost"
                      type="number"
                      step="0.01"
                      min="0"
                      value={itemDirectCost}
                      onChange={(e) => setItemDirectCost(e.target.value)}
                      placeholder="R$ 0,00"
                      className="w-28 px-3 py-2 text-sm font-mono-tabular bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                    />
                    {(() => {
                      const sale =
                        Number(itemPromoPrice) > 0 &&
                        Number(itemPromoPrice) < Number(itemPrice)
                          ? Number(itemPromoPrice)
                          : Number(itemPrice) || 0;
                      const cost = Number(itemDirectCost.replace(',', '.')) || 0;
                      if (sale > 0 && cost > 0) {
                        const margin = ((sale - cost) / sale) * 100;
                        return (
                          <span className="text-xs font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            Margem {margin.toFixed(0)}%
                          </span>
                        );
                      }
                      return null;
                    })()}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CalendarDays
                        className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0"
                        aria-hidden="true"
                      />
                      <div>
                        <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                          Dias da Semana no Cardápio
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                          Defina se o prato aparece sempre ou apenas em dias escolhidos (ex.: Feijoada na Qua e Sáb).
                        </span>
                      </div>
                    </div>

                    <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg self-start sm:self-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setItemScheduleMode('todos');
                          setScheduleError('');
                        }}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          itemScheduleMode === 'todos'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        Todos os dias
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setItemScheduleMode('especificos');
                          setScheduleError('');
                        }}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          itemScheduleMode === 'especificos'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        Dias específicos
                      </button>
                    </div>
                  </div>

                  {itemScheduleMode === 'especificos' && (
                    <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {DISPLAY_WEEKDAY_ORDER.map((dayNum) => {
                          const opt = WEEKDAY_OPTIONS[dayNum];
                          const active = itemAvailableDays.includes(dayNum);
                          return (
                            <button
                              key={dayNum}
                              type="button"
                              aria-pressed={active}
                              onClick={() => handleToggleDishDay(dayNum)}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap ${
                                active
                                  ? 'bg-brand-600 text-white border-brand-600'
                                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-brand-400'
                              }`}
                            >
                              {opt?.short}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-2 text-slate-500 dark:text-slate-400">
                          <span>Atalhos:</span>
                          <button
                            type="button"
                            onClick={() => {
                              setItemAvailableDays([3, 6]);
                              setScheduleError('');
                            }}
                            className="font-medium text-brand-600 dark:text-brand-400 hover:underline"
                          >
                            Qua e Sáb
                          </button>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => {
                              setItemAvailableDays([1, 2, 3, 4, 5]);
                              setScheduleError('');
                            }}
                            className="font-medium text-brand-600 dark:text-brand-400 hover:underline"
                          >
                            Seg a Sex
                          </button>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => {
                              setItemAvailableDays([0, 5, 6]);
                              setScheduleError('');
                            }}
                            className="font-medium text-brand-600 dark:text-brand-400 hover:underline"
                          >
                            Sex, Sáb e Dom
                          </button>
                        </div>

                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {itemAvailableDays.length > 0
                            ? `Visível: ${formatMenuItemDaysLabel(itemAvailableDays)}`
                            : 'Nenhum dia marcado'}
                        </span>
                      </div>

                      {scheduleError && (
                        <p className="text-xs font-medium text-red-600 dark:text-red-400">
                          {scheduleError}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                      Foto do Prato
                    </span>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-lg cursor-pointer whitespace-nowrap">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{uploadingImg ? 'Processando...' : 'Enviar Foto'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleDishImageFileChange}
                        className="sr-only"
                      />
                    </label>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3 items-start">
                    <div className="w-24 h-24 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 flex items-center justify-center">
                      {previewImgError || !itemImage.trim() ? (
                        <UtensilsCrossed className="w-6 h-6 text-slate-400" aria-hidden="true" />
                      ) : (
                        <img
                          src={itemImage}
                          alt={itemName || 'Prévia do prato'}
                          referrerPolicy="no-referrer"
                          onError={() => setPreviewImgError(true)}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>

                    <div className="flex-1 w-full space-y-2">
                      <div>
                        <label
                          htmlFor="ed-img-url"
                          className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                        >
                          Ou cole o link (URL) da imagem
                        </label>
                        <input
                          id="ed-img-url"
                          type="text"
                          value={itemImage}
                          onChange={(e) => {
                            setItemImage(e.target.value);
                            setPreviewImgError(false);
                            setImgUploadError('');
                          }}
                          placeholder="https://... ou /images/..."
                          className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                        />
                      </div>

                      <div>
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                          Fotos prontas da galeria
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {IMAGE_PRESETS.map((preset) => {
                            const selected = itemImage === preset.url;
                            return (
                              <button
                                key={preset.url}
                                type="button"
                                onClick={() => {
                                  setItemImage(preset.url);
                                  setPreviewImgError(false);
                                  setImgUploadError('');
                                }}
                                title={preset.label}
                                className={`w-10 h-10 rounded-md overflow-hidden border-2 transition-all ${
                                  selected
                                    ? 'border-brand-600 ring-2 ring-brand-500/30'
                                    : 'border-slate-200 dark:border-slate-700 opacity-80 hover:opacity-100'
                                }`}
                              >
                                <img
                                  src={preset.url}
                                  alt={preset.label}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {imgUploadError && (
                    <p className="text-xs text-red-600 dark:text-red-400">
                      {imgUploadError}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      Grupos de Adicionais ({itemAddonGroups.length})
                    </p>
                    <button
                      type="button"
                      onClick={handleAddQuickAddonGroup}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar Grupo</span>
                    </button>
                  </div>

                  {itemAddonGroups.map((grp) => (
                    <div
                      key={grp.id}
                      className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          value={grp.title}
                          placeholder="Ex.: Ponto da carne, Acompanhamento, Molho..."
                          onChange={(e) =>
                            setItemAddonGroups((prev) =>
                              prev.map((g) =>
                                g.id === grp.id ? { ...g, title: e.target.value } : g,
                              ),
                            )
                          }
                          className="flex-1 px-2.5 py-1.5 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                        />
                        <button
                          type="button"
                          onClick={() => handleAddOptionToGroup(grp.id)}
                          className="px-2 py-1 text-[11px] font-medium text-brand-600 dark:text-brand-400 hover:underline whitespace-nowrap"
                        >
                          + Opção
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveAddonGroup(grp.id)}
                          aria-label={`Remover grupo ${grp.title}`}
                          title="Remover grupo"
                          className="p-1 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/80 dark:border-slate-800/80 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <div
                            role="group"
                            aria-label={`Regra de obrigatoriedade de ${grp.title}`}
                            className="inline-flex items-center gap-0.5 p-0.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                          >
                            <button
                              type="button"
                              onClick={() => handleSetGroupRequired(grp.id, false)}
                              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                                !grp.required
                                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              Opcional
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetGroupRequired(grp.id, true)}
                              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                                grp.required
                                  ? 'bg-brand-600 text-white'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              Obrigatório
                            </button>
                          </div>

                          {grp.required && (
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                              <span>Mín.</span>
                              <input
                                type="number"
                                min={1}
                                max={Math.max(1, grp.maxSelect)}
                                value={Math.max(1, grp.minSelect || 1)}
                                onChange={(e) =>
                                  handleSetGroupMinSelect(grp.id, e.target.value)
                                }
                                aria-label={`Mínimo de opções em ${grp.title}`}
                                className="w-14 px-2 py-1 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                              />
                            </label>
                          )}

                          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                            <span>Máx. opções</span>
                            <input
                              type="number"
                              min={1}
                              max={20}
                              value={Math.max(1, grp.maxSelect || 1)}
                              onChange={(e) =>
                                handleSetGroupMaxSelect(grp.id, e.target.value)
                              }
                              aria-label={`Máximo de opções em ${grp.title}`}
                              className="w-14 px-2 py-1 text-xs font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                            />
                          </label>
                        </div>

                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatAddonGroupRule(grp)}
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        {grp.options.map((opt) => (
                          <div key={opt.id} className="flex items-center gap-2 text-xs">
                            <input
                              value={opt.name}
                              placeholder="Nome da opção"
                              onChange={(e) =>
                                setItemAddonGroups((prev) =>
                                  prev.map((g) =>
                                    g.id !== grp.id
                                      ? g
                                      : {
                                          ...g,
                                          options: g.options.map((o) =>
                                            o.id === opt.id
                                              ? { ...o, name: e.target.value }
                                              : o,
                                          ),
                                        },
                                  ),
                                )
                              }
                              className="flex-1 px-2 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                            />
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              value={opt.price}
                              aria-label={`Preço adicional de ${opt.name}`}
                              onChange={(e) =>
                                setItemAddonGroups((prev) =>
                                  prev.map((g) =>
                                    g.id !== grp.id
                                      ? g
                                      : {
                                          ...g,
                                          options: g.options.map((o) =>
                                            o.id === opt.id
                                              ? {
                                                  ...o,
                                                  price: Math.max(
                                                    0,
                                                    Number(e.target.value) || 0,
                                                  ),
                                                }
                                              : o,
                                          ),
                                        },
                                  ),
                                )
                              }
                              className="w-20 px-2 py-1 font-mono-tabular bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleAddonAvailability(grp.id, opt.id)
                              }
                              className={`px-2 py-1 rounded-md border text-[11px] font-medium ${
                                opt.available
                                  ? 'text-emerald-700 border-emerald-200 dark:text-emerald-400 dark:border-emerald-800'
                                  : 'text-amber-700 border-amber-200 dark:text-amber-400 dark:border-amber-800'
                              }`}
                            >
                              {opt.available ? 'Ativo' : 'Pausado'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleRemoveOptionFromGroup(grp.id, opt.id)
                              }
                              aria-label={`Remover opção ${opt.name}`}
                              title="Remover opção"
                              className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setItemModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingItem}
                  className="px-4 py-2 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-lg disabled:opacity-60"
                >
                  {savingItem ? 'Salvando...' : 'Salvar Prato'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
