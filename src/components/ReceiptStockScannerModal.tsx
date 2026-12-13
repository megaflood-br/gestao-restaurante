'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '@/lib/auth-client';
import { formatCurrencyBRL } from '@/lib/formatters';
import { readAndCompressImage } from '@/lib/image-upload';
import {
  convertStockUnit,
  formatStockQty,
  getCompatibleUnits,
} from '@/lib/stock-engine';
import type {
  FinancialEntry,
  StockIngredient,
  StockMovement,
  StockUnit,
} from '@/types/delivery';
import type {
  ScannedReceiptItem,
  ScannedReceiptResult,
} from '@/app/api/stock/scan-receipt/route';

interface EditableReceiptRow {
  id: string;
  selected: boolean;
  rawDescription: string;
  mode: 'existing' | 'new';
  ingredientId: string;
  name: string;
  category: string;
  quantity: string;
  unit: StockUnit;
  unitCost: string;
  confidence: 'alta' | 'media' | 'novo';
  notes?: string;
}

interface ReceiptStockScannerModalProps {
  open: boolean;
  ingredients: StockIngredient[];
  onClose: () => void;
  onCommitted: (payload: {
    ingredients: StockIngredient[];
    newMovements: StockMovement[];
    createdCount: number;
    updatedCount: number;
    financialEntry: FinancialEntry | null;
  }) => void;
}

export function ReceiptStockScannerModal({
  open,
  ingredients,
  onClose,
  onCommitted,
}: ReceiptStockScannerModalProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [supplierName, setSupplierName] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [totalAmount, setTotalAmount] = useState('');
  const [rows, setRows] = useState<EditableReceiptRow[]>([]);
  const [updateUnitCost, setUpdateUnitCost] = useState(true);
  const [recordFinancialEntry, setRecordFinancialEntry] = useState(true);
  const [scannedOnce, setScannedOnce] = useState(false);

  const ingredientMap = useMemo(
    () => new Map(ingredients.map((i) => [i.id, i])),
    [ingredients],
  );

  const selectedRows = useMemo(
    () => rows.filter((r) => r.selected && (Number(r.quantity) || 0) > 0),
    [rows],
  );

  const selectedTotalComputed = useMemo(
    () =>
      selectedRows.reduce((sum, r) => {
        const qty = Number(r.quantity) || 0;
        const cost = Number(r.unitCost) || 0;
        return sum + qty * cost;
      }, 0),
    [selectedRows],
  );

  if (!open) return null;

  const resetAll = () => {
    setPreviewUrl(null);
    setScanning(false);
    setCommitting(false);
    setError(null);
    setSupplierName('');
    setInvoiceNumber('');
    setPurchaseDate(new Date().toISOString().slice(0, 10));
    setTotalAmount('');
    setRows([]);
    setScannedOnce(false);
  };

  const handleClose = () => {
    if (scanning || committing) return;
    resetAll();
    onClose();
  };

  const scanImageDataUrl = async (dataUrl: string) => {
    setError(null);
    setScanning(true);
    try {
      const res = await authFetch('/api/stock/scan-receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: dataUrl }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        receipt?: ScannedReceiptResult;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.receipt) {
        setError(
          data.error ||
            'Não foi possível ler o cupom fiscal. Tente outra foto mais nítida.',
        );
        return;
      }

      const r = data.receipt;
      setSupplierName(r.supplierName);
      setInvoiceNumber(r.invoiceNumber);
      setPurchaseDate(r.purchaseDate || new Date().toISOString().slice(0, 10));
      setTotalAmount(r.totalAmount > 0 ? String(r.totalAmount) : '');

      const mappedRows: EditableReceiptRow[] = r.items.map(
        (item: ScannedReceiptItem) => ({
          id: item.id,
          selected: true,
          rawDescription: item.rawDescription,
          mode: item.matchedIngredientId ? 'existing' : 'new',
          ingredientId: item.matchedIngredientId ?? '',
          name: item.suggestedName,
          category: item.category || 'Insumos Gerais',
          quantity: String(item.quantity),
          unit: item.unit,
          unitCost: item.unitCost > 0 ? String(Number(item.unitCost.toFixed(2))) : '0',
          confidence: item.matchConfidence,
          notes: item.notes,
        }),
      );

      setRows(mappedRows);
      setScannedOnce(true);
    } catch {
      setError(
        'Erro de comunicação ao analisar a foto. Verifique sua conexão e tente novamente.',
      );
    } finally {
      setScanning(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      // High-res JPEG keeps small thermal receipt letters sharp while keeping upload fast
      const compressed = await readAndCompressImage(file, {
        maxWidth: 1600,
        maxHeight: 2400,
        quality: 0.88,
      });
      setPreviewUrl(compressed);
      await scanImageDataUrl(compressed);
    } catch {
      setError(
        'Não foi possível ler o arquivo de imagem. Use uma foto JPG, PNG ou WebP.',
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleAddEmptyRow = () => {
    setRows((prev) => [
      ...prev,
      {
        id: `manual-${Date.now()}`,
        selected: true,
        rawDescription: 'Adicionado manualmente',
        mode: ingredients[0] ? 'existing' : 'new',
        ingredientId: ingredients[0]?.id ?? '',
        name: ingredients[0]?.name ?? 'Novo Insumo',
        category: 'Insumos Gerais',
        quantity: '1',
        unit: ingredients[0]?.unit ?? 'kg',
        unitCost: '0',
        confidence: 'novo',
      },
    ]);
  };

  const handleCommitReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedRows.length === 0) {
      setError('Selecione pelo menos um item com quantidade maior que zero.');
      return;
    }

    setCommitting(true);
    setError(null);
    try {
      const payloadItems = selectedRows.map((row) => ({
        mode: row.mode === 'existing' && row.ingredientId ? 'existing' : 'new',
        ingredientId:
          row.mode === 'existing' && row.ingredientId
            ? row.ingredientId
            : undefined,
        name: row.name.trim() || row.rawDescription || 'Insumo',
        category: row.category.trim() || 'Insumos Gerais',
        quantity: Math.max(0, Number(row.quantity.replace(',', '.')) || 0),
        unit: row.unit,
        unitCost: Math.max(0, Number(row.unitCost.replace(',', '.')) || 0),
      }));

      const parsedTotal = Number(totalAmount.replace(',', '.'));

      const res = await authFetch('/api/stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'batch_receipt_entry',
          supplierName: supplierName.trim() || 'Fornecedor (Cupom/NF)',
          invoiceNumber: invoiceNumber.trim(),
          purchaseDate,
          updateUnitCost,
          recordFinancialEntry,
          totalAmount:
            Number.isFinite(parsedTotal) && parsedTotal > 0
              ? parsedTotal
              : Number(selectedTotalComputed.toFixed(2)),
          items: payloadItems,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        ingredients?: StockIngredient[];
        newMovements?: StockMovement[];
        createdCount?: number;
        updatedCount?: number;
        financialEntry?: FinancialEntry | null;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.ingredients) {
        setError(data.error || 'Erro ao lançar entrada no estoque.');
        return;
      }

      onCommitted({
        ingredients: data.ingredients,
        newMovements: data.newMovements ?? [],
        createdCount: data.createdCount ?? 0,
        updatedCount: data.updatedCount ?? 0,
        financialEntry: data.financialEntry ?? null,
      });
      resetAll();
      onClose();
    } catch {
      setError('Falha ao confirmar entrada no servidor.');
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Entrada de insumos por foto de cupom fiscal ou NF"
    >
      <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                Entrada Automática por Foto (Cupom Fiscal / NF-e)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Tire foto ou envie o cupom do mercado/fornecedor para ler itens, quantidades e custos automaticamente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={scanning || committing}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Hidden file inputs */}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFileChange}
            className="hidden"
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            className="hidden"
          />

          {/* Upload / Capture Zone */}
          {!scannedOnce && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
              <div className="md:col-span-7 border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-xl p-6 sm:p-8 text-center space-y-4 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="w-12 h-12 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mx-auto flex items-center justify-center text-brand-600 dark:text-brand-400">
                  {scanning ? (
                    <Loader2 className="w-6 h-6 animate-spin" />
                  ) : (
                    <FileText className="w-6 h-6" />
                  )}
                </div>

                {scanning ? (
                  <div className="space-y-1.5">
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      Lendo cupom fiscal e vinculando insumos...
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Identificando fornecedor, produtos, quantidades, unidades e custos unitários.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1">
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        Fotografe ou envie o Cupom Fiscal / DANFE
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Funciona com NFC-e térmica de supermercado, atacadista, açougue, hortifruti ou NF-e.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => cameraInputRef.current?.click()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold transition-colors"
                      >
                        <Camera className="w-4 h-4" />
                        <span>Tirar Foto Agora</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => galleryInputRef.current?.click()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold transition-colors"
                      >
                        <ImageIcon className="w-4 h-4" />
                        <span>Escolher Foto / Print</span>
                      </button>
                    </div>
                  </>
                )}
              </div>

              <div className="md:col-span-5 space-y-3">
                {previewUrl ? (
                  <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 max-h-64 flex items-center justify-center">
                    <img
                      src={previewUrl}
                      alt="Prévia do cupom fiscal"
                      className="max-h-64 w-auto object-contain"
                    />
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 bg-white dark:bg-slate-900/40 text-xs text-slate-600 dark:text-slate-300">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Dicas para leitura perfeita:
                    </p>
                    <ul className="space-y-1.5 list-disc pl-4">
                      <li>Apoie o cupom em uma superfície plana e bem iluminada.</li>
                      <li>Enquadre a lista completa de produtos, quantidades e valores.</li>
                      <li>Você poderá conferir, ajustar unidades ou desmarcar itens antes de dar entrada.</li>
                    </ul>
                  </div>
                )}

                {previewUrl && !scanning && (
                  <button
                    type="button"
                    onClick={() => void scanImageDataUrl(previewUrl)}
                    className="w-full py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Tentar ler novamente</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Review & Confirm Extracted Items */}
          {scannedOnce && (
            <form id="receipt-commit-form" onSubmit={handleCommitReceipt} className="space-y-5">
              {/* Receipt Metadata Bar */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {previewUrl && (
                  <div className="lg:col-span-2 flex flex-col items-center gap-2">
                    <div className="w-full h-24 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 flex items-center justify-center">
                      <img
                        src={previewUrl}
                        alt="Cupom"
                        className="h-full w-auto object-contain"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      disabled={scanning}
                      className="text-[11px] font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                    >
                      Trocar foto
                    </button>
                  </div>
                )}

                <div
                  className={`${
                    previewUrl ? 'lg:col-span-10' : 'lg:col-span-12'
                  } grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-4`}
                >
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                      Fornecedor / Mercado
                    </label>
                    <input
                      type="text"
                      value={supplierName}
                      onChange={(e) => setSupplierName(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      placeholder="Ex.: Atacadão"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                      Nº NF / Cupom
                    </label>
                    <input
                      type="text"
                      value={invoiceNumber}
                      onChange={(e) => setInvoiceNumber(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono-tabular rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      placeholder="Opcional"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                      Data da Compra
                    </label>
                    <input
                      type="date"
                      value={purchaseDate}
                      onChange={(e) => setPurchaseDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono-tabular rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                      Total da Nota (R$)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={totalAmount}
                      onChange={(e) => setTotalAmount(e.target.value)}
                      placeholder={selectedTotalComputed.toFixed(2)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono-tabular font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              {/* Extracted Items Table */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Itens identificados no cupom ({selectedRows.length} de {rows.length} selecionados · Subtotal {formatCurrencyBRL(selectedTotalComputed)})
                  </div>
                  <button
                    type="button"
                    onClick={handleAddEmptyRow}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Adicionar linha</span>
                  </button>
                </div>

                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-3 w-8"></th>
                        <th className="py-2.5 px-3">Item Lido no Cupom</th>
                        <th className="py-2.5 px-3">Destino no Estoque</th>
                        <th className="py-2.5 px-3">Qtd. / Unid.</th>
                        <th className="py-2.5 px-3">Custo Unit. (R$)</th>
                        <th className="py-2.5 px-3 text-right">Total</th>
                        <th className="py-2.5 px-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {rows.map((row) => {
                        const linkedIng =
                          row.mode === 'existing' && row.ingredientId
                            ? ingredientMap.get(row.ingredientId)
                            : undefined;
                        const qtyNum = Number(row.quantity.replace(',', '.')) || 0;
                        const costNum = Number(row.unitCost.replace(',', '.')) || 0;
                        const lineTotal = qtyNum * costNum;

                        let conversionPreview: string | null = null;
                        if (linkedIng && linkedIng.unit !== row.unit) {
                          if (getCompatibleUnits(linkedIng.unit).includes(row.unit)) {
                            const conv = convertStockUnit(
                              qtyNum,
                              row.unit,
                              linkedIng.unit,
                            );
                            conversionPreview = `Entrará +${formatStockQty(conv, linkedIng.unit)}`;
                          } else {
                            conversionPreview = `Atenção: estoque está em ${linkedIng.unit}`;
                          }
                        }

                        return (
                          <tr
                            key={row.id}
                            className={
                              row.selected
                                ? 'bg-white dark:bg-transparent'
                                : 'bg-slate-50/70 dark:bg-slate-900/30 opacity-55'
                            }
                          >
                            <td className="py-2.5 px-3 align-top">
                              <input
                                type="checkbox"
                                checked={row.selected}
                                onChange={(e) =>
                                  setRows((prev) =>
                                    prev.map((r) =>
                                      r.id === row.id
                                        ? { ...r, selected: e.target.checked }
                                        : r,
                                    ),
                                  )
                                }
                                className="mt-1 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                              />
                            </td>

                            <td className="py-2.5 px-3 align-top min-w-[160px]">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {row.rawDescription}
                              </div>
                              {row.notes && (
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {row.notes}
                                </div>
                              )}
                              {row.mode === 'existing' && row.confidence !== 'novo' && (
                                <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
                                  Vínculo sugerido ({row.confidence})
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-3 align-top min-w-[220px] space-y-1.5">
                              <select
                                value={row.mode === 'new' ? '__new__' : row.ingredientId}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === '__new__') {
                                    setRows((prev) =>
                                      prev.map((r) =>
                                        r.id === row.id
                                          ? {
                                              ...r,
                                              mode: 'new',
                                              ingredientId: '',
                                              confidence: 'novo',
                                            }
                                          : r,
                                      ),
                                    );
                                  } else {
                                    setRows((prev) =>
                                      prev.map((r) =>
                                        r.id === row.id
                                          ? {
                                              ...r,
                                              mode: 'existing',
                                              ingredientId: val,
                                            }
                                          : r,
                                      ),
                                    );
                                  }
                                }}
                                className="w-full px-2 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                              >
                                <option value="__new__">
                                  + Criar como novo insumo
                                </option>
                                {ingredients.map((ing) => (
                                  <option key={ing.id} value={ing.id}>
                                    {ing.name} ({ing.unit})
                                  </option>
                                ))}
                              </select>

                              {row.mode === 'new' && (
                                <div className="flex gap-1.5">
                                  <input
                                    type="text"
                                    value={row.name}
                                    onChange={(e) =>
                                      setRows((prev) =>
                                        prev.map((r) =>
                                          r.id === row.id
                                            ? { ...r, name: e.target.value }
                                            : r,
                                        ),
                                      )
                                    }
                                    placeholder="Nome do novo insumo"
                                    className="flex-1 px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                  />
                                  <input
                                    type="text"
                                    value={row.category}
                                    onChange={(e) =>
                                      setRows((prev) =>
                                        prev.map((r) =>
                                          r.id === row.id
                                            ? { ...r, category: e.target.value }
                                            : r,
                                        ),
                                      )
                                    }
                                    placeholder="Categoria"
                                    className="w-24 px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                  />
                                </div>
                              )}

                              {conversionPreview && (
                                <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                                  {conversionPreview}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-3 align-top whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={row.quantity}
                                  onChange={(e) =>
                                    setRows((prev) =>
                                      prev.map((r) =>
                                        r.id === row.id
                                          ? { ...r, quantity: e.target.value }
                                          : r,
                                      ),
                                    )
                                  }
                                  className="w-20 px-2 py-1.5 text-xs font-mono-tabular rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                />
                                <select
                                  value={row.unit}
                                  onChange={(e) =>
                                    setRows((prev) =>
                                      prev.map((r) =>
                                        r.id === row.id
                                          ? {
                                              ...r,
                                              unit: e.target.value as StockUnit,
                                            }
                                          : r,
                                      ),
                                    )
                                  }
                                  className="px-1.5 py-1.5 text-xs font-mono-tabular rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                                >
                                  <option value="kg">kg</option>
                                  <option value="g">g</option>
                                  <option value="L">L</option>
                                  <option value="ml">ml</option>
                                  <option value="un">un</option>
                                </select>
                              </div>
                            </td>

                            <td className="py-2.5 px-3 align-top whitespace-nowrap">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={row.unitCost}
                                onChange={(e) =>
                                  setRows((prev) =>
                                    prev.map((r) =>
                                      r.id === row.id
                                        ? { ...r, unitCost: e.target.value }
                                        : r,
                                    ),
                                  )
                                }
                                className="w-24 px-2 py-1.5 text-xs font-mono-tabular rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                              />
                            </td>

                            <td className="py-2.5 px-3 align-top text-right font-mono-tabular font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                              {formatCurrencyBRL(lineTotal)}
                            </td>

                            <td className="py-2.5 px-2 align-top text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setRows((prev) =>
                                    prev.filter((r) => r.id !== row.id),
                                  )
                                }
                                className="p-1 text-slate-400 hover:text-rose-600"
                                title="Remover linha"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Post-entry options */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={updateUnitCost}
                    onChange={(e) => setUpdateUnitCost(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  <span>
                    <strong className="text-slate-900 dark:text-white block">
                      Atualizar custo unitário (CMV)
                    </strong>
                    <span className="text-slate-500 dark:text-slate-400">
                      Recalcula o preço de custo dos insumos vinculados conforme esta nota.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={recordFinancialEntry}
                    onChange={(e) => setRecordFinancialEntry(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  <span>
                    <strong className="text-slate-900 dark:text-white block">
                      Lançar compra no Financeiro / DRE
                    </strong>
                    <span className="text-slate-500 dark:text-slate-400">
                      Registra automaticamente uma despesa em Compra de Insumos.
                    </span>
                  </span>
                </label>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            disabled={scanning || committing}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800"
          >
            Cancelar
          </button>

          {scannedOnce && (
            <button
              type="submit"
              form="receipt-commit-form"
              disabled={committing || selectedRows.length === 0}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold disabled:opacity-60 transition-colors"
            >
              {committing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Registrando entrada...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    Confirmar Entrada no Estoque ({selectedRows.length}{' '}
                    {selectedRows.length === 1 ? 'item' : 'itens'})
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
