import { NextRequest, NextResponse } from 'next/server';
import { Type } from '@google/genai';
import { requireAuth } from '@/lib/auth-server';
import { createGeminiClient } from '@/lib/gemini-client';
import { getDeliveryStore } from '@/lib/server-store';
import { withTenantHandler } from '@/lib/tenant-request';
import type { StockUnit } from '@/types/delivery';

export const dynamic = 'force-dynamic';

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const VALID_UNITS = new Set<StockUnit>(['kg', 'g', 'L', 'ml', 'un']);
const MAX_BASE64_LENGTH = 8_000_000; // ~6MB binary image

export interface ScannedReceiptItem {
  id: string;
  rawDescription: string;
  suggestedName: string;
  category: string;
  quantity: number;
  unit: StockUnit;
  unitCost: number;
  totalCost: number;
  matchedIngredientId: string | null;
  matchConfidence: 'alta' | 'media' | 'novo';
  notes?: string;
}

export interface ScannedReceiptResult {
  supplierName: string;
  invoiceNumber: string;
  purchaseDate: string;
  totalAmount: number;
  items: ScannedReceiptItem[];
}

function normalizeUnit(raw: unknown): StockUnit {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (clean === 'kg' || clean === 'quilo' || clean === 'kilo') return 'kg';
  if (clean === 'g' || clean === 'gr' || clean === 'grama' || clean === 'gramas') return 'g';
  if (clean === 'l' || clean === 'lt' || clean === 'litro' || clean === 'litros') return 'L';
  if (clean === 'ml' || clean === 'mililitro') return 'ml';
  if (VALID_UNITS.has(raw as StockUnit)) return raw as StockUnit;
  return 'un';
}

function extractBase64Payload(body: {
  imageDataUrl?: string;
  imageBase64?: string;
  mimeType?: string;
}): { mimeType: string; data: string } | null {
  if (typeof body.imageDataUrl === 'string' && body.imageDataUrl.trim()) {
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(
      body.imageDataUrl.trim(),
    );
    if (!match) return null;
    const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const data = match[2].replace(/\s+/g, '');
    if (!ALLOWED_MIMES.has(mime) || data.length === 0 || data.length > MAX_BASE64_LENGTH) {
      return null;
    }
    return { mimeType: mime, data };
  }

  if (typeof body.imageBase64 === 'string' && typeof body.mimeType === 'string') {
    const mime =
      body.mimeType.trim().toLowerCase() === 'image/jpg'
        ? 'image/jpeg'
        : body.mimeType.trim().toLowerCase();
    const data = body.imageBase64.replace(/\s+/g, '');
    if (!ALLOWED_MIMES.has(mime) || data.length === 0 || data.length > MAX_BASE64_LENGTH) {
      return null;
    }
    return { mimeType: mime, data };
  }

  return null;
}

async function handlePOST(request: NextRequest) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  const ai = createGeminiClient();
  if (!ai) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'Serviço de leitura de nota fiscal não configurado (GEMINI_API_KEY ausente no servidor). Configure a chave em Settings > Secrets ou no .env.local.',
      },
      { status: 503 },
    );
  }

  let body: {
    imageDataUrl?: string;
    imageBase64?: string;
    mimeType?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Payload inválido.' },
      { status: 400 },
    );
  }

  const image = extractBase64Payload(body);
  if (!image) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'Imagem inválida. Envie uma foto nítida do cupom fiscal ou NF-e em JPG, PNG ou WebP (até 6 MB).',
      },
      { status: 400 },
    );
  }

  const db = getDeliveryStore();
  const existingCatalog = db.ingredients.map((ing) => ({
    id: ing.id,
    name: ing.name,
    category: ing.category,
    unit: ing.unit,
  }));

  const catalogContext =
    existingCatalog.length > 0
      ? JSON.stringify(existingCatalog)
      : '[]';

  const systemInstruction = [
    'Você é um especialista brasileiro em leitura óptica (OCR) de cupons fiscais (NFC-e, SAT, CF-e) e Notas Fiscais Eletrônicas (NF-e / DANFE) de supermercados, açougues, hortifrutis e atacadistas para controle de estoque de restaurantes.',
    'Analise a imagem enviada e extraia TODOS os itens comprados (insumos, alimentos, bebidas, embalagens, limpeza). Ignore linhas de subtotal, troco, pagamento, tributos e descontos globais.',
    'Para cada item:',
    '- Converta abreviações de cupom fiscal (ex.: "CARNE PATINHO KG", "QJO MUSSARELA PC 2KG", "TOMATE ITALIANO", "OLEO SOJA 900ML") para um nome limpo em português em suggestedName.',
    '- Normalize unit estritamente para uma destas 5 unidades: "kg", "g", "L", "ml" ou "un".',
    '- Se o item no cupom for vendido em peso/volume explícito na descrição (ex.: "2 UN x FARINHA 5KG"), calcule a quantidade total real na unidade útil para estoque (ex.: 10 kg) e ajuste o unitCost correspondente (totalCost / quantity), explicando brevemente em notes.',
    '- Compare cada item com o catálogo de insumos já cadastrados no restaurante fornecido abaixo. Se houver correspondência real, preencha matchedIngredientId com o "id" exato do catálogo e matchConfidence como "alta" ou "media". Caso seja um insumo que ainda não existe no catálogo, deixe matchedIngredientId como string vazia "" e matchConfidence como "novo".',
    '- Retorne purchaseDate no formato YYYY-MM-DD (se não visível na foto, deixe string vazia "").',
    '- Todos os valores numéricos (quantity, unitCost, totalCost, totalAmount) devem ser números positivos válidos (use ponto decimal).',
  ].join('\n');

  const promptText = `Extraia os dados da nota/cupom fiscal na imagem e faça o vínculo inteligente com os insumos já cadastrados neste restaurante:\n\nCatálogo atual de insumos do restaurante:\n${catalogContext}`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: image.mimeType,
              data: image.data,
            },
          },
          { text: promptText },
        ],
      },
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            supplierName: {
              type: Type.STRING,
              description: 'Nome do fornecedor, supermercado ou atacadista.',
            },
            invoiceNumber: {
              type: Type.STRING,
              description: 'Número do cupom fiscal, NFC-e ou NF-e, se visível.',
            },
            purchaseDate: {
              type: Type.STRING,
              description: 'Data da compra no formato YYYY-MM-DD, se visível.',
            },
            totalAmount: {
              type: Type.NUMBER,
              description: 'Valor total da nota/cupom em reais.',
            },
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  rawDescription: {
                    type: Type.STRING,
                    description: 'Texto original do item impresso no cupom.',
                  },
                  suggestedName: {
                    type: Type.STRING,
                    description: 'Nome limpo e legível do insumo em português.',
                  },
                  category: {
                    type: Type.STRING,
                    description:
                      'Categoria sugerida (ex.: Proteínas, Laticínios, Hortifruti, Secos e Grãos, Bebidas, Embalagens, Temperos, Insumos Gerais).',
                  },
                  quantity: {
                    type: Type.NUMBER,
                    description: 'Quantidade comprada na unidade normalizada.',
                  },
                  unit: {
                    type: Type.STRING,
                    description: 'Unidade normalizada: kg, g, L, ml ou un.',
                  },
                  unitCost: {
                    type: Type.NUMBER,
                    description: 'Custo unitário em reais correspondente à unidade.',
                  },
                  totalCost: {
                    type: Type.NUMBER,
                    description: 'Valor total do item em reais.',
                  },
                  matchedIngredientId: {
                    type: Type.STRING,
                    description:
                      'ID exato de um insumo do catálogo fornecido se corresponder, ou string vazia "" se for novo.',
                  },
                  matchConfidence: {
                    type: Type.STRING,
                    description: 'Confiança do vínculo: alta, media ou novo.',
                  },
                  notes: {
                    type: Type.STRING,
                    description: 'Observação curta sobre conversão de embalagem ou leitura.',
                  },
                },
                required: [
                  'rawDescription',
                  'suggestedName',
                  'category',
                  'quantity',
                  'unit',
                  'unitCost',
                  'totalCost',
                  'matchedIngredientId',
                  'matchConfidence',
                ],
              },
            },
          },
          required: ['supplierName', 'invoiceNumber', 'purchaseDate', 'totalAmount', 'items'],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Não foi possível ler os itens da imagem. Tente tirar uma foto mais iluminada e focada do cupom.',
        },
        { status: 422 },
      );
    }

    const parsed = JSON.parse(rawText) as {
      supplierName?: string;
      invoiceNumber?: string;
      purchaseDate?: string;
      totalAmount?: number;
      items?: Array<Record<string, unknown>>;
    };

    const existingIdSet = new Set(db.ingredients.map((i) => i.id));
    const todayIso = new Date().toISOString().slice(0, 10);

    const items: ScannedReceiptItem[] = (Array.isArray(parsed.items) ? parsed.items : [])
      .map((raw, idx): ScannedReceiptItem | null => {
        const qty = Math.max(0, Number(raw.quantity) || 0);
        if (qty <= 0) return null;
        const unit = normalizeUnit(raw.unit);
        const totalCost = Math.max(0, Number(raw.totalCost) || 0);
        let unitCost = Math.max(0, Number(raw.unitCost) || 0);
        if (unitCost === 0 && totalCost > 0 && qty > 0) {
          unitCost = Number((totalCost / qty).toFixed(4));
        }
        const computedTotal =
          totalCost > 0 ? Number(totalCost.toFixed(2)) : Number((qty * unitCost).toFixed(2));

        const rawMatchedId = String(raw.matchedIngredientId ?? '').trim();
        const validMatchedId =
          rawMatchedId && existingIdSet.has(rawMatchedId) ? rawMatchedId : null;

        const rawConf = String(raw.matchConfidence ?? '').toLowerCase();
        const matchConfidence: 'alta' | 'media' | 'novo' = validMatchedId
          ? rawConf === 'alta'
            ? 'alta'
            : 'media'
          : 'novo';

        return {
          id: `scan-item-${Date.now()}-${idx}`,
          rawDescription: String(raw.rawDescription ?? raw.suggestedName ?? '').trim().slice(0, 120),
          suggestedName: String(raw.suggestedName ?? raw.rawDescription ?? 'Insumo')
            .trim()
            .slice(0, 90),
          category: String(raw.category ?? 'Insumos Gerais').trim().slice(0, 50) || 'Insumos Gerais',
          quantity: Number(qty.toFixed(4)),
          unit,
          unitCost: Number(unitCost.toFixed(4)),
          totalCost: computedTotal,
          matchedIngredientId: validMatchedId,
          matchConfidence,
          notes: raw.notes ? String(raw.notes).trim().slice(0, 140) : undefined,
        };
      })
      .filter((x): x is ScannedReceiptItem => x !== null);

    if (items.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Nenhum item de compra foi identificado nesta imagem. Verifique se os produtos e valores estão legíveis na foto.',
        },
        { status: 422 },
      );
    }

    const itemsSum = items.reduce((acc, item) => acc + item.totalCost, 0);
    const parsedTotal = Number(parsed.totalAmount) || 0;
    const rawDate = String(parsed.purchaseDate ?? '').trim();
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayIso;

    const receipt: ScannedReceiptResult = {
      supplierName: String(parsed.supplierName ?? '').trim().slice(0, 90) || 'Fornecedor (Cupom/NF)',
      invoiceNumber: String(parsed.invoiceNumber ?? '').trim().slice(0, 40),
      purchaseDate: validDate,
      totalAmount: Number((parsedTotal > 0 ? parsedTotal : itemsSum).toFixed(2)),
      items,
    };

    return NextResponse.json({ ok: true, receipt });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const lower = message.toLowerCase();
    if (
      lower.includes('api_key_invalid') ||
      lower.includes('permission_denied') ||
      lower.includes('403') ||
      lower.includes('api key')
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Chave da API Gemini inválida ou sem permissão. Verifique GEMINI_API_KEY em Settings > Secrets.',
        },
        { status: 403 },
      );
    }
    if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
      return NextResponse.json(
        {
          ok: false,
          error:
            'Limite de uso da API Gemini atingido temporariamente. Aguarde alguns instantes ou verifique sua cota em Settings > Secrets.',
        },
        { status: 429 },
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error:
          'Falha ao processar a foto do cupom fiscal. Tente novamente com uma imagem mais nítida.',
      },
      { status: 500 },
    );
  }
}

export const POST = withTenantHandler(handlePOST);
