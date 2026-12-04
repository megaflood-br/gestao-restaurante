'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  QrCode,
  ScanLine,
  Volume2,
  X,
  AlertCircle,
} from 'lucide-react';
import jsQR from 'jsqr';
import { authFetch } from '@/lib/auth-client';
import type { Order, StockIngredient, StockMovement, WhatsappLog } from '@/types/delivery';

export interface KitchenScanSuccessPayload {
  order: Order;
  alreadyReady: boolean;
  message: string;
  customerWhatsappStatus?: 'enviada' | 'simulada' | 'erro' | 'ignorado';
  notifiedCouriers?: Array<{
    id: string;
    name: string;
    status: 'enviada' | 'simulada' | 'erro';
  }>;
  whatsappLogs?: WhatsappLog[];
  stockMovements?: StockMovement[];
  ingredients?: StockIngredient[];
}

interface KitchenQrScannerBarProps {
  actorName?: string;
  compact?: boolean;
  onOrderScanned: (payload: KitchenScanSuccessPayload) => void;
}

function playScanBeep(kind: 'success' | 'info' | 'error') {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes =
      kind === 'success'
        ? [
            { freq: 880, start: 0, dur: 0.09 },
            { freq: 1318.5, start: 0.1, dur: 0.14 },
          ]
        : kind === 'info'
          ? [{ freq: 660, start: 0, dur: 0.11 }]
          : [
              { freq: 310, start: 0, dur: 0.12 },
              { freq: 240, start: 0.14, dur: 0.18 },
            ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'error' ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(n.freq, ctx.currentTime + n.start);
      gain.gain.setValueAtTime(0.12, ctx.currentTime + n.start);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        ctx.currentTime + n.start + n.dur,
      );
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + n.start);
      osc.stop(ctx.currentTime + n.start + n.dur + 0.02);
    }
  } catch {
    // ignore audio block
  }
}

export function KitchenQrScannerBar({
  actorName = 'Cozinha',
  compact = false,
  onOrderScanned,
}: KitchenQrScannerBarProps) {
  const [scanInput, setScanInput] = useState('');
  const [autoCapture, setAutoCapture] = useState(true);
  const [busy, setBusy] = useState(false);
  const [resultBanner, setResultBanner] = useState<{
    type: 'success' | 'info' | 'error';
    title: string;
    details?: string;
  } | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const processingRef = useRef(false);
  const lastScannedCodeRef = useRef<{ code: string; at: number } | null>(null);
  const onOrderScannedRef = useRef(onOrderScanned);

  useEffect(() => {
    onOrderScannedRef.current = onOrderScanned;
  }, [onOrderScanned]);

  const submitScannedCode = useCallback(
    async (rawCode: string) => {
      const trimmed = rawCode.trim();
      if (!trimmed || processingRef.current) return;

      // Guard against duplicate rapid-fire scans within 2s
      const last = lastScannedCodeRef.current;
      if (last && last.code === trimmed && Date.now() - last.at < 2000) {
        return;
      }

      processingRef.current = true;
      lastScannedCodeRef.current = { code: trimmed, at: Date.now() };
      setBusy(true);
      setScanInput('');

      try {
        const res = await authFetch('/api/orders/kitchen-scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: trimmed,
            scannedBy: actorName,
          }),
        });
        const data = (await res.json()) as {
          ok: boolean;
          alreadyReady?: boolean;
          order?: Order;
          message?: string;
          error?: string;
          customerWhatsappStatus?: 'enviada' | 'simulada' | 'erro' | 'ignorado';
          notifiedCouriers?: Array<{
            id: string;
            name: string;
            status: 'enviada' | 'simulada' | 'erro';
          }>;
          whatsappLogs?: WhatsappLog[];
          stockMovements?: StockMovement[];
          ingredients?: StockIngredient[];
        };

        if (!res.ok || !data.ok || !data.order) {
          playScanBeep('error');
          setResultBanner({
            type: 'error',
            title: data.error || 'Não foi possível localizar o pedido.',
            details: `Código lido: ${trimmed}`,
          });
          return;
        }

        if (data.alreadyReady) {
          playScanBeep('info');
          setResultBanner({
            type: 'info',
            title: data.message || `Pedido #${data.order.orderNumber} já está pronto.`,
          });
        } else {
          playScanBeep('success');
          const parts: string[] = [];
          if (data.order.deliveryMode === 'entrega') {
            if (data.notifiedCouriers && data.notifiedCouriers.length > 0) {
              const names = data.notifiedCouriers.map((c) => c.name).join(', ');
              parts.push(`Motoboy avisado (${names} + painel em tempo real)`);
            } else {
              parts.push('Liberado no painel do Motoboy em tempo real');
            }
          } else {
            parts.push('Liberado para retirada no balcão');
          }

          if (data.customerWhatsappStatus === 'enviada') {
            parts.push(`WhatsApp enviado para ${data.order.customerName}`);
          } else if (data.customerWhatsappStatus === 'simulada') {
            parts.push(`Aviso WhatsApp registrado (modo simulador)`);
          } else if (data.customerWhatsappStatus === 'erro') {
            parts.push(`Falha ao disparar WhatsApp ao cliente`);
          }

          setResultBanner({
            type: 'success',
            title: `Pedido #${data.order.orderNumber} finalizado na cozinha!`,
            details: parts.join(' · '),
          });
        }

        onOrderScannedRef.current({
          order: data.order,
          alreadyReady: Boolean(data.alreadyReady),
          message:
            data.message ||
            `Pedido #${data.order.orderNumber} marcado como pronto.`,
          customerWhatsappStatus: data.customerWhatsappStatus,
          notifiedCouriers: data.notifiedCouriers,
          whatsappLogs: data.whatsappLogs,
          stockMovements: data.stockMovements,
          ingredients: data.ingredients,
        });
      } catch {
        playScanBeep('error');
        setResultBanner({
          type: 'error',
          title: 'Erro de comunicação ao registrar leitura do QR Code.',
        });
      } finally {
        processingRef.current = false;
        setBusy(false);
        if (autoCapture) {
          setTimeout(() => inputRef.current?.focus(), 60);
        }
      }
    },
    [actorName, autoCapture],
  );

  // Global USB/Bluetooth barcode/QR gun wedge listener when autoCapture is ON
  useEffect(() => {
    if (!autoCapture || cameraOpen) return;
    let buffer = '';
    let lastKeyTime = 0;

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      // Do not hijack typing when the user is actively typing in another input/textarea/select
      if (
        target &&
        target !== inputRef.current &&
        (tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (target === inputRef.current) return;

      const now = Date.now();
      if (now - lastKeyTime > 120) {
        buffer = '';
      }
      lastKeyTime = now;

      if (e.key === 'Enter') {
        if (buffer.trim().length >= 3) {
          e.preventDefault();
          const captured = buffer;
          buffer = '';
          void submitScannedCode(captured);
        } else {
          buffer = '';
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [autoCapture, cameraOpen, submitScannedCode]);

  // Camera QR Scanner using getUserMedia + jsQR
  useEffect(() => {
    if (!cameraOpen) return;
    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;

    async function startCamera() {
      setCameraError(null);
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setCameraError(
          'Câmera não disponível neste navegador ou conexão sem HTTPS.',
        );
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
        }

        const scanFrame = () => {
          if (!active) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (v && c && v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth > 0) {
            c.width = v.videoWidth;
            c.height = v.videoHeight;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imgData = ctx.getImageData(0, 0, c.width, c.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (decoded?.data) {
                setCameraOpen(false);
                void submitScannedCode(decoded.data);
                return;
              }
            }
          }
          rafId = requestAnimationFrame(scanFrame);
        };

        rafId = requestAnimationFrame(scanFrame);
      } catch {
        if (active) {
          setCameraError(
            'Permissão da câmera negada ou nenhuma câmera encontrada. Você ainda pode usar o leitor USB/Bluetooth ou digitar o nº do pedido.',
          );
        }
      }
    }

    void startCamera();

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [cameraOpen, submitScannedCode]);

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!scanInput.trim()) return;
    void submitScannedCode(scanInput);
  };

  return (
    <div className="space-y-3">
      <div
        className={`bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-xl ${
          compact ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'
        } space-y-3`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 flex items-center justify-center text-brand-600 dark:text-brand-400 shrink-0">
              <QrCode className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                <span>Leitor de QR Code da Cozinha</span>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                    autoCapture
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Volume2 className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {autoCapture
                      ? 'Leitor USB/Bluetooth pronto'
                      : 'Captura automática pausada'}
                  </span>
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ao bipar o QR Code da comanda impressa, o pedido vai para <strong>Pronto</strong>, avisa o <strong>Motoboy</strong> e envia <strong>WhatsApp ao cliente</strong>.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAutoCapture((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                autoCapture
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                  : 'bg-white text-slate-600 border-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700'
              }`}
            >
              {autoCapture ? 'Auto-Leitor: ON' : 'Auto-Leitor: OFF'}
            </button>
            <button
              type="button"
              onClick={() => setCameraOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white rounded-lg whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Ler com Câmera</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmitForm} className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <ScanLine
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="text"
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              disabled={busy}
              placeholder="Bipe o QR Code no leitor ou digite o nº do pedido (ex.: 1045) e aperte Enter..."
              aria-label="Código QR da comanda ou número do pedido"
              className="w-full pl-9 pr-3 py-2.5 text-sm font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white focus:outline-2 focus:outline-brand-600"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !scanInput.trim()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            <span>{busy ? 'Finalizando...' : 'Finalizar Pedido'}</span>
          </button>
        </form>
      </div>

      {resultBanner && (
        <div
          role="status"
          className={`px-4 py-3 rounded-xl border text-xs flex items-start justify-between gap-3 ${
            resultBanner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : resultBanner.type === 'info'
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {resultBanner.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-0.5">
              <p className="font-bold">{resultBanner.title}</p>
              {resultBanner.details && (
                <p className="opacity-90">{resultBanner.details}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setResultBanner(null)}
            aria-label="Fechar aviso de leitura"
            className="p-1 opacity-70 hover:opacity-100 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {cameraOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kitchen-camera-qr-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/75"
            onClick={() => setCameraOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3
                id="kitchen-camera-qr-title"
                className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2"
              >
                <Camera className="w-4 h-4 text-brand-600" aria-hidden="true" />
                <span>Aponte para o QR Code da Comanda</span>
              </h3>
              <button
                type="button"
                onClick={() => setCameraOpen(false)}
                aria-label="Fechar câmera"
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {cameraError ? (
                <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-200">
                  {cameraError}
                </div>
              ) : (
                <div className="relative aspect-square w-full rounded-lg overflow-hidden bg-slate-950 border border-slate-800">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="w-full h-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-52 h-52 border-2 border-emerald-400 rounded-xl shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
                  </div>
                </div>
              )}
              <canvas ref={canvasRef} className="hidden" />
              <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
                Assim que o QR Code for reconhecido, o pedido é finalizado e o motoboy + cliente são avisados automaticamente.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
