'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import type * as LeafletNS from 'leaflet';
import {
  Bike,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Package,
  Radio,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import {
  formatCurrencyBRL,
  formatTimeBR,
  getOrderPaymentLabel,
  ORDER_STATUS_META,
} from '@/lib/formatters';
import type {
  CourierLiveLocation,
  DeliveryMode,
  OrderStatus,
  PaymentMethod,
} from '@/types/delivery';

interface LatLng {
  lat: number;
  lng: number;
}

interface TrackedOrderPayload {
  ok?: boolean;
  error?: string;
  order?: {
    id: string;
    orderNumber: number;
    customerName: string;
    address: string;
    neighborhood: string;
    deliveryMode: DeliveryMode;
    paymentMethod: PaymentMethod;
    paymentMethodLabel?: string;
    total: number;
    status: OrderStatus;
    courierId?: string;
    createdAt: string;
    updatedAt: string;
  };
  store?: {
    name: string;
    address: string;
    neighborhood: string;
    latLng: LatLng | null;
  };
  destinationLatLng?: LatLng | null;
  courier?: {
    id: string;
    firstName: string;
    vehicle: string;
    hasLiveGps: boolean;
  } | null;
  courierLocation?: CourierLiveLocation | null;
  liveRoute?: {
    distanceKm: number;
    durationMinutes: number;
    pathCoords: Array<[number, number]>;
  } | null;
}

interface CustomerLiveTrackingMapProps {
  orderNumber: number;
}

const DEFAULT_CENTER: [number, number] = [-23.1171, -46.5503];

const DELIVERY_STEPS: Array<{ status: OrderStatus; label: string }> = [
  { status: 'pendente', label: 'Recebido' },
  { status: 'preparo', label: 'Preparando' },
  { status: 'pronto', label: 'Pronto' },
  { status: 'entrega', label: 'Em rota' },
  { status: 'finalizado', label: 'Entregue' },
];

const PICKUP_STEPS: Array<{ status: OrderStatus; label: string }> = [
  { status: 'pendente', label: 'Recebido' },
  { status: 'preparo', label: 'Preparando' },
  { status: 'pronto', label: 'Pronto p/ retirar' },
  { status: 'finalizado', label: 'Retirado' },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function formatSecondsAgo(iso: string, nowMs: number): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return 'agora';
  const sec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (sec < 10) return 'agora';
  if (sec < 60) return `há ${sec}s`;
  return `há ${Math.floor(sec / 60)} min`;
}

export function CustomerLiveTrackingMap({
  orderNumber,
}: CustomerLiveTrackingMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LeafletNS.Map | null>(null);
  const layerGroupRef = useRef<LeafletNS.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LeafletNS | null>(null);
  const hasFittedRef = useRef(false);

  const [mapReady, setMapReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tracking, setTracking] = useState<TrackedOrderPayload | null>(null);
  const [liveMoto, setLiveMoto] = useState<CourierLiveLocation | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const fetchTracking = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/couriers/location?orderNumber=${encodeURIComponent(String(orderNumber))}`,
        { cache: 'no-store' },
      );
      const data = (await res.json()) as TrackedOrderPayload;
      if (!res.ok || !data.ok || !data.order) {
        setError(data.error || 'Pedido não encontrado.');
        setTracking(null);
        setLiveMoto(null);
        return;
      }
      setError(null);
      setTracking(data);
      setLiveMoto(data.courierLocation ?? null);
    } catch {
      setError('Não foi possível consultar o pedido agora.');
    } finally {
      setLoading(false);
    }
  }, [orderNumber]);

  useEffect(() => {
    hasFittedRef.current = false;
    setLoading(true);
    void fetchTracking();
  }, [fetchTracking]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  const currentCourierId = tracking?.order?.courierId;
  const currentStatus = tracking?.order?.status;

  // Real-time SSE listener for status updates + live motorcycle movement
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/orders/events');

    const handleOrderUpdated = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data) as {
          order?: { orderNumber?: number };
        };
        if (data.order?.orderNumber === orderNumber) {
          void fetchTracking();
        }
      } catch {
        // Ignore
      }
    };

    const handleCourierLocation = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data) as {
          courierLocation?: CourierLiveLocation;
        };
        const loc = data.courierLocation;
        if (!loc?.courierId) return;
        if (currentStatus !== 'entrega' || !currentCourierId) return;
        if (loc.courierId !== currentCourierId) return;
        if (loc.offline) {
          setLiveMoto(null);
        } else {
          setLiveMoto({
            ...loc,
            courierName: loc.courierName?.split(' ')[0],
            plate: undefined,
          });
        }
      } catch {
        // Ignore
      }
    };

    es.addEventListener('order:updated', handleOrderUpdated as EventListener);
    es.addEventListener('courier:location', handleCourierLocation as EventListener);

    return () => {
      es.close();
    };
  }, [orderNumber, currentCourierId, currentStatus, fetchTracking]);

  const showLiveMap =
    tracking?.order?.status === 'entrega' &&
    tracking?.order?.deliveryMode === 'entrega';

  // Initialize Leaflet map only while order is out for delivery
  useEffect(() => {
    if (!showLiveMap) {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      layerGroupRef.current = null;
      setMapReady(false);
      return;
    }

    let active = true;
    async function initMap() {
      if (!mapContainerRef.current || mapInstanceRef.current) return;
      const L = await import('leaflet');
      if (!active || !mapContainerRef.current) return;
      leafletRef.current = L;

      const map = L.map(mapContainerRef.current, {
        center: DEFAULT_CENTER,
        zoom: 14,
        zoomControl: true,
        attributionControl: true,
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 19,
      }).addTo(map);

      const group = L.layerGroup().addTo(map);
      mapInstanceRef.current = map;
      layerGroupRef.current = group;
      setMapReady(true);

      setTimeout(() => map.invalidateSize(), 150);
    }

    void initMap();
    return () => {
      active = false;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      layerGroupRef.current = null;
      setMapReady(false);
    };
  }, [showLiveMap]);

  // Draw store, destination, route polyline, and live moving motorcycle
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layerGroupRef.current;
    const L = leafletRef.current;
    if (!showLiveMap || !mapReady || !map || !group || !L || !tracking) return;

    group.clearLayers();
    const boundsPts: Array<[number, number]> = [];

    const storePt = tracking.store?.latLng;
    const destPt = tracking.destinationLatLng;

    if (storePt) {
      boundsPts.push([storePt.lat, storePt.lng]);
      const storeIcon = L.divIcon({
        className: 'cust-store-pin',
        html: `<div style="width:30px;height:30px;border-radius:9999px;background:#0f172a;color:#ffffff;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;">L</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      L.marker([storePt.lat, storePt.lng], { icon: storeIcon, zIndexOffset: 100 })
        .bindPopup(
          `<div style="font-size:12px;"><strong>${escapeHtml(tracking.store?.name || 'Loja')}</strong></div>`,
        )
        .addTo(group);
    }

    if (destPt) {
      boundsPts.push([destPt.lat, destPt.lng]);
      const destIcon = L.divIcon({
        className: 'cust-dest-pin',
        html: `<div style="padding:3px 9px;border-radius:9999px;background:#2563eb;color:#ffffff;border:2.5px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.32);font-weight:800;font-size:11px;white-space:nowrap;">Seu endereço</div>`,
        iconSize: [96, 28],
        iconAnchor: [48, 14],
      });
      L.marker([destPt.lat, destPt.lng], { icon: destIcon, zIndexOffset: 200 })
        .bindPopup(
          `<div style="font-size:12px;"><strong>Entrega</strong><br/>${escapeHtml(tracking.order?.address || '')}</div>`,
        )
        .addTo(group);
    }

    if (tracking.liveRoute?.pathCoords && tracking.liveRoute.pathCoords.length >= 2) {
      L.polyline(tracking.liveRoute.pathCoords, {
        color: '#ea580c',
        weight: 4,
        opacity: 0.8,
      }).addTo(group);
    }

    if (liveMoto && !liveMoto.offline) {
      const motoPt: [number, number] = [liveMoto.lat, liveMoto.lng];
      boundsPts.push(motoPt);

      if (destPt) {
        L.polyline([motoPt, [destPt.lat, destPt.lng]], {
          color: '#059669',
          weight: 3,
          opacity: 0.75,
          dashArray: '6 6',
        }).addTo(group);
      }

      const label = tracking.courier?.firstName || 'Entregador';
      const motoIcon = L.divIcon({
        className: 'cust-moto-pin',
        html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translateY(-6px);">
          <div style="background:#059669;color:#ffffff;padding:3px 9px;border-radius:9999px;font-size:11px;font-weight:800;white-space:nowrap;border:2px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.35);">${escapeHtml(label)} · Ao vivo</div>
          <div style="margin-top:3px;width:30px;height:30px;border-radius:9999px;background:#ea580c;color:#ffffff;border:3px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.4);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:12px;">M</div>
        </div>`,
        iconSize: [115, 56],
        iconAnchor: [58, 44],
      });

      L.marker(motoPt, { icon: motoIcon, zIndexOffset: 400 })
        .bindPopup(
          `<div style="font-size:12px;"><strong>${escapeHtml(label)}</strong>${tracking.courier?.vehicle ? ` · ${escapeHtml(tracking.courier.vehicle)}` : ''}<br/>Atualizado ${escapeHtml(formatSecondsAgo(liveMoto.updatedAt, nowMs))}</div>`,
        )
        .addTo(group);
    }

    if (!hasFittedRef.current && boundsPts.length > 0) {
      hasFittedRef.current = true;
      if (boundsPts.length >= 2) {
        map.fitBounds(L.latLngBounds(boundsPts), { padding: [44, 44], maxZoom: 16 });
      } else {
        map.setView(boundsPts[0], 15);
      }
    }
  }, [showLiveMap, mapReady, tracking, liveMoto, nowMs]);

  if (loading) {
    return (
      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
        <span>Buscando status do pedido #{orderNumber}...</span>
      </div>
    );
  }

  if (error || !tracking?.order) {
    return (
      <p className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-red-600 dark:text-red-400">
        {error || 'Pedido não encontrado.'}
      </p>
    );
  }

  const order = tracking.order;
  const steps =
    order.deliveryMode === 'retirada' || order.deliveryMode === 'salao'
      ? PICKUP_STEPS
      : DELIVERY_STEPS;
  const currentStepIdx = steps.findIndex((s) => s.status === order.status);

  // Live remaining distance & ETA estimate when moto GPS is active
  let liveEtaMin: number | null = tracking.liveRoute?.durationMinutes ?? null;
  let liveDistanceKm: number | null = tracking.liveRoute?.distanceKm ?? null;
  if (liveMoto && !liveMoto.offline && tracking.destinationLatLng) {
    const roadEst = Number(
      Math.max(
        0.1,
        haversineKm(
          { lat: liveMoto.lat, lng: liveMoto.lng },
          tracking.destinationLatLng,
        ) * 1.28,
      ).toFixed(1),
    );
    liveDistanceKm = roadEst;
    liveEtaMin = Math.max(1, Math.round((roadEst / 26) * 60));
  }

  return (
    <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
      {/* Order Summary Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono-tabular text-sm font-bold text-slate-900 dark:text-white">
            Pedido #{order.orderNumber} · {order.customerName}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {getOrderPaymentLabel(order)} · Total{' '}
            {formatCurrencyBRL(order.total)} · Feito às {formatTimeBR(order.createdAt)}
          </p>
        </div>
        <span
          className={`text-xs font-bold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 ${ORDER_STATUS_META[order.status].textClass}`}
        >
          {ORDER_STATUS_META[order.status].label}
        </span>
      </div>

      {/* Live Step Progress */}
      {order.status !== 'cancelado' && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {steps.map((step, idx) => {
            const done = currentStepIdx >= idx;
            const current = currentStepIdx === idx;
            return (
              <div
                key={step.status}
                className={`px-2.5 py-2 rounded-lg border text-xs flex items-center gap-1.5 ${
                  current
                    ? 'bg-brand-50 dark:bg-brand-950/40 border-brand-400 dark:border-brand-700 text-brand-700 dark:text-brand-300 font-bold'
                    : done
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 font-medium'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-400'
                }`}
              >
                {step.status === 'preparo' ? (
                  <UtensilsCrossed className="w-3.5 h-3.5 shrink-0" />
                ) : step.status === 'pronto' ? (
                  <Package className="w-3.5 h-3.5 shrink-0" />
                ) : step.status === 'entrega' ? (
                  <Bike className="w-3.5 h-3.5 shrink-0" />
                ) : step.status === 'finalizado' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Store className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{step.label}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Live Map during 'entrega' */}
      {showLiveMap && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50 dark:bg-slate-950">
          <div className="px-3.5 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <div
                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  liveMoto
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-brand-50 dark:bg-brand-950/50 text-brand-600 dark:text-brand-400'
                }`}
              >
                {liveMoto ? (
                  <Radio className="w-3.5 h-3.5 animate-pulse" />
                ) : (
                  <Bike className="w-3.5 h-3.5" />
                )}
              </div>
              <div className="min-w-0">
                <p className="font-bold text-slate-900 dark:text-white truncate">
                  {tracking.courier
                    ? `${tracking.courier.firstName} está a caminho (${tracking.courier.vehicle})`
                    : 'Entregador a caminho do seu endereço'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  {liveMoto ? (
                    <>
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                        GPS ao vivo
                      </span>
                      <span>· Atualizado {formatSecondsAgo(liveMoto.updatedAt, nowMs)}</span>
                    </>
                  ) : (
                    <span>Aguardando sinal GPS da moto em tempo real...</span>
                  )}
                </p>
              </div>
            </div>

            {liveEtaMin !== null && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-bold font-mono-tabular">
                <Clock className="w-3.5 h-3.5" />
                <span>~{liveEtaMin} min</span>
                {liveDistanceKm !== null && (
                  <span className="opacity-80 font-normal">
                    ({liveDistanceKm.toFixed(1)} km)
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="relative w-full h-[250px] sm:h-[290px]">
            <div ref={mapContainerRef} className="w-full h-full z-0" />
          </div>

          <div className="px-3.5 py-2 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-brand-600 shrink-0" />
            <span className="truncate">
              Destino: {order.address}
              {order.neighborhood ? ` — ${order.neighborhood}` : ''}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
