'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import type * as LeafletNS from 'leaflet';
import {
  Bike,
  Crosshair,
  Loader2,
  MapPin,
  Radio,
  RefreshCw,
} from 'lucide-react';
import type { CourierLiveLocation } from '@/types/delivery';

interface LatLng {
  lat: number;
  lng: number;
}

interface FleetCourierItem {
  id: string;
  name: string;
  phone: string;
  vehicle: string;
  plate: string;
  status: string;
  active: boolean;
  lastLocation: CourierLiveLocation | null;
}

interface FleetStopItem {
  orderId: string;
  orderNumber: number;
  customerName: string;
  address: string;
  neighborhood: string;
  status: string;
  courierId: string | null;
  latLng: LatLng | null;
}

interface FleetSnapshotResponse {
  ok?: boolean;
  store?: {
    name: string;
    address: string;
    neighborhood: string;
    latLng: LatLng | null;
  };
  couriers?: FleetCourierItem[];
  activeLocations?: CourierLiveLocation[];
  activeStops?: FleetStopItem[];
}

const DEFAULT_CENTER: [number, number] = [-23.1171, -46.5503];
const LIVE_EXPIRY_MS = 1000 * 60 * 15;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatSecondsAgo(iso: string, nowMs: number): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return 'agora';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 8) return 'agora';
  if (diffSec < 60) return `há ${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  return `há ${mins} min`;
}

function createStoreMarkerHtml(): string {
  return `<div style="width:34px;height:34px;border-radius:9999px;background:#0f172a;color:#ffffff;border:3px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;font-family:system-ui,-apple-system,sans-serif;">L</div>`;
}

function createMotoMarkerHtml(
  firstName: string,
  speedKmh?: number | null,
  focused = false,
): string {
  const bg = focused ? '#ea580c' : '#059669';
  const speedText =
    typeof speedKmh === 'number' && speedKmh > 2 ? ` · ${speedKmh} km/h` : '';
  return `<div style="display:flex;flex-direction:column;align-items:center;transform:translateY(-8px);">
    <div style="background:${bg};color:#ffffff;padding:3px 8px;border-radius:9999px;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 3px 10px rgba(15,23,42,0.32);border:2px solid #ffffff;font-family:system-ui,-apple-system,sans-serif;line-height:1.2;">${escapeHtml(firstName)}${escapeHtml(speedText)}</div>
    <div style="margin-top:3px;width:28px;height:28px;border-radius:9999px;background:${bg};color:#ffffff;border:3px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.38);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:11px;font-family:system-ui,-apple-system,sans-serif;">M</div>
  </div>`;
}

function createStopMarkerHtml(orderNumber: number): string {
  return `<div style="padding:2px 7px;border-radius:9999px;background:#2563eb;color:#ffffff;border:2px solid #ffffff;box-shadow:0 2px 8px rgba(15,23,42,0.3);font-weight:800;font-size:11px;white-space:nowrap;font-family:system-ui,-apple-system,sans-serif;">#${orderNumber}</div>`;
}

export function LiveFleetMap() {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LeafletNS.Map | null>(null);
  const layerGroupRef = useRef<LeafletNS.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LeafletNS | null>(null);
  const hasFittedOnceRef = useRef(false);

  const [mapReady, setMapReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [storeInfo, setStoreInfo] = useState<FleetSnapshotResponse['store'] | null>(
    null,
  );
  const [couriers, setCouriers] = useState<FleetCourierItem[]>([]);
  const [liveByCourierId, setLiveByCourierId] = useState<
    Record<string, CourierLiveLocation>
  >({});
  const [activeStops, setActiveStops] = useState<FleetStopItem[]>([]);
  const [focusedCourierId, setFocusedCourierId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const fetchSnapshot = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const res = await fetch('/api/couriers/location', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as FleetSnapshotResponse;
      if (!data.ok) return;
      if (data.store) setStoreInfo(data.store);
      if (Array.isArray(data.couriers)) setCouriers(data.couriers);
      if (Array.isArray(data.activeStops)) setActiveStops(data.activeStops);

      const nextMap: Record<string, CourierLiveLocation> = {};
      for (const loc of data.activeLocations ?? []) {
        if (!loc.offline) {
          nextMap[loc.courierId] = loc;
        }
      }
      setLiveByCourierId(nextMap);
    } catch {
      // Keep previous snapshot
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Periodic clock tick for "há Xs" labels
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  // Initial fetch + live SSE subscription
  useEffect(() => {
    void fetchSnapshot(false);

    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/orders/events');

    const handleConnected = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data) as {
          activeCourierLocations?: CourierLiveLocation[];
        };
        if (Array.isArray(data.activeCourierLocations)) {
          setLiveByCourierId((prev) => {
            const next = { ...prev };
            for (const loc of data.activeCourierLocations ?? []) {
              if (!loc.offline) next[loc.courierId] = loc;
            }
            return next;
          });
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
        setLiveByCourierId((prev) => {
          const next = { ...prev };
          if (loc.offline) {
            delete next[loc.courierId];
          } else {
            next[loc.courierId] = loc;
          }
          return next;
        });
      } catch {
        // Ignore
      }
    };

    const handleOrderChange = () => {
      void fetchSnapshot(false);
    };

    es.addEventListener('connected', handleConnected as EventListener);
    es.addEventListener('courier:location', handleCourierLocation as EventListener);
    es.addEventListener('order:updated', handleOrderChange as EventListener);
    es.addEventListener('order:created', handleOrderChange as EventListener);

    return () => {
      es.close();
    };
  }, [fetchSnapshot]);

  // Active (non-stale) live courier locations
  const activeLiveList = useMemo(() => {
    return Object.values(liveByCourierId).filter((loc) => {
      if (loc.offline) return false;
      const ts = new Date(loc.updatedAt).getTime();
      return Number.isFinite(ts) && nowMs - ts <= LIVE_EXPIRY_MS;
    });
  }, [liveByCourierId, nowMs]);

  // Initialize Leaflet Map once
  useEffect(() => {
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

      setTimeout(() => {
        map.invalidateSize();
      }, 150);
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
  }, []);

  const fitAllOnMap = useCallback(() => {
    const map = mapInstanceRef.current;
    const L = leafletRef.current;
    if (!map || !L) return;

    const pts: Array<[number, number]> = [];
    if (storeInfo?.latLng) {
      pts.push([storeInfo.latLng.lat, storeInfo.latLng.lng]);
    }
    for (const loc of activeLiveList) {
      pts.push([loc.lat, loc.lng]);
    }
    for (const stop of activeStops) {
      if (stop.latLng) pts.push([stop.latLng.lat, stop.latLng.lng]);
    }

    if (pts.length >= 2) {
      map.fitBounds(L.latLngBounds(pts), { padding: [46, 46], maxZoom: 16 });
    } else if (pts.length === 1) {
      map.setView(pts[0], 15);
    }
    setFocusedCourierId(null);
  }, [storeInfo, activeLiveList, activeStops]);

  // Sync markers and connector lines on every live update
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layerGroupRef.current;
    const L = leafletRef.current;
    if (!mapReady || !map || !group || !L) return;

    group.clearLayers();
    const boundsPts: Array<[number, number]> = [];

    // 1. Store marker
    if (storeInfo?.latLng) {
      const pt: [number, number] = [storeInfo.latLng.lat, storeInfo.latLng.lng];
      boundsPts.push(pt);
      const storeIcon = L.divIcon({
        className: 'fleet-store-pin',
        html: createStoreMarkerHtml(),
        iconSize: [34, 34],
        iconAnchor: [17, 17],
      });
      L.marker(pt, { icon: storeIcon, zIndexOffset: 150 })
        .bindPopup(
          `<div style="font-size:12px;"><strong>${escapeHtml(storeInfo.name)}</strong><br/>${escapeHtml(storeInfo.address)}</div>`,
        )
        .addTo(group);
    }

    // 2. Active delivery stops
    for (const stop of activeStops) {
      if (!stop.latLng) continue;
      const pt: [number, number] = [stop.latLng.lat, stop.latLng.lng];
      boundsPts.push(pt);

      const stopIcon = L.divIcon({
        className: 'fleet-stop-pin',
        html: createStopMarkerHtml(stop.orderNumber),
        iconSize: [52, 24],
        iconAnchor: [26, 12],
      });
      L.marker(pt, { icon: stopIcon, zIndexOffset: 120 })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.35;"><strong>Pedido #${stop.orderNumber}</strong> · ${escapeHtml(stop.customerName)}<br/>${escapeHtml(stop.address)}${stop.neighborhood ? ` — ${escapeHtml(stop.neighborhood)}` : ''}</div>`,
        )
        .addTo(group);

      // Dashed line from assigned live courier to this stop
      if (stop.courierId) {
        const live = liveByCourierId[stop.courierId];
        if (live && !live.offline) {
          L.polyline(
            [
              [live.lat, live.lng],
              [stop.latLng.lat, stop.latLng.lng],
            ],
            {
              color: '#ea580c',
              weight: 2.5,
              opacity: 0.7,
              dashArray: '6 6',
            },
          ).addTo(group);
        }
      }
    }

    // 3. Live motorcycle markers
    for (const loc of activeLiveList) {
      const pt: [number, number] = [loc.lat, loc.lng];
      boundsPts.push(pt);

      const matchedCourier = couriers.find((c) => c.id === loc.courierId);
      const displayName = loc.courierName || matchedCourier?.name || 'Motoboy';
      const firstName = displayName.split(' ')[0];
      const vehicle = loc.vehicle || matchedCourier?.vehicle || 'Moto';
      const plate = loc.plate || matchedCourier?.plate || '';
      const isFocused = focusedCourierId === loc.courierId;

      if (loc.accuracy && loc.accuracy > 0 && loc.accuracy < 200) {
        L.circle(pt, {
          radius: loc.accuracy,
          color: isFocused ? '#ea580c' : '#059669',
          fillColor: isFocused ? '#ea580c' : '#10b981',
          fillOpacity: 0.12,
          weight: 1,
        }).addTo(group);
      }

      const motoIcon = L.divIcon({
        className: 'fleet-moto-pin',
        html: createMotoMarkerHtml(firstName, loc.speedKmh, isFocused),
        iconSize: [110, 56],
        iconAnchor: [55, 44],
      });

      const courierOrders = activeStops.filter((s) => s.courierId === loc.courierId);
      const ordersLine =
        courierOrders.length > 0
          ? `<br/>Pedidos em rota: ${courierOrders.map((o) => `#${o.orderNumber}`).join(', ')}`
          : '';

      L.marker(pt, { icon: motoIcon, zIndexOffset: isFocused ? 500 : 350 })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.4;">
            <strong>${escapeHtml(displayName)}</strong><br/>
            ${escapeHtml(vehicle)}${plate ? ` · ${escapeHtml(plate)}` : ''}<br/>
            Atualizado: ${escapeHtml(formatSecondsAgo(loc.updatedAt, nowMs))}
            ${typeof loc.speedKmh === 'number' ? ` · ${loc.speedKmh} km/h` : ''}
            ${ordersLine}
          </div>`,
        )
        .on('click', () => setFocusedCourierId(loc.courierId))
        .addTo(group);
    }

    // Fit map smoothly only on initial data arrival, or follow focused courier
    if (focusedCourierId) {
      const target = liveByCourierId[focusedCourierId];
      if (target && !target.offline) {
        map.panTo([target.lat, target.lng], { animate: true });
      }
    } else if (!hasFittedOnceRef.current && boundsPts.length > 0) {
      hasFittedOnceRef.current = true;
      if (boundsPts.length >= 2) {
        map.fitBounds(L.latLngBounds(boundsPts), {
          padding: [46, 46],
          maxZoom: 16,
        });
      } else {
        map.setView(boundsPts[0], 15);
      }
    }
  }, [
    mapReady,
    storeInfo,
    activeStops,
    activeLiveList,
    liveByCourierId,
    couriers,
    focusedCourierId,
    nowMs,
  ]);

  const handleFocusCourier = (courierId: string) => {
    const loc = liveByCourierId[courierId];
    if (!loc || loc.offline) return;
    setFocusedCourierId(courierId);
    const map = mapInstanceRef.current;
    if (map) {
      map.setView([loc.lat, loc.lng], 16, { animate: true });
    }
  };

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              activeLiveList.length > 0
                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
            }`}
          >
            <Radio
              className={`w-4 h-4 ${activeLiveList.length > 0 ? 'animate-pulse' : ''}`}
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <span>Rastreamento da Frota em Tempo Real</span>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                {activeLiveList.length}{' '}
                {activeLiveList.length === 1 ? 'moto ao vivo' : 'motos ao vivo'}
              </span>
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Atualiza automaticamente quando o motoboy ativa o GPS no portal /motoboy (OpenStreetMap gratuito).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fitAllOnMap}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
          >
            <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Enquadrar</span>
          </button>
          <button
            type="button"
            onClick={() => void fetchSnapshot(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {/* Live Couriers Selector Bar */}
      {activeLiveList.length > 0 && (
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
          {activeLiveList.map((loc) => {
            const matched = couriers.find((c) => c.id === loc.courierId);
            const name = loc.courierName || matched?.name || 'Motoboy';
            const isFocused = focusedCourierId === loc.courierId;
            const assignedCount = activeStops.filter(
              (s) => s.courierId === loc.courierId,
            ).length;
            return (
              <button
                key={loc.courierId}
                type="button"
                onClick={() => handleFocusCourier(loc.courierId)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
                  isFocused
                    ? 'bg-brand-600 border-brand-600 text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:border-emerald-400'
                }`}
              >
                <Bike className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{name}</span>
                {typeof loc.speedKmh === 'number' && loc.speedKmh > 2 && (
                  <span className="font-mono-tabular opacity-85">
                    {loc.speedKmh} km/h
                  </span>
                )}
                {assignedCount > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      isFocused
                        ? 'bg-white/20 text-white'
                        : 'bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300'
                    }`}
                  >
                    {assignedCount} {assignedCount === 1 ? 'entrega' : 'entregas'}
                  </span>
                )}
                <span className="text-[10px] opacity-75">
                  {formatSecondsAgo(loc.updatedAt, nowMs)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Map Canvas */}
      <div className="relative w-full h-[320px] sm:h-[380px] bg-slate-100 dark:bg-slate-950">
        <div ref={mapContainerRef} className="w-full h-full z-0" />

        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-100/75 dark:bg-slate-950/75 backdrop-blur-[1px]">
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 shadow-sm">
              <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
              <span>Carregando mapa da frota...</span>
            </div>
          </div>
        )}

        {!loading && activeLiveList.length === 0 && (
          <div className="absolute bottom-3 left-3 right-3 sm:right-auto z-[400] max-w-md px-3.5 py-2.5 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-md flex items-center gap-2.5 text-xs">
            <MapPin className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
            <p className="text-slate-700 dark:text-slate-200 leading-snug">
              Nenhuma moto transmitindo GPS agora. Peça ao entregador para tocar em{' '}
              <strong>Ativar GPS</strong> no portal <code className="font-mono">/motoboy</code>.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
