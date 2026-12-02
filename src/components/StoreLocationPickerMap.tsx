'use client';

import React, { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import type * as LeafletNS from 'leaflet';
import {
  CheckCircle2,
  Loader2,
  LocateFixed,
  MapPin,
  RotateCcw,
  Search,
} from 'lucide-react';

interface StoreLocationPickerMapProps {
  address: string;
  neighborhood: string;
  city: string;
  stateUf: string;
  cep?: string;
  lat: number | null;
  lng: number | null;
  onChangeCoords: (lat: number | null, lng: number | null) => void;
}

const DEFAULT_CENTER: [number, number] = [-23.1148, -46.586];

export function StoreLocationPickerMap({
  address,
  neighborhood,
  city,
  stateUf,
  cep,
  lat,
  lng,
  onChangeCoords,
}: StoreLocationPickerMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LeafletNS.Map | null>(null);
  const markerRef = useRef<LeafletNS.Marker | null>(null);
  const leafletRef = useRef<typeof LeafletNS | null>(null);
  const onChangeRef = useRef(onChangeCoords);
  onChangeRef.current = onChangeCoords;

  const [mapReady, setMapReady] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [previewCoords, setPreviewCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(lat !== null && lng !== null ? { lat, lng } : null);

  const hasPinnedCoords = lat !== null && lng !== null;

  // Auto-locate once on mount if store doesn't have exact lat/lng saved yet
  useEffect(() => {
    if (lat !== null && lng !== null) {
      setPreviewCoords({ lat, lng });
      return;
    }
    let cancelled = false;
    setGeocoding(true);
    fetch('/api/maps/geocode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        address,
        neighborhood,
        city,
        state: stateUf,
        cep,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; latLng?: { lat: number; lng: number } } | null) => {
        if (!cancelled && data?.ok && data.latLng) {
          setPreviewCoords(data.latLng);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setGeocoding(false);
      });

    return () => {
      cancelled = true;
    };
    // Only auto-preview on initial mount when no saved coords exist
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (lat !== null && lng !== null) {
      setPreviewCoords({ lat, lng });
    }
  }, [lat, lng]);

  // Initialize Leaflet map once
  useEffect(() => {
    let active = true;
    async function initMap() {
      if (!mapContainerRef.current || mapInstanceRef.current) return;
      const L = await import('leaflet');
      if (!active || !mapContainerRef.current) return;
      leafletRef.current = L;

      const initialCenter: [number, number] =
        lat !== null && lng !== null ? [lat, lng] : DEFAULT_CENTER;

      const map = L.map(mapContainerRef.current, {
        center: initialCenter,
        zoom: 15,
        zoomControl: true,
        attributionControl: true,
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 19,
      }).addTo(map);

      map.on('click', (e: LeafletNS.LeafletMouseEvent) => {
        const nextLat = Number(e.latlng.lat.toFixed(6));
        const nextLng = Number(e.latlng.lng.toFixed(6));
        setPreviewCoords({ lat: nextLat, lng: nextLng });
        onChangeRef.current(nextLat, nextLng);
        setStatusMsg(
          'Pino ajustado manualmente! Clique em "Salvar Dados da Loja" para gravar.',
        );
      });

      mapInstanceRef.current = map;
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
      markerRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync draggable store marker whenever coordinates change
  useEffect(() => {
    const map = mapInstanceRef.current;
    const L = leafletRef.current;
    if (!mapReady || !map || !L || !previewCoords) return;

    const pt: [number, number] = [previewCoords.lat, previewCoords.lng];

    const icon = L.divIcon({
      className: 'store-picker-pin',
      html: `<div style="width:36px;height:36px;border-radius:9999px;background:#ea580c;color:#ffffff;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(15,23,42,0.4);display:flex;align-items:center;justify-content:center;font-weight:900;font-size:14px;cursor:grab;font-family:system-ui,-apple-system,sans-serif;">L</div>`,
      iconSize: [36, 36],
      iconAnchor: [18, 18],
    });

    if (markerRef.current) {
      markerRef.current.setLatLng(pt);
    } else {
      const marker = L.marker(pt, { icon, draggable: true }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        const nextLat = Number(pos.lat.toFixed(6));
        const nextLng = Number(pos.lng.toFixed(6));
        setPreviewCoords({ lat: nextLat, lng: nextLng });
        onChangeRef.current(nextLat, nextLng);
        setStatusMsg(
          'Pino ajustado manualmente! Clique em "Salvar Dados da Loja" para gravar.',
        );
      });
      markerRef.current = marker;
    }

    map.panTo(pt, { animate: true });
  }, [mapReady, previewCoords]);

  const handleGeocodeAddress = async () => {
    setGeocoding(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/maps/geocode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address,
          neighborhood,
          city,
          state: stateUf,
          cep,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        latLng?: { lat: number; lng: number };
        error?: string;
      };
      if (data.ok && data.latLng) {
        const nextLat = Number(data.latLng.lat.toFixed(6));
        const nextLng = Number(data.latLng.lng.toFixed(6));
        setPreviewCoords({ lat: nextLat, lng: nextLng });
        onChangeCoords(nextLat, nextLng);
        mapInstanceRef.current?.setView([nextLat, nextLng], 16, { animate: true });
        setStatusMsg(
          'Localização encontrada! Se precisar, clique ou arraste o pino L para a rua exata e salve.',
        );
      } else {
        setStatusMsg(
          data.error ||
            'Não achamos essa rua exata no mapa; clique diretamente no mapa para posicionar o pino L.',
        );
      }
    } catch {
      setStatusMsg('Falha ao buscar endereço no mapa gratuito.');
    } finally {
      setGeocoding(false);
    }
  };

  const handleUseMyGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatusMsg('GPS não disponível neste navegador.');
      return;
    }
    setGpsBusy(true);
    setStatusMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(6));
        const nextLng = Number(pos.coords.longitude.toFixed(6));
        setPreviewCoords({ lat: nextLat, lng: nextLng });
        onChangeCoords(nextLat, nextLng);
        mapInstanceRef.current?.setView([nextLat, nextLng], 17, { animate: true });
        setStatusMsg(
          'GPS capturado com exatidão! Clique em "Salvar Dados da Loja" para confirmar.',
        );
        setGpsBusy(false);
      },
      () => {
        setStatusMsg(
          'Permissão de GPS negada. Você pode clicar ou arrastar o pino L diretamente no mapa.',
        );
        setGpsBusy(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 bg-white dark:bg-slate-900">
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-brand-600 shrink-0" />
            <span>Localização Exata do Restaurante no Mapa (Pino L)</span>
            {hasPinnedCoords && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                <CheckCircle2 className="w-3 h-3" />
                Fixado
              </span>
            )}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Clique no mapa ou arraste o pino laranja <strong>L</strong> para a porta exata da cozinha (usado no frete por km, rotas e rastreamento).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleUseMyGps}
            disabled={gpsBusy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            {gpsBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <LocateFixed className="w-3.5 h-3.5" />
            )}
            <span>Usar GPS Atual</span>
          </button>
          <button
            type="button"
            onClick={() => void handleGeocodeAddress()}
            disabled={geocoding}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            {geocoding ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            <span>Buscar Endereço</span>
          </button>
          {hasPinnedCoords && (
            <button
              type="button"
              onClick={() => {
                onChangeCoords(null, null);
                setStatusMsg(
                  'Pino manual limpo. Salve para voltar à busca automática pelo endereço/bairro.',
                );
              }}
              title="Limpar pino manual"
              className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Limpar</span>
            </button>
          )}
        </div>
      </div>

      <div className="relative w-full h-[230px] sm:h-[260px]">
        <div ref={mapContainerRef} className="w-full h-full z-0" />
      </div>

      <div className="px-4 py-2 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-600 dark:text-slate-300">
          {statusMsg ||
            (hasPinnedCoords
              ? 'Coordenadas exatas da cozinha ativas para todos os cálculos de frete e mapas.'
              : 'Dica: arraste o pino L ou clique na sua rua exata em Caetetuba e salve.')}
        </span>
        {previewCoords && (
          <span className="font-mono-tabular text-slate-400">
            {previewCoords.lat.toFixed(5)}, {previewCoords.lng.toFixed(5)}
          </span>
        )}
      </div>
    </div>
  );
}
