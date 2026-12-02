'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import type * as LeafletNS from 'leaflet';
import {
  Clock,
  ExternalLink,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  RefreshCw,
  Route as RouteIcon,
} from 'lucide-react';

interface LatLng {
  lat: number;
  lng: number;
}

export interface RouteStopPin {
  stopNumber: number;
  orderId: string;
  orderNumber: number;
  customerName: string;
  address: string;
  neighborhood?: string;
  fullAddress: string;
  status?: string;
  legDistanceKm?: number | null;
  legDurationMinutes?: number | null;
  cumulativeMinutes?: number | null;
  latLng?: LatLng | null;
  legPathCoords?: Array<[number, number]>;
  paymentSummary?: string;
  needsCollection?: boolean;
}

export interface CourierGpsMapProps {
  storeName: string;
  storeAddress: string;
  destinationAddress?: string;
  destinationLabel?: string;
  courierCoords: LatLng | null;
  routeStops?: RouteStopPin[];
  originLatLng?: LatLng | null;
  totalDistanceKm?: number | null;
  totalDurationMinutes?: number | null;
  googleMapsMultiStopUrl?: string | null;
  activeStopOrderId?: string | null;
  onSelectStop?: (orderId: string) => void;
  isOptimizingRoute?: boolean;
  onRecalculateRoute?: () => void;
  usedOsrm?: boolean;
  fullHeight?: boolean;
}

const DEFAULT_CENTER: [number, number] = [-23.1171, -46.5503];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createCirclePinHtml(
  label: string,
  bgColor: string,
  sizePx = 32,
): string {
  return `<div style="width:${sizePx}px;height:${sizePx}px;border-radius:9999px;background:${bgColor};color:#ffffff;border:3px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:${sizePx > 32 ? 14 : 12}px;font-family:system-ui,-apple-system,sans-serif;line-height:1;">${escapeHtml(label)}</div>`;
}

export function CourierGpsMap({
  storeName,
  storeAddress,
  destinationAddress,
  destinationLabel,
  courierCoords,
  routeStops,
  originLatLng,
  totalDistanceKm,
  totalDurationMinutes,
  googleMapsMultiStopUrl,
  activeStopOrderId,
  onSelectStop,
  isOptimizingRoute,
  onRecalculateRoute,
  usedOsrm,
  fullHeight = false,
}: CourierGpsMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LeafletNS.Map | null>(null);
  const layerGroupRef = useRef<LeafletNS.LayerGroup | null>(null);
  const leafletRef = useRef<typeof LeafletNS | null>(null);
  const [mapReady, setMapReady] = useState(false);

  // Preview geocoding/route for single-stop when routeStops has no coordinates yet (e.g. "Prontos" tab)
  const [previewRoute, setPreviewRoute] = useState<{
    key: string;
    originLatLng: LatLng | null;
    stop: RouteStopPin | null;
    distanceKm: number | null;
    durationMinutes: number | null;
  } | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const stops = useMemo(() => routeStops ?? [], [routeStops]);

  const activeStop = useMemo(() => {
    if (!stops.length) return null;
    if (activeStopOrderId) {
      const found = stops.find((s) => s.orderId === activeStopOrderId);
      if (found) return found;
    }
    return stops[0];
  }, [stops, activeStopOrderId]);

  const needsSinglePreview =
    stops.length === 1 &&
    !stops[0].latLng &&
    Boolean(stops[0].fullAddress || destinationAddress);

  const previewKey = needsSinglePreview
    ? `${stops[0].orderId}|${stops[0].fullAddress}|${courierCoords?.lat.toFixed(3) ?? storeAddress}`
    : '';

  useEffect(() => {
    if (!needsSinglePreview || !previewKey) {
      return;
    }
    if (previewRoute?.key === previewKey) return;

    let cancelled = false;
    setLoadingPreview(true);
    fetch('/api/maps/optimize-route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        originCoords: courierCoords,
        originAddress: storeAddress,
        returnToStore: false,
        stops: [
          {
            orderId: stops[0].orderId,
            orderNumber: stops[0].orderNumber,
            customerName: stops[0].customerName,
            address: stops[0].address,
            neighborhood: stops[0].neighborhood,
            status: stops[0].status,
          },
        ],
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            ok?: boolean;
            originLatLng?: LatLng | null;
            orderedStops?: RouteStopPin[];
            totalDistanceKm?: number | null;
            totalDurationMinutes?: number | null;
          } | null,
        ) => {
          if (cancelled || !data?.ok) return;
          setPreviewRoute({
            key: previewKey,
            originLatLng: data.originLatLng ?? null,
            stop: data.orderedStops?.[0] ?? null,
            distanceKm: data.totalDistanceKm ?? null,
            durationMinutes: data.totalDurationMinutes ?? null,
          });
        },
      )
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    needsSinglePreview,
    previewKey,
    previewRoute?.key,
    courierCoords,
    storeAddress,
    stops,
  ]);

  const effectiveStops = useMemo(() => {
    if (needsSinglePreview && previewRoute?.key === previewKey && previewRoute.stop) {
      return [previewRoute.stop];
    }
    return stops;
  }, [needsSinglePreview, previewRoute, previewKey, stops]);

  const effectiveOriginPos: LatLng | null =
    courierCoords ??
    originLatLng ??
    (previewRoute?.key === previewKey ? previewRoute.originLatLng : null) ??
    null;

  const effectiveActiveStop = useMemo(() => {
    if (!effectiveStops.length) return null;
    if (activeStopOrderId) {
      const found = effectiveStops.find((s) => s.orderId === activeStopOrderId);
      if (found) return found;
    }
    return effectiveStops[0];
  }, [effectiveStops, activeStopOrderId]);

  const effectiveDestinationAddress =
    effectiveActiveStop?.fullAddress || destinationAddress || '';

  // Initialize Leaflet Map once on client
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

      // Ensure map resizes smoothly inside dynamic/mobile tabs
      setTimeout(() => {
        map.invalidateSize();
      }, 120);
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

  // Sync markers and polylines whenever stops, active stop, or origin change
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layerGroupRef.current;
    const L = leafletRef.current;
    if (!mapReady || !map || !group || !L) return;

    group.clearLayers();
    const boundsPoints: Array<[number, number]> = [];

    if (effectiveOriginPos) {
      const originPt: [number, number] = [
        effectiveOriginPos.lat,
        effectiveOriginPos.lng,
      ];
      boundsPoints.push(originPt);

      const originIcon = L.divIcon({
        className: 'osm-custom-pin',
        html: createCirclePinHtml(
          courierCoords ? 'M' : 'L',
          courierCoords ? '#2563eb' : '#0f172a',
          32,
        ),
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });

      L.marker(originPt, { icon: originIcon, zIndexOffset: 200 })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.35;"><strong>${escapeHtml(
            courierCoords ? 'Sua posição GPS' : storeName,
          )}</strong><br/>${escapeHtml(
            courierCoords ? 'Localização em tempo real' : storeAddress,
          )}</div>`,
        )
        .addTo(group);
    }

    const activeIdx = effectiveActiveStop
      ? effectiveStops.findIndex((s) => s.orderId === effectiveActiveStop.orderId)
      : 0;

    effectiveStops.forEach((stop, idx) => {
      const isHighlighted = idx === (activeIdx >= 0 ? activeIdx : 0);

      // Draw leg polyline
      const legPath =
        Array.isArray(stop.legPathCoords) && stop.legPathCoords.length >= 2
          ? stop.legPathCoords
          : null;

      if (legPath) {
        legPath.forEach((pt) => boundsPoints.push(pt));
        L.polyline(legPath, {
          color: isHighlighted ? '#ea580c' : '#2563eb',
          weight: isHighlighted ? 5.5 : 4,
          opacity: isHighlighted ? 0.95 : 0.72,
          lineJoin: 'round',
          lineCap: 'round',
        }).addTo(group);
      } else if (stop.latLng) {
        const prevPt =
          idx === 0 ? effectiveOriginPos : effectiveStops[idx - 1]?.latLng ?? null;
        if (prevPt) {
          L.polyline(
            [
              [prevPt.lat, prevPt.lng],
              [stop.latLng.lat, stop.latLng.lng],
            ],
            {
              color: isHighlighted ? '#ea580c' : '#64748b',
              weight: 3.5,
              opacity: 0.75,
              dashArray: '6 6',
            },
          ).addTo(group);
        }
      }

      if (stop.latLng) {
        const stopPt: [number, number] = [stop.latLng.lat, stop.latLng.lng];
        boundsPoints.push(stopPt);

        const pinSize = isHighlighted ? 36 : 30;
        const stopIcon = L.divIcon({
          className: 'osm-custom-pin',
          html: createCirclePinHtml(
            String(stop.stopNumber),
            isHighlighted ? '#059669' : '#ea580c',
            pinSize,
          ),
          iconSize: [pinSize, pinSize],
          iconAnchor: [pinSize / 2, pinSize / 2],
        });

        const legInfo =
          stop.legDistanceKm || stop.legDurationMinutes
            ? `<div style="margin-top:4px;color:#047857;font-weight:700;">Trecho: ${
                stop.legDistanceKm ? `${stop.legDistanceKm.toFixed(1)} km` : ''
              }${stop.legDistanceKm && stop.legDurationMinutes ? ' · ' : ''}${
                stop.legDurationMinutes ? `~${stop.legDurationMinutes} min` : ''
              }</div>`
            : '';

        const marker = L.marker(stopPt, {
          icon: stopIcon,
          zIndexOffset: isHighlighted ? 500 : 100 + idx,
        })
          .bindPopup(
            `<div style="font-size:12px;line-height:1.35;max-width:220px;">
              <strong>${stop.stopNumber}ª Parada · #${stop.orderNumber}</strong><br/>
              <span>${escapeHtml(stop.address)}</span>${
                stop.neighborhood
                  ? `<br/><span style="color:#475569;">${escapeHtml(stop.neighborhood)}</span>`
                  : ''
              }<br/>
              <span style="color:#64748b;">Cliente: ${escapeHtml(stop.customerName)}</span>
              ${legInfo}
            </div>`,
          )
          .on('click', () => {
            onSelectStop?.(stop.orderId);
          })
          .addTo(group);

        if (isHighlighted && effectiveStops.length >= 2) {
          marker.setZIndexOffset(600);
        }
      }
    });

    if (boundsPoints.length >= 2) {
      const bounds = L.latLngBounds(boundsPoints);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
    } else if (boundsPoints.length === 1) {
      map.setView(boundsPoints[0], 15);
    }

    map.invalidateSize();
  }, [
    mapReady,
    effectiveOriginPos,
    effectiveStops,
    effectiveActiveStop,
    courierCoords,
    storeName,
    storeAddress,
    onSelectStop,
  ]);

  const singleGoogleMapsUrl = useMemo(() => {
    const cleanDest = effectiveDestinationAddress.trim();
    if (!cleanDest) return '';
    const originParam = courierCoords
      ? `${courierCoords.lat},${courierCoords.lng}`
      : storeAddress;
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
      originParam,
    )}&destination=${encodeURIComponent(cleanDest)}&travelmode=driving`;
  }, [courierCoords, storeAddress, effectiveDestinationAddress]);

  const primaryGoogleMapsUrl =
    effectiveStops.length >= 2 && googleMapsMultiStopUrl
      ? googleMapsMultiStopUrl
      : singleGoogleMapsUrl;

  const wazeUrl = useMemo(() => {
    const cleanDest = effectiveDestinationAddress.trim();
    if (!cleanDest) return '';
    return `https://waze.com/ul?q=${encodeURIComponent(cleanDest)}&navigate=yes`;
  }, [effectiveDestinationAddress]);

  const displayDistanceKm =
    typeof totalDistanceKm === 'number'
      ? totalDistanceKm
      : previewRoute?.key === previewKey
        ? previewRoute.distanceKm
        : null;

  const displayDurationMin =
    typeof totalDurationMinutes === 'number'
      ? totalDurationMinutes
      : previewRoute?.key === previewKey
        ? previewRoute.durationMinutes
        : null;

  const mapHeightClass = fullHeight
    ? 'h-[360px] sm:h-[430px]'
    : 'h-[300px] sm:h-[360px]';

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
      {/* Compact Header & Metrics Bar */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-orange-600 text-white flex items-center justify-center shrink-0">
            <RouteIcon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {effectiveStops.length >= 2
                  ? `Rota com ${effectiveStops.length} paradas`
                  : effectiveActiveStop
                    ? `Pedido #${effectiveActiveStop.orderNumber}`
                    : destinationLabel || 'Mapa de Entregas'}
              </h3>
              {(isOptimizingRoute || loadingPreview) && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-600 shrink-0" />
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {displayDistanceKm || displayDurationMin ? (
                <span className="inline-flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                  {displayDistanceKm && (
                    <span>{displayDistanceKm.toFixed(1)} km</span>
                  )}
                  {displayDistanceKm && displayDurationMin && <span>·</span>}
                  {displayDurationMin && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-orange-600" />
                      ~{displayDurationMin} min
                    </span>
                  )}
                  {effectiveStops.length >= 2 && usedOsrm && (
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                      · Otimizada (Grátis)
                    </span>
                  )}
                </span>
              ) : effectiveActiveStop ? (
                `${effectiveActiveStop.address}${
                  effectiveActiveStop.neighborhood
                    ? ` · ${effectiveActiveStop.neighborhood}`
                    : ''
                }`
              ) : (
                'OpenStreetMap gratuito · selecione ou pegue entregas para traçar a rota'
              )}
            </p>
          </div>
        </div>

        {onRecalculateRoute && effectiveStops.length > 0 && (
          <button
            type="button"
            onClick={onRecalculateRoute}
            disabled={isOptimizingRoute}
            title="Recalcular rota"
            className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors disabled:opacity-50 shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isOptimizingRoute ? 'animate-spin' : ''}`}
            />
            <span className="hidden sm:inline">Recalcular</span>
          </button>
        )}
      </div>

      {/* Horizontal Stop Selector Strip for Multi-Stop Routes */}
      {effectiveStops.length >= 2 && (
        <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 overflow-x-auto">
          {effectiveStops.map((stop) => {
            const isActive = effectiveActiveStop?.orderId === stop.orderId;
            return (
              <button
                key={stop.orderId}
                type="button"
                onClick={() => onSelectStop?.(stop.orderId)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-left flex items-center gap-2 shrink-0 transition-colors ${
                  isActive
                    ? 'bg-orange-600 border-orange-600 text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-orange-400'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                    isActive
                      ? 'bg-white text-orange-700'
                      : 'bg-slate-900 dark:bg-slate-700 text-white'
                  }`}
                >
                  {stop.stopNumber}
                </span>
                <span className="text-xs font-bold whitespace-nowrap">
                  #{stop.orderNumber}
                </span>
                {stop.neighborhood && (
                  <span
                    className={`text-[11px] max-w-[110px] truncate ${
                      isActive
                        ? 'text-orange-100'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {stop.neighborhood}
                  </span>
                )}
                {stop.legDurationMinutes && (
                  <span
                    className={`text-[11px] font-mono ${
                      isActive
                        ? 'text-orange-100'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {stop.legDurationMinutes}m
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Interactive OpenStreetMap Canvas (100% Free via Leaflet) */}
      <div
        className={`relative w-full ${mapHeightClass} bg-slate-100 dark:bg-slate-950 z-0`}
      >
        <div
          ref={mapContainerRef}
          className="w-full h-full z-0"
          aria-label="Mapa de entregas OpenStreetMap"
        />

        {courierCoords && (
          <div className="absolute top-3 right-3 z-[400] px-2.5 py-1 rounded-lg bg-slate-900/85 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 backdrop-blur-xs pointer-events-none">
            <LocateFixed className="w-3.5 h-3.5 text-sky-400" />
            GPS ativo
          </div>
        )}
      </div>

      {/* Active Stop Preview & 1-Tap Free External Turn-by-Turn Launch */}
      <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 space-y-3">
        {effectiveActiveStop && (
          <div className="flex items-start justify-between gap-2 text-xs">
            <div className="min-w-0">
              <p className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="truncate">
                  {effectiveStops.length >= 2
                    ? `${effectiveActiveStop.stopNumber}ª Parada · #${effectiveActiveStop.orderNumber}`
                    : `Destino · #${effectiveActiveStop.orderNumber}`}
                </span>
              </p>
              <p className="text-slate-600 dark:text-slate-300 font-medium mt-0.5 truncate">
                {effectiveActiveStop.address}
                {effectiveActiveStop.neighborhood
                  ? ` — ${effectiveActiveStop.neighborhood}`
                  : ''}
              </p>
            </div>
            {effectiveActiveStop.legDurationMinutes && (
              <span className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                ~{effectiveActiveStop.legDurationMinutes} min
              </span>
            )}
          </div>
        )}

        {primaryGoogleMapsUrl ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <a
              href={primaryGoogleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition-colors"
            >
              <Navigation className="w-4 h-4 shrink-0" />
              {effectiveStops.length >= 2
                ? `Iniciar Rota (${effectiveStops.length} paradas)`
                : 'Navegar no Google Maps'}
            </a>
            {wazeUrl && (
              <a
                href={wazeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-bold transition-colors"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                Waze{' '}
                {effectiveActiveStop
                  ? `(#${effectiveActiveStop.orderNumber})`
                  : ''}
              </a>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-1">
            Assim que você pegar 1 ou mais entregas, a rota aparece aqui pronta
            para iniciar.
          </p>
        )}
      </div>
    </div>
  );
}
