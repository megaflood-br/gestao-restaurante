'use client';

import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  Bike,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ListChecks,
  Loader2,
  LocateFixed,
  LogOut,
  Map as MapIcon,
  MapPin,
  MessageSquare,
  Moon,
  Navigation,
  Package,
  Phone,
  RefreshCw,
  Route as RouteIcon,
  ShieldCheck,
  Sun,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import {
  CourierGpsMap,
  type RouteStopPin,
} from '@/components/CourierGpsMap';
import { parseStoreLocation } from '@/lib/brazil-cities';
import {
  formatPhoneBR,
  normalizePhoneDigits,
  phonesMatch,
} from '@/lib/crm-engine';
import { INITIAL_DELIVERY_STATE } from '@/lib/delivery-seed';
import {
  formatCurrencyBRL,
  formatDateTimeBR,
  formatTimeBR,
  getOrderPaymentLabel,
  LEDGER_TYPE_LABEL,
  ORDER_STATUS_META,
} from '@/lib/formatters';
import {
  getCourierFallbackUnitFee,
  getCourierTodaySummary,
  getEffectiveCourierFeeMode,
  getOrderCourierFee,
} from '@/lib/courier-payout';
import { formatDateBRFromYMD } from '@/lib/staff-engine';
import {
  authFetch,
  clearMemoryAuthToken,
  setActiveTenantSlug,
  setMemoryAuthToken,
} from '@/lib/auth-client';
import { getHomeRouteForRole } from '@/lib/rbac';
import type { AuthSessionResponse, AuthUserPublic } from '@/types/auth';
import type {
  Courier,
  CourierSettlement,
  CourierStatus,
  DeliveryStoreState,
  Order,
  OrderStatus,
} from '@/types/delivery';

const STORAGE_KEY = 'casa-tempero-delivery-v1';
const COURIER_SESSION_KEY = 'casa-tempero-courier-session';
const COURIER_PHONE_KEY = 'casa-tempero-courier-phone';

type CourierTab =
  | 'minhas_entregas'
  | 'disponiveis'
  | 'mapa'
  | 'concluidas'
  | 'pagamentos';

interface LatLngPoint {
  lat: number;
  lng: number;
}

interface OptimizedRouteResponse {
  ok?: boolean;
  usedOsrm?: boolean;
  fallbackReason?: string;
  originLatLng?: LatLngPoint | null;
  originAddress?: string;
  totalDistanceKm?: number | null;
  totalDurationMinutes?: number | null;
  returnDistanceKm?: number | null;
  returnDurationMinutes?: number | null;
  orderedStops?: RouteStopPin[];
  googleMapsMultiStopUrl?: string;
}

function hydrateDeliveryState(parsed: DeliveryStoreState): DeliveryStoreState {
  const isClean = Boolean(parsed.cleanResetAt);
  return {
    ...INITIAL_DELIVERY_STATE,
    ...parsed,
    store: {
      ...INITIAL_DELIVERY_STATE.store,
      ...parsed.store,
      evolution: {
        ...INITIAL_DELIVERY_STATE.store.evolution,
        ...(parsed.store?.evolution ?? {}),
        templates: {
          ...INITIAL_DELIVERY_STATE.store.evolution.templates,
          ...(parsed.store?.evolution?.templates ?? {}),
        },
      },
    },
    couriers: isClean
      ? Array.isArray(parsed.couriers)
        ? parsed.couriers
        : []
      : Array.isArray(parsed.couriers) && parsed.couriers.length > 0
        ? parsed.couriers
        : INITIAL_DELIVERY_STATE.couriers,
    orders: Array.isArray(parsed.orders)
      ? parsed.orders
      : isClean
        ? []
        : INITIAL_DELIVERY_STATE.orders,
    courierSettlements: Array.isArray(parsed.courierSettlements)
      ? parsed.courierSettlements
      : isClean
        ? []
        : INITIAL_DELIVERY_STATE.courierSettlements,
    employees: Array.isArray(parsed.employees)
      ? parsed.employees
      : isClean
        ? []
        : INITIAL_DELIVERY_STATE.employees,
    employeeLedger: Array.isArray(parsed.employeeLedger)
      ? parsed.employeeLedger
      : isClean
        ? []
        : INITIAL_DELIVERY_STATE.employeeLedger,
  };
}

export function CourierAppPage({
  tenantSlug = 'default',
}: {
  tenantSlug?: string;
} = {}) {
  setActiveTenantSlug(tenantSlug);
  const router = useRouter();
  useEffect(() => {
    setActiveTenantSlug(tenantSlug);
  }, [tenantSlug]);
  const [state, setState] = useState<DeliveryStoreState>(INITIAL_DELIVERY_STATE);
  const [authSessionUser, setAuthSessionUser] = useState<AuthUserPublic | null>(
    null,
  );
  const [selectedCourierId, setSelectedCourierId] = useState<string>('');
  const [courierFallback, setCourierFallback] = useState<Courier | null>(null);
  const [phoneInput, setPhoneInput] = useState<string>('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [activeTab, setActiveTab] = useState<CourierTab>('minhas_entregas');
  const [kitchenReadyAlert, setKitchenReadyAlert] = useState<{
    orderNumber: number;
    customerName: string;
    neighborhood: string;
    message?: string;
  } | null>(null);
  const [financeSubTab, setFinanceSubTab] = useState<'pagamentos' | 'concluidas'>(
    'pagamentos',
  );
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [expandedOrderIds, setExpandedOrderIds] = useState<
    Record<string, boolean>
  >({});
  const [batchSelectedIds, setBatchSelectedIds] = useState<string[]>([]);
  const [batchDispatching, setBatchDispatching] = useState(false);

  const [gpsActive, setGpsActive] = useState(false);
  const [driverPosition, setDriverPosition] = useState<LatLngPoint | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsLastSentAt, setGpsLastSentAt] = useState<string | null>(null);
  const lastGpsPublishMsRef = useRef<number>(0);

  const [optimizedRoute, setOptimizedRoute] =
    useState<OptimizedRouteResponse | null>(null);
  const [isOptimizingRoute, setIsOptimizingRoute] = useState(false);
  const lastRouteSignatureRef = useRef<string>('');

  const [isDark, setIsDark] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [confirmDeliveryOrder, setConfirmDeliveryOrder] = useState<Order | null>(
    null,
  );
  const [copiedSettlementId, setCopiedSettlementId] = useState<string | null>(
    null,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'error';
    message: string;
  } | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    if (!confirmDeliveryOrder) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmDeliveryOrder(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDeliveryOrder]);

  const verifyCourierSessionWithServer = useCallback(
    async (phone: string, clearOnNotFound = true) => {
      try {
        const res = await fetch('/api/couriers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'login_by_phone', phone }),
        });
        if (res.status === 404 || res.status === 403) {
          if (clearOnNotFound) {
            setCourierFallback(null);
            setSelectedCourierId('');
            try {
              localStorage.removeItem(COURIER_SESSION_KEY);
              localStorage.removeItem(COURIER_PHONE_KEY);
            } catch {
              // ignore
            }
          }
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          courier?: Courier;
          couriers?: Courier[];
          orders?: Order[];
          courierSettlements?: CourierSettlement[];
        };
        if (data.ok && data.courier) {
          setCourierFallback(data.courier);
          setSelectedCourierId(data.courier.id);
          setState((prev) => {
            const existingOtherSettlements = prev.courierSettlements.filter(
              (s) => s.courierId !== data.courier!.id,
            );
            const mergedSettlements = data.courierSettlements
              ? [...data.courierSettlements, ...existingOtherSettlements]
              : prev.courierSettlements;
            return {
              ...prev,
              couriers: data.couriers ?? prev.couriers,
              orders: data.orders ?? prev.orders,
              courierSettlements: mergedSettlements,
            };
          });
        }
      } catch {
        // Keep current state
      }
    },
    [],
  );

  const syncFromStorageOrServer = useCallback(
    async (forceServer = false, skipSavedPhoneVerify = false) => {
      try {
        if (!forceServer) {
          const localRaw = localStorage.getItem(STORAGE_KEY);
          if (localRaw) {
            const parsed = JSON.parse(localRaw) as DeliveryStoreState;
            if (parsed.store && parsed.orders && parsed.couriers) {
              setState(hydrateDeliveryState(parsed));
            }
          }
        }
        const res = await fetch('/api/delivery', { cache: 'no-store' });
        if (res.ok) {
          const serverData = hydrateDeliveryState(
            (await res.json()) as DeliveryStoreState,
          );
          setState(serverData);
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(serverData));
          } catch {
            // ignore
          }
        }
        if (!skipSavedPhoneVerify) {
          const savedPhone = localStorage.getItem(COURIER_PHONE_KEY);
          if (savedPhone) {
            await verifyCourierSessionWithServer(savedPhone, true);
          }
        }
      } catch {
        // Keep current state
      }
    },
    [verifyCourierSessionWithServer],
  );

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains('dark'));
    let active = true;

    async function initCourierPortal() {
      let unifiedAuthenticated = false;
      try {
        const res = await authFetch('/api/auth/session');
        if (res.ok) {
          const session = (await res.json()) as AuthSessionResponse;
          if (!active) return;
          if (session.authenticated && session.user) {
            if (session.token) setMemoryAuthToken(session.token);
            setAuthSessionUser(session.user);
            const targetRoute =
              session.homeRoute ?? getHomeRouteForRole(session.user.role);
            if (targetRoute === '/cozinha' || targetRoute === '/equipe') {
              router.replace(targetRoute);
              return;
            }
            if (session.user.role === 'motoboy') {
              unifiedAuthenticated = true;
              const syntheticCourier: Courier = {
                id: session.user.linkedEmployeeId || session.user.id,
                name: session.user.name,
                phone: session.user.phone || '',
                vehicle: 'Moto',
                plate: 'ATIVO',
                status: 'disponivel',
                active: true,
                deliveriesToday: 0,
              };
              setSelectedCourierId(syntheticCourier.id);
              setCourierFallback(syntheticCourier);
              if (session.user.phone) {
                verifyCourierSessionWithServer(
                  normalizePhoneDigits(session.user.phone),
                  false,
                );
              }
            }
          }
        }
      } catch {
        // Fallback to phone login
      }

      if (!unifiedAuthenticated) {
        try {
          const params = new URLSearchParams(window.location.search);
          const idFromUrl = params.get('id');
          const idFromStorage = localStorage.getItem(COURIER_SESSION_KEY);
          const phoneFromStorage = localStorage.getItem(COURIER_PHONE_KEY);
          if (idFromUrl) {
            setSelectedCourierId(idFromUrl);
            localStorage.setItem(COURIER_SESSION_KEY, idFromUrl);
          } else if (idFromStorage) {
            setSelectedCourierId(idFromStorage);
          }
          if (phoneFromStorage) {
            setPhoneInput(formatPhoneBR(phoneFromStorage));
          }
        } catch {
          // Ignore storage issues
        }
      }

      await syncFromStorageOrServer(false, unifiedAuthenticated);
    }

    initCourierPortal();

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as DeliveryStoreState;
        if (parsed.store && parsed.orders) {
          setState(hydrateDeliveryState(parsed));
        }
      } catch {
        // Ignore invalid JSON
      }
    };
    window.addEventListener('storage', handleStorage);

    let es: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      try {
        es = new EventSource('/api/orders/events');
        const applyIncomingOrder = (msg: MessageEvent) => {
          try {
            const payload = JSON.parse(msg.data) as {
              type?: string;
              order?: Order;
              message?: string;
            };
            if (!payload.order) return;
            const incoming = payload.order;
            setState((prev) => {
              const prevOrder = prev.orders.find((o) => o.id === incoming.id);
              const becameReadyForDelivery =
                incoming.status === 'pronto' &&
                incoming.deliveryMode === 'entrega' &&
                prevOrder?.status !== 'pronto';
              if (becameReadyForDelivery) {
                setKitchenReadyAlert({
                  orderNumber: incoming.orderNumber,
                  customerName: incoming.customerName,
                  neighborhood: incoming.neighborhood,
                  message: payload.message,
                });
                try {
                  const AudioCtx =
                    window.AudioContext ||
                    (window as unknown as { webkitAudioContext: typeof AudioContext })
                      .webkitAudioContext;
                  if (AudioCtx) {
                    const ctx = new AudioCtx();
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    osc.type = 'triangle';
                    osc.frequency.setValueAtTime(784, ctx.currentTime);
                    osc.frequency.setValueAtTime(1046.5, ctx.currentTime + 0.14);
                    gain.gain.setValueAtTime(0.11, ctx.currentTime);
                    gain.gain.exponentialRampToValueAtTime(
                      0.001,
                      ctx.currentTime + 0.42,
                    );
                    osc.connect(gain);
                    gain.connect(ctx.destination);
                    osc.start();
                    osc.stop(ctx.currentTime + 0.44);
                  }
                } catch {
                  // audio optional
                }
              }

              const exists = Boolean(prevOrder);
              const nextOrders = exists
                ? prev.orders.map((o) => (o.id === incoming.id ? incoming : o))
                : [incoming, ...prev.orders];
              const next = { ...prev, orders: nextOrders };
              try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
              } catch {
                // ignore
              }
              return next;
            });
          } catch {
            // ignore malformed event
          }
        };
        es.onmessage = applyIncomingOrder;
        es.addEventListener('order:created', applyIncomingOrder as EventListener);
        es.addEventListener('order:updated', applyIncomingOrder as EventListener);
      } catch {
        // SSE optional
      }
    }

    return () => {
      active = false;
      window.removeEventListener('storage', handleStorage);
      if (es) es.close();
    };
  }, [syncFromStorageOrServer, router, verifyCourierSessionWithServer]);

  // Browser GPS watcher + live server broadcast + Screen Wake Lock when activated by courier
  const liveCourierId = selectedCourierId || courierFallback?.id || '';
  useEffect(() => {
    if (!gpsActive) {
      setGpsLastSentAt(null);
      if (liveCourierId) {
        void fetch('/api/couriers/location', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ courierId: liveCourierId, clear: true }),
        }).catch(() => {});
      }
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Geolocalização não suportada neste aparelho.');
      setGpsActive(false);
      return;
    }

    setGpsError(null);
    lastGpsPublishMsRef.current = 0;

    // Keep screen awake on handlebar mount while live GPS tracking is active
    let wakeLockSentinel: { release: () => Promise<void> } | null = null;
    const requestWakeLock = async () => {
      try {
        const navWithWakeLock = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (navWithWakeLock.wakeLock && document.visibilityState === 'visible') {
          wakeLockSentinel = await navWithWakeLock.wakeLock.request('screen');
        }
      } catch {
        // Wake Lock is optional (unsupported browsers or low battery mode)
      }
    };
    void requestWakeLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const publishLocation = async (coords: GeolocationCoordinates) => {
      if (!liveCourierId) return;
      const now = Date.now();
      if (now - lastGpsPublishMsRef.current < 4000) return;
      lastGpsPublishMsRef.current = now;
      try {
        const res = await fetch('/api/couriers/location', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            courierId: liveCourierId,
            lat: coords.latitude,
            lng: coords.longitude,
            accuracy: coords.accuracy,
            heading: coords.heading,
            speed: coords.speed,
          }),
        });
        if (res.ok) {
          setGpsLastSentAt(new Date().toISOString());
        }
      } catch {
        // Ignore transient network errors
      }
    };

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setDriverPosition({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setGpsError(null);
        void publishLocation(pos.coords);
      },
      () => {
        setGpsError(
          'Não foi possível obter sua localização GPS. Verifique a permissão de localização no navegador.',
        );
        setGpsActive(false);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 },
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLockSentinel) {
        void wakeLockSentinel.release().catch(() => {});
      }
    };
  }, [gpsActive, liveCourierId]);

  const persistState = (
    updater: (prev: DeliveryStoreState) => DeliveryStoreState,
  ) => {
    setState((prev) => {
      const next = updater(prev);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const storeLoc = useMemo(() => parseStoreLocation(state.store), [state.store]);

  const storeFullOrigin = useMemo(
    () =>
      [
        state.store.address?.trim(),
        storeLoc.neighborhood,
        storeLoc.formattedCity || storeLoc.city,
        'Brasil',
      ]
        .filter(Boolean)
        .join(', '),
    [state.store.address, storeLoc],
  );

  const activeCourier: Courier | null = useMemo(() => {
    if (!selectedCourierId) return null;
    const byId = state.couriers.find((c) => c.id === selectedCourierId);
    const byAuthPhone =
      !byId && authSessionUser?.phone
        ? state.couriers.find((c) => phonesMatch(c.phone, authSessionUser.phone))
        : undefined;
    const byAuthName =
      !byId && !byAuthPhone && authSessionUser?.name
        ? state.couriers.find(
            (c) => c.name.toLowerCase() === authSessionUser.name.toLowerCase(),
          )
        : undefined;
    const candidate = byId ?? byAuthPhone ?? byAuthName ?? courierFallback;
    if (!candidate || candidate.active === false) return null;
    return candidate;
  }, [state.couriers, selectedCourierId, courierFallback, authSessionUser]);

  const myActiveOrders = useMemo(
    () =>
      activeCourier
        ? state.orders
            .filter(
              (o) =>
                o.courierId === activeCourier.id &&
                (o.status === 'entrega' || o.status === 'pronto'),
            )
            .sort((a, b) => {
              if (a.status === 'entrega' && b.status !== 'entrega') return -1;
              if (b.status === 'entrega' && a.status !== 'entrega') return 1;
              return a.createdAt.localeCompare(b.createdAt);
            })
        : [],
    [state.orders, activeCourier],
  );

  const availablePoolOrders = useMemo(
    () =>
      state.orders
        .filter(
          (o) =>
            o.deliveryMode === 'entrega' &&
            !o.courierId &&
            (o.status === 'pronto' || o.status === 'preparo'),
        )
        .sort((a, b) => {
          if (a.status === 'pronto' && b.status !== 'pronto') return -1;
          if (b.status === 'pronto' && a.status !== 'pronto') return 1;
          return a.createdAt.localeCompare(b.createdAt);
        }),
    [state.orders],
  );

  const myCompletedOrders = useMemo(
    () =>
      activeCourier
        ? state.orders
            .filter(
              (o) => o.courierId === activeCourier.id && o.status === 'finalizado',
            )
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        : [],
    [state.orders, activeCourier],
  );

  const mySettlements = useMemo(
    () =>
      activeCourier
        ? (state.courierSettlements ?? [])
            .filter((s) => s.courierId === activeCourier.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [],
    [state.courierSettlements, activeCourier],
  );

  const matchedEmployeeLedger = useMemo(() => {
    if (!activeCourier) return [];
    const emp = (state.employees ?? []).find((e) =>
      phonesMatch(e.phone, activeCourier.phone),
    );
    if (!emp) return [];
    return (state.employeeLedger ?? []).filter(
      (entry) => entry.employeeId === emp.id,
    );
  }, [activeCourier, state.employees, state.employeeLedger]);

  // Keep batchSelectedIds valid as pool orders change
  useEffect(() => {
    const validIds = new Set(availablePoolOrders.map((o) => o.id));
    setBatchSelectedIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [availablePoolOrders]);

  // Automatic Multi-Stop Route Optimizer for myActiveOrders
  const activeRouteSignature = useMemo(() => {
    if (!activeCourier || myActiveOrders.length === 0) return '';
    const stopsKey = myActiveOrders
      .map((o) => `${o.id}:${o.address}:${o.neighborhood}:${o.status}`)
      .join('|');
    // Round GPS slightly (3 decimals ~110m) to avoid recalc spam while riding
    const gpsKey = driverPosition
      ? `${driverPosition.lat.toFixed(3)},${driverPosition.lng.toFixed(3)}`
      : 'store';
    return `${stopsKey}@@${gpsKey}@@${storeFullOrigin}`;
  }, [activeCourier, myActiveOrders, driverPosition, storeFullOrigin]);

  const computeOptimizedRoute = useCallback(
    async (force = false) => {
      if (!activeCourier || myActiveOrders.length === 0) {
        setOptimizedRoute(null);
        lastRouteSignatureRef.current = '';
        return;
      }

      if (!force && lastRouteSignatureRef.current === activeRouteSignature) {
        return;
      }

      lastRouteSignatureRef.current = activeRouteSignature;
      setIsOptimizingRoute(true);
      try {
        const res = await fetch('/api/maps/optimize-route', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            originCoords: driverPosition,
            returnToStore: true,
            stops: myActiveOrders.map((o) => ({
              orderId: o.id,
              orderNumber: o.orderNumber,
              customerName: o.customerName,
              address: o.address,
              neighborhood: o.neighborhood,
              status: o.status,
            })),
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as OptimizedRouteResponse;
          setOptimizedRoute(data);
        }
      } catch {
        // Keep previous route if transient network error occurs
      } finally {
        setIsOptimizingRoute(false);
      }
    },
    [
      activeCourier,
      myActiveOrders,
      activeRouteSignature,
      driverPosition,
    ],
  );

  useEffect(() => {
    if (!activeRouteSignature) {
      setOptimizedRoute(null);
      lastRouteSignatureRef.current = '';
      return;
    }
    void computeOptimizedRoute(false);
  }, [activeRouteSignature, computeOptimizedRoute]);

  // Lookup stop metadata by orderId (using plain Record, avoiding Map shadowing)
  const stopMetaByOrderId = useMemo(() => {
    const record: Record<string, RouteStopPin> = {};
    for (const stop of optimizedRoute?.orderedStops ?? []) {
      record[stop.orderId] = stop;
    }
    return record;
  }, [optimizedRoute]);

  // Sort myActiveOrders strictly in the optimized stop sequence!
  const orderedActiveOrders = useMemo(() => {
    const stops = optimizedRoute?.orderedStops;
    if (!stops || stops.length === 0) return myActiveOrders;
    const rankRecord: Record<string, number> = {};
    stops.forEach((s, idx) => {
      rankRecord[s.orderId] = idx;
    });
    return [...myActiveOrders].sort((a, b) => {
      const ra = rankRecord[a.id] ?? 999;
      const rb = rankRecord[b.id] ?? 999;
      return ra - rb;
    });
  }, [myActiveOrders, optimizedRoute]);

  // Build routeStops for CourierGpsMap
  const mapRouteStops: RouteStopPin[] = useMemo(() => {
    if (activeTab === 'disponiveis' && selectedOrderId) {
      const target = availablePoolOrders.find((o) => o.id === selectedOrderId);
      if (target) {
        return [
          {
            stopNumber: 1,
            orderId: target.id,
            orderNumber: target.orderNumber,
            customerName: target.customerName,
            address: target.address,
            neighborhood: target.neighborhood,
            fullAddress: [
              target.address,
              target.neighborhood,
              storeLoc.formattedCity || storeLoc.city,
              'Brasil',
            ]
              .filter(Boolean)
              .join(', '),
            status: target.status,
          },
        ];
      }
    }

    if (
      optimizedRoute?.orderedStops &&
      optimizedRoute.orderedStops.length > 0 &&
      orderedActiveOrders.length > 0
    ) {
      // Keep only stops that are still active
      const activeSet = new Set(orderedActiveOrders.map((o) => o.id));
      return optimizedRoute.orderedStops
        .filter((s) => activeSet.has(s.orderId))
        .map((s, idx) => ({ ...s, stopNumber: idx + 1 }));
    }

    return orderedActiveOrders.map((order, idx) => ({
      stopNumber: idx + 1,
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      address: order.address,
      neighborhood: order.neighborhood,
      fullAddress: [
        order.address,
        order.neighborhood,
        storeLoc.formattedCity || storeLoc.city,
        'Brasil',
      ]
        .filter(Boolean)
        .join(', '),
      status: order.status,
    }));
  }, [
    activeTab,
    selectedOrderId,
    availablePoolOrders,
    optimizedRoute,
    orderedActiveOrders,
    storeLoc,
  ]);

  // Auto-select first active order when lists change
  useEffect(() => {
    if (activeTab === 'pagamentos') return;

    const visibleList =
      activeTab === 'minhas_entregas' || activeTab === 'mapa'
        ? orderedActiveOrders
        : activeTab === 'disponiveis'
          ? availablePoolOrders
          : myCompletedOrders;

    if (visibleList.length === 0) {
      setSelectedOrderId('');
      return;
    }

    if (!visibleList.some((o) => o.id === selectedOrderId)) {
      setSelectedOrderId(visibleList[0].id);
    }
  }, [
    activeTab,
    orderedActiveOrders,
    availablePoolOrders,
    myCompletedOrders,
    selectedOrderId,
  ]);

  const selectedOrder: Order | null = useMemo(
    () => state.orders.find((o) => o.id === selectedOrderId) ?? null,
    [state.orders, selectedOrderId],
  );

  const handleCourierPhoneLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const digits = normalizePhoneDigits(phoneInput);
    if (digits.length < 8) {
      setLoginError(
        'Informe seu número de WhatsApp com DDD (mínimo 8 dígitos).',
      );
      return;
    }

    setLoggingIn(true);
    try {
      const localActive = state.couriers.find(
        (c) => c.active !== false && phonesMatch(c.phone, digits),
      );
      const localAny =
        localActive ?? state.couriers.find((c) => phonesMatch(c.phone, digits));

      if (localAny) {
        if (localAny.active === false) {
          setLoginError(
            'Cadastro de entregador inativo. Fale com a gerência para reativar.',
          );
          setLoggingIn(false);
          return;
        }
        setSelectedCourierId(localAny.id);
        setCourierFallback(localAny);
        setActiveTab('minhas_entregas');
        setFeedback(null);
        try {
          localStorage.setItem(COURIER_SESSION_KEY, localAny.id);
          localStorage.setItem(
            COURIER_PHONE_KEY,
            normalizePhoneDigits(localAny.phone) || digits,
          );
        } catch {
          // Ignore storage failures
        }
        verifyCourierSessionWithServer(
          normalizePhoneDigits(localAny.phone) || digits,
        );
        setLoggingIn(false);
        return;
      }

      const res = await fetch('/api/couriers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login_by_phone', phone: digits }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        courier?: Courier;
        couriers?: Courier[];
        orders?: Order[];
        courierSettlements?: CourierSettlement[];
      };

      if (!res.ok || !data.ok || !data.courier) {
        setLoginError(
          data.error || 'Nenhum entregador encontrado com este WhatsApp.',
        );
        setLoggingIn(false);
        return;
      }

      const found = data.courier;
      setSelectedCourierId(found.id);
      setCourierFallback(found);
      setActiveTab('minhas_entregas');
      setFeedback(null);
      setState((prev) => ({
        ...prev,
        couriers: data.couriers ?? prev.couriers,
        orders: data.orders ?? prev.orders,
        courierSettlements: data.courierSettlements
          ? [
              ...data.courierSettlements,
              ...prev.courierSettlements.filter(
                (s) => s.courierId !== found.id,
              ),
            ]
          : prev.courierSettlements,
      }));
      try {
        localStorage.setItem(COURIER_SESSION_KEY, found.id);
        localStorage.setItem(
          COURIER_PHONE_KEY,
          normalizePhoneDigits(found.phone) || digits,
        );
      } catch {
        // Ignore storage failures
      }
    } catch {
      setLoginError(
        'Não foi possível validar o WhatsApp agora. Tente novamente.',
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogoutCourier = async () => {
    const cameFromUnifiedAuth = Boolean(authSessionUser?.role === 'motoboy');
    if (cameFromUnifiedAuth) {
      try {
        await authFetch('/api/auth/logout', { method: 'POST' });
      } catch {
        // ignore
      }
      clearMemoryAuthToken();
      setAuthSessionUser(null);
    }
    setSelectedCourierId('');
    setCourierFallback(null);
    setSelectedOrderId('');
    setOptimizedRoute(null);
    setFeedback(null);
    setLoginError(null);
    setPhoneInput('');
    try {
      localStorage.removeItem(COURIER_SESSION_KEY);
      localStorage.removeItem(COURIER_PHONE_KEY);
    } catch {
      // Ignore storage failures
    }
    if (cameFromUnifiedAuth) {
      router.replace('/');
    }
  };

  const handleCopySettlementReceipt = async (
    settlementId: string,
    text: string,
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSettlementId(settlementId);
      setTimeout(() => setCopiedSettlementId(null), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleToggleTheme = () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle('dark', nextDark);
    try {
      localStorage.setItem('vertice-theme', nextDark ? 'dark' : 'light');
    } catch {
      // Ignore
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await syncFromStorageOrServer(true);
    if (myActiveOrders.length > 0) {
      await computeOptimizedRoute(true);
    }
    setRefreshing(false);
  };

  const handleChangeCourierStatus = async (status: CourierStatus) => {
    if (!activeCourier) return;
    persistState((prev) => ({
      ...prev,
      couriers: prev.couriers.map((c) =>
        c.id === activeCourier.id ? { ...c, status } : c,
      ),
    }));
    await fetch('/api/couriers', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: activeCourier.id, updates: { status } }),
    }).catch(() => {});
  };

  const handleOrderTransition = async (
    order: Order,
    nextStatus: OrderStatus,
    assignToMe = true,
  ) => {
    if (!activeCourier) return;
    setBusyOrderId(order.id);
    setFeedback(null);
    const now = new Date().toISOString();
    const targetCourierId = assignToMe ? activeCourier.id : order.courierId;

    persistState((prev) => {
      const updatedOrders = prev.orders.map((o) =>
        o.id === order.id
          ? {
              ...o,
              status: nextStatus,
              courierId: targetCourierId,
              updatedAt: now,
              history: [...o.history, { status: nextStatus, at: now }],
            }
          : o,
      );

      return {
        ...prev,
        orders: updatedOrders,
        couriers: prev.couriers.map((c) => {
          if (c.id !== activeCourier.id) return c;
          if (nextStatus === 'entrega') {
            return { ...c, status: 'em_rota' as const };
          }
          if (nextStatus === 'finalizado') {
            const stillInRoute = updatedOrders.some(
              (o) =>
                o.courierId === activeCourier.id && o.status === 'entrega',
            );
            return {
              ...c,
              deliveriesToday: c.deliveriesToday + 1,
              status: stillInRoute ? ('em_rota' as const) : ('disponivel' as const),
            };
          }
          return c;
        }),
      };
    });

    try {
      const res = await fetch('/api/orders', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: order.id,
          status: nextStatus,
          courierId: targetCourierId,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          whatsappLog?: DeliveryStoreState['whatsappLogs'][number] | null;
        };
        if (data.whatsappLog) {
          const log = data.whatsappLog;
          persistState((prev) => ({
            ...prev,
            whatsappLogs: [log, ...prev.whatsappLogs],
          }));
        }
      }
      setFeedback({
        type: 'ok',
        message:
          nextStatus === 'finalizado'
            ? `Pedido #${order.orderNumber} concluído!`
            : `Pedido #${order.orderNumber} adicionado à sua rota.`,
      });
      if (assignToMe && activeTab === 'disponiveis') {
        setActiveTab('minhas_entregas');
      }
    } catch {
      setFeedback({
        type: 'ok',
        message:
          nextStatus === 'finalizado'
            ? `Pedido #${order.orderNumber} marcado como entregue.`
            : `Pedido #${order.orderNumber} em rota.`,
      });
    } finally {
      setBusyOrderId(null);
    }
  };

  // Batch pickup: assume multiple ready orders at once and automatically build multi-stop route!
  const handleBatchPickupOrders = async (ordersToTake: Order[]) => {
    if (!activeCourier || ordersToTake.length === 0) return;
    setBatchDispatching(true);
    setFeedback(null);
    const now = new Date().toISOString();
    const takenIds = new Set(ordersToTake.map((o) => o.id));

    persistState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        takenIds.has(o.id)
          ? {
              ...o,
              status: 'entrega' as const,
              courierId: activeCourier.id,
              updatedAt: now,
              history: [...o.history, { status: 'entrega' as const, at: now }],
            }
          : o,
      ),
      couriers: prev.couriers.map((c) =>
        c.id === activeCourier.id ? { ...c, status: 'em_rota' as const } : c,
      ),
    }));

    try {
      for (const ord of ordersToTake) {
        const res = await fetch('/api/orders', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: ord.id,
            status: 'entrega',
            courierId: activeCourier.id,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            whatsappLog?: DeliveryStoreState['whatsappLogs'][number] | null;
          };
          if (data.whatsappLog) {
            const log = data.whatsappLog;
            persistState((prev) => ({
              ...prev,
              whatsappLogs: [log, ...prev.whatsappLogs],
            }));
          }
        }
      }
      setBatchSelectedIds([]);
      setActiveTab('minhas_entregas');
      setFeedback({
        type: 'ok',
        message: `${ordersToTake.length} pedidos assumidos! Montando a melhor sequência de entrega...`,
      });
    } catch {
      setBatchSelectedIds([]);
      setActiveTab('minhas_entregas');
    } finally {
      setBatchDispatching(false);
    }
  };

  const toggleBatchOrder = (orderId: string) => {
    setBatchSelectedIds((prev) =>
      prev.includes(orderId)
        ? prev.filter((id) => id !== orderId)
        : [...prev, orderId],
    );
  };

  const toggleExpandOrder = (orderId: string) => {
    setExpandedOrderIds((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  const storeInitial = (state.store.name || 'P').trim().charAt(0).toUpperCase();
  const courierFirstName = activeCourier
    ? activeCourier.name.trim().split(/\s+/)[0]
    : '';
  const activeCourierFeeMode = getEffectiveCourierFeeMode(activeCourier);
  const unitFee = getCourierFallbackUnitFee(activeCourier, state.store);
  const todayCourierSummary = useMemo(() => {
    if (!activeCourier) {
      return { deliveriesCount: 0, feesTotal: 0 };
    }
    return getCourierTodaySummary({
      courier: activeCourier,
      orders: state.orders,
      store: state.store,
    });
  }, [activeCourier, state.orders, state.store]);
  const todayDeliveriesCount = todayCourierSummary.deliveriesCount;
  const estimatedTodayFees = todayCourierSummary.feesTotal;
  const estimatedTodayTotal = activeCourier
    ? Number((estimatedTodayFees + (activeCourier.fixedDailyPay ?? 0)).toFixed(2))
    : 0;
  const totalReceivedHistory = useMemo(
    () =>
      mySettlements.reduce((sum, item) => sum + (item.totalPaid || 0), 0),
    [mySettlements],
  );

  const visibleOrders =
    activeTab === 'minhas_entregas'
      ? orderedActiveOrders
      : activeTab === 'disponiveis'
        ? availablePoolOrders
        : myCompletedOrders;

  const readyPoolOrders = useMemo(
    () => availablePoolOrders.filter((o) => o.status === 'pronto'),
    [availablePoolOrders],
  );

  const selectedOrderDestinationAddress = useMemo(() => {
    if (!selectedOrder) return '';
    return [
      selectedOrder.address,
      selectedOrder.neighborhood,
      storeLoc.formattedCity || storeLoc.city,
      'Brasil',
    ]
      .filter(Boolean)
      .join(', ');
  }, [selectedOrder, storeLoc]);

  const activeRouteExternalUrl = useMemo(() => {
    if (optimizedRoute?.googleMapsMultiStopUrl) {
      return optimizedRoute.googleMapsMultiStopUrl;
    }
    if (orderedActiveOrders.length === 0) return '';
    const addresses = orderedActiveOrders.map((o) =>
      [
        o.address,
        o.neighborhood,
        storeLoc.formattedCity || storeLoc.city,
        'Brasil',
      ]
        .filter(Boolean)
        .join(', '),
    );
    const originParam = driverPosition
      ? `${driverPosition.lat},${driverPosition.lng}`
      : storeFullOrigin;
    const dest = addresses[addresses.length - 1];
    const waypoints = addresses.slice(0, -1);
    const params = new URLSearchParams();
    params.set('api', '1');
    if (originParam) params.set('origin', originParam);
    params.set('destination', dest);
    if (waypoints.length > 0) params.set('waypoints', waypoints.join('|'));
    params.set('travelmode', 'driving');
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }, [optimizedRoute, orderedActiveOrders, driverPosition, storeFullOrigin, storeLoc]);

  // Render a single scannable, mobile-first delivery card
  const renderOrderCard = (order: Order, listMode: 'rotas' | 'disponiveis' | 'concluidas') => {
    const isSelected = order.id === selectedOrder?.id;
    const isExpanded = Boolean(expandedOrderIds[order.id]);
    const isBatchChecked = batchSelectedIds.includes(order.id);
    const stopMeta = listMode === 'rotas' ? stopMetaByOrderId[order.id] : undefined;
    const stopNumber =
      listMode === 'rotas'
        ? stopMeta?.stopNumber ??
          orderedActiveOrders.findIndex((o) => o.id === order.id) + 1
        : null;

    const cleanCustomerPhone = order.customerPhone.replace(/\D/g, '');
    const waPhone = cleanCustomerPhone.startsWith('55')
      ? cleanCustomerPhone
      : `55${cleanCustomerPhone}`;
    const isBusy = busyOrderId === order.id;

    const changeNeeded =
      order.paymentMethod === 'dinheiro' &&
      order.changeFor &&
      order.changeFor > order.total
        ? Number((order.changeFor - order.total).toFixed(2))
        : 0;

    const needsCollection =
      order.paymentMethod === 'dinheiro' ||
      order.paymentMethod === 'cartao_entrega';

    const totalItemsCount = order.items.reduce(
      (sum, item) => sum + item.quantity,
      0,
    );
    const itemsOneLine = order.items
      .map((item) => `${item.quantity}x ${item.name}`)
      .join(', ');

    const singleMapsUrl = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
      driverPosition
        ? `${driverPosition.lat},${driverPosition.lng}`
        : storeFullOrigin,
    )}&destination=${encodeURIComponent(
      [
        order.address,
        order.neighborhood,
        storeLoc.formattedCity || storeLoc.city,
        'Brasil',
      ]
        .filter(Boolean)
        .join(', '),
    )}&travelmode=driving`;

    return (
      <article
        key={order.id}
        onClick={() => setSelectedOrderId(order.id)}
        className={`bg-white dark:bg-[#13151c] border rounded-2xl p-4 space-y-3 transition-colors ${
          isSelected
            ? 'border-orange-500 ring-2 ring-orange-500/15'
            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
        }`}
      >
        {/* Row 1: Stop Number + Order # + Leg ETA + Status */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {listMode === 'disponiveis' && availablePoolOrders.length >= 2 && (
              <button
                type="button"
                aria-label={`Selecionar pedido #${order.orderNumber} para rota`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleBatchOrder(order.id);
                }}
                className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  isBatchChecked
                    ? 'bg-orange-600 border-orange-600 text-white'
                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                }`}
              >
                {isBatchChecked && <Check className="w-4 h-4" />}
              </button>
            )}

            {stopNumber !== null && orderedActiveOrders.length >= 2 && (
              <span
                className={`w-7 h-7 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 ${
                  stopNumber === 1
                    ? 'bg-emerald-600 text-white'
                    : 'bg-orange-600 text-white'
                }`}
              >
                {stopNumber}
              </span>
            )}

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-sm font-extrabold font-mono-tabular text-slate-900 dark:text-white">
                  #{order.orderNumber}
                </span>
                <span className="text-xs text-slate-400">·</span>
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate max-w-[140px]">
                  {order.customerName}
                </span>
                {stopMeta?.legDurationMinutes && (
                  <span className="text-xs font-mono-tabular font-semibold text-orange-600 dark:text-orange-400">
                    · ~{stopMeta.legDurationMinutes} min
                  </span>
                )}
              </div>
            </div>
          </div>

          <span
            className={`text-xs font-bold shrink-0 ${
              ORDER_STATUS_META[order.status].textClass
            }`}
          >
            {order.status === 'entrega'
              ? 'Em rota'
              : order.status === 'pronto'
                ? 'Pronto'
                : ORDER_STATUS_META[order.status].label}
          </span>
        </div>

        {/* Row 2: HERO ADDRESS BLOCK — Largest, cleanest typography for daylight scanning */}
        <div className="space-y-0.5">
          <p className="text-base sm:text-[17px] font-bold text-slate-950 dark:text-white leading-snug">
            {order.address}
            {order.complement ? ` — ${order.complement}` : ''}
          </p>
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
            <span>{order.neighborhood || 'Bairro não informado'}</span>
            {stopMeta?.legDistanceKm ? (
              <span className="font-mono-tabular text-slate-500">
                · {stopMeta.legDistanceKm.toFixed(1)} km
              </span>
            ) : typeof order.distanceKm === 'number' ? (
              <span className="font-mono-tabular text-slate-500">
                · {order.distanceKm.toFixed(1)} km
              </span>
            ) : null}
            <span className="font-mono-tabular text-slate-400">
              · {formatTimeBR(order.createdAt)}
            </span>
            <span className="font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400">
              · Taxa:{' '}
              {formatCurrencyBRL(
                getOrderCourierFee(order, activeCourier, state.store),
              )}
            </span>
          </p>
          {order.notes && (
            <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/35 px-2.5 py-1.5 rounded-lg mt-1.5">
              Obs.: {order.notes}
            </p>
          )}
        </div>

        {/* Row 3: Crystal-Clear Payment Alert (Cobrar vs Já Pago) */}
        {needsCollection ? (
          <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-amber-900 dark:text-amber-200 uppercase tracking-wide">
                Cobrar {formatCurrencyBRL(order.total)} ·{' '}
                {getOrderPaymentLabel(order, state.store)}
              </p>
              {order.paymentMethod === 'dinheiro' && changeNeeded > 0 && (
                <p className="text-xs font-bold font-mono-tabular text-amber-800 dark:text-amber-300 mt-0.5">
                  Troco p/ {formatCurrencyBRL(order.changeFor || 0)} → Levar{' '}
                  {formatCurrencyBRL(changeNeeded)}
                </p>
              )}
              {order.paymentMethod === 'cartao_entrega' && (
                <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300 mt-0.5">
                  Levar maquininha de cartão
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              Já pago ({getOrderPaymentLabel(order, state.store)}) · Não cobrar
            </span>
            <span className="font-mono-tabular text-slate-500 dark:text-slate-400 font-medium">
              {formatCurrencyBRL(order.total)}
            </span>
          </div>
        )}

        {/* Row 4: Compact Collapsible Items Summary */}
        <div
          className="border-t border-slate-100 dark:border-slate-800/80 pt-2"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => toggleExpandOrder(order.id)}
            className="w-full flex items-center justify-between gap-2 text-left text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 py-0.5"
          >
            <span className="truncate">
              <strong className="text-slate-800 dark:text-slate-200 font-mono-tabular">
                {totalItemsCount} {totalItemsCount === 1 ? 'item' : 'itens'}
              </strong>
              {' · '}
              {itemsOneLine}
            </span>
            {isExpanded ? (
              <ChevronUp className="w-4 h-4 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 shrink-0" />
            )}
          </button>

          {isExpanded && (
            <div className="mt-2 space-y-1 pl-1 text-xs text-slate-700 dark:text-slate-300">
              {order.items.map((item) => (
                <p key={item.id}>
                  <strong className="font-mono-tabular">
                    {item.quantity}x
                  </strong>{' '}
                  {item.name}
                </p>
              ))}
            </div>
          )}
        </div>

        {/* Row 5: Clean Thumb-Zone Action Bar (Compact icons + 1 Big Primary CTA) */}
        <div
          className="pt-1 flex items-center gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          {listMode !== 'concluidas' && (
            <>
              <a
                href={`tel:${cleanCustomerPhone}`}
                aria-label={`Ligar para ${order.customerName}`}
                title="Ligar para o cliente"
                className="min-h-[46px] min-w-[46px] inline-flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
              >
                <Phone className="w-4 h-4" />
              </a>
              <a
                href={`https://wa.me/${waPhone}?text=${encodeURIComponent(
                  `Olá ${order.customerName}, sou ${activeCourier?.name ?? 'seu entregador'} da ${state.store.name}. Estou a caminho com seu pedido #${order.orderNumber}!`,
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`WhatsApp de ${order.customerName}`}
                title="Enviar WhatsApp"
                className="min-h-[46px] min-w-[46px] inline-flex items-center justify-center rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors shrink-0"
              >
                <MessageSquare className="w-4 h-4" />
              </a>
              <a
                href={singleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Abrir GPS para pedido #${order.orderNumber}`}
                title="Abrir este endereço no Google Maps"
                className="min-h-[46px] min-w-[46px] inline-flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0"
              >
                <MapPin className="w-4 h-4 text-orange-600 dark:text-orange-400" />
              </a>
            </>
          )}

          {listMode === 'disponiveis' && (
            <button
              type="button"
              disabled={isBusy || batchDispatching}
              onClick={() => handleOrderTransition(order, 'entrega', true)}
              className="min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-white bg-orange-600 hover:bg-orange-700 rounded-xl disabled:opacity-60 transition-colors"
            >
              <Truck className="w-4 h-4 shrink-0" />
              <span>{isBusy ? 'Assumindo...' : 'Pegar Pedido'}</span>
            </button>
          )}

          {listMode === 'rotas' && order.status === 'pronto' && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleOrderTransition(order, 'entrega', true)}
              className="min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-white bg-orange-600 hover:bg-orange-700 rounded-xl disabled:opacity-60 transition-colors"
            >
              <Navigation className="w-4 h-4 shrink-0" />
              <span>{isBusy ? 'Atualizando...' : 'Saí p/ Entregar'}</span>
            </button>
          )}

          {listMode === 'rotas' && order.status === 'entrega' && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setConfirmDeliveryOrder(order)}
              className="min-h-[46px] flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl disabled:opacity-60 transition-colors"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{isBusy ? 'Salvando...' : 'Confirmar Entrega'}</span>
            </button>
          )}

          {listMode === 'concluidas' && (
            <div className="min-h-[40px] flex-1 flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl">
              <Clock className="w-3.5 h-3.5" />
              <span>Entregue às {formatTimeBR(order.updatedAt)}</span>
            </div>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="min-h-screen bg-[#f6f7f9] dark:bg-[#0c0d11] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Compact Sticky Header (56px / h-14 — keeps mobile viewport open for orders) */}
      <header className="h-14 bg-white dark:bg-[#13151c] border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 flex items-center justify-between gap-2 sticky top-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          {state.store.logoImage && !logoFailed ? (
            <img
              src={state.store.logoImage}
              alt={state.store.name}
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
              className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          ) : (
            <span className="w-8 h-8 rounded-lg bg-orange-600 text-white text-sm font-extrabold flex items-center justify-center shrink-0">
              {storeInitial}
            </span>
          )}
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 dark:text-white truncate leading-tight">
              {activeCourier ? courierFirstName : state.store.name}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate leading-tight">
              {activeCourier
                ? `${todayDeliveriesCount} hoje · ${formatCurrencyBRL(estimatedTodayTotal)}`
                : 'Portal do Motoboy'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeCourier && (
            <select
              aria-label="Meu status de trabalho"
              value={activeCourier.status}
              onChange={(e) =>
                handleChangeCourierStatus(e.target.value as CourierStatus)
              }
              className={`h-9 px-2.5 text-xs font-bold rounded-lg border transition-colors ${
                activeCourier.status === 'disponivel'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                  : activeCourier.status === 'em_rota'
                    ? 'bg-orange-50 dark:bg-orange-950/50 border-orange-200 dark:border-orange-800 text-orange-800 dark:text-orange-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <option value="disponivel">Disponível</option>
              <option value="em_rota">Em Rota</option>
              <option value="offline">Pausa</option>
            </select>
          )}

          <button
            type="button"
            onClick={handleRefresh}
            aria-label="Atualizar entregas"
            className="h-9 w-9 inline-flex items-center justify-center text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
          >
            <RefreshCw
              className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`}
            />
          </button>

          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={isDark ? 'Tema claro' : 'Tema escuro'}
            className="h-9 w-9 inline-flex items-center justify-center text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {(authSessionUser?.role === 'admin' ||
            authSessionUser?.role === 'gerente') && (
            <Link
              href="/"
              className="h-9 hidden sm:inline-flex items-center px-3 text-xs font-semibold text-orange-700 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-800 rounded-lg whitespace-nowrap"
            >
              Admin
            </Link>
          )}

          {activeCourier && (
            <button
              type="button"
              onClick={handleLogoutCourier}
              aria-label="Sair"
              className="h-9 px-2.5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sair</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-3 py-3 sm:p-6 pb-24 lg:pb-10 space-y-4">
        {/* COURIER LOGIN SCREEN */}
        {!activeCourier ? (
          <section className="max-w-md mx-auto py-6 sm:py-10">
            <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-7 space-y-5">
              <div className="space-y-1.5">
                <div className="w-11 h-11 rounded-xl bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-800 text-orange-600 dark:text-orange-400 flex items-center justify-center mb-3">
                  <Bike className="w-6 h-6" />
                </div>
                <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                  Entrar no Painel do Motoboy
                </h1>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Digite seu número de WhatsApp cadastrado pela gerência para
                  receber pedidos, montar rotas automáticas e ver seus ganhos.
                </p>
              </div>

              {loginError && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 flex items-start gap-2 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{loginError}</span>
                </div>
              )}

              <form onSubmit={handleCourierPhoneLogin} className="space-y-4">
                <div>
                  <label
                    htmlFor="courier-phone-login"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    WhatsApp / Celular (DDD + Número)
                  </label>
                  <input
                    id="courier-phone-login"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    autoFocus
                    value={phoneInput}
                    onChange={(e) => {
                      setPhoneInput(e.target.value);
                      if (loginError) setLoginError(null);
                    }}
                    placeholder="(11) 97310-4482"
                    className="w-full min-h-[48px] px-3.5 py-2.5 text-base font-mono-tabular bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loggingIn}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-bold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-60 rounded-xl transition-colors"
                >
                  <Phone className="w-4 h-4" />
                  <span>
                    {loggingIn
                      ? 'Validando WhatsApp...'
                      : 'Entrar com WhatsApp'}
                  </span>
                </button>
              </form>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-3">
                Não conseguiu entrar? Peça à gerência para conferir seu número
                de WhatsApp na aba Entregadores.
              </p>
            </div>
          </section>
        ) : (
          <>
            {/* Feedback / GPS Notice */}
            {feedback && (
              <div
                className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
                  feedback.type === 'ok'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                    : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
                }`}
              >
                <span>{feedback.message}</span>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  aria-label="Fechar aviso"
                  className="p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {gpsError && (
              <div className="px-3.5 py-2 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{gpsError}</span>
              </div>
            )}

            {kitchenReadyAlert && (
              <div
                role="status"
                className="px-4 py-3 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-950 dark:text-emerald-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-start gap-2.5 text-xs">
                  <Bike className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-bold">
                      Pedido #{kitchenReadyAlert.orderNumber} pronto na cozinha!
                    </p>
                    <p className="text-emerald-800 dark:text-emerald-200">
                      {kitchenReadyAlert.customerName} · {kitchenReadyAlert.neighborhood} — disponível para retirar e iniciar a entrega.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('disponiveis');
                      setKitchenReadyAlert(null);
                    }}
                    className="px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap"
                  >
                    Ver Prontos p/ Pegar
                  </button>
                  <button
                    type="button"
                    onClick={() => setKitchenReadyAlert(null)}
                    className="px-2 py-1.5 text-xs text-emerald-700 dark:text-emerald-300 hover:underline"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            )}

            {/* DESKTOP TOP TABS (hidden on mobile where bottom nav rules) */}
            <div
              role="tablist"
              aria-label="Categorias do painel do motoboy"
              className="hidden lg:grid grid-cols-4 gap-1.5 p-1.5 bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
            >
              {(
                [
                  {
                    id: 'minhas_entregas' as const,
                    label: `Minhas Rotas (${myActiveOrders.length})`,
                  },
                  {
                    id: 'disponiveis' as const,
                    label: `Prontos p/ Pegar (${availablePoolOrders.length})`,
                  },
                  {
                    id: 'concluidas' as const,
                    label: `Entregues (${myCompletedOrders.length})`,
                  },
                  {
                    id: 'pagamentos' as const,
                    label: `Pagamentos (${mySettlements.length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  onClick={() => {
                    setActiveTab(tab.id);
                    if (tab.id === 'pagamentos') setFinanceSubTab('pagamentos');
                    if (tab.id === 'concluidas') setFinanceSubTab('concluidas');
                  }}
                  className={`min-h-[42px] px-4 py-2 text-sm font-semibold rounded-lg transition-colors text-center ${
                    activeTab === tab.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* MOBILE DEDICATED MAP TAB */}
            {activeTab === 'mapa' ? (
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h1 className="text-base font-bold text-slate-900 dark:text-white">
                      Mapa da Rota
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {orderedActiveOrders.length >= 2
                        ? `${orderedActiveOrders.length} paradas na sequência mais rápida`
                        : orderedActiveOrders.length === 1
                          ? '1 entrega ativa no mapa'
                          : 'Nenhuma entrega em andamento'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setGpsActive((v) => !v)}
                    className={`min-h-[40px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                      gpsActive
                        ? 'bg-sky-600 border-sky-600 text-white'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <LocateFixed
                      className={`w-4 h-4 ${gpsActive && gpsLastSentAt ? 'animate-pulse' : ''}`}
                    />
                    {gpsActive
                      ? gpsLastSentAt
                        ? 'GPS Ao Vivo'
                        : 'Conectando GPS...'
                      : 'Ativar GPS Ao Vivo'}
                  </button>
                </div>

                <CourierGpsMap
                  storeName={state.store.name}
                  storeAddress={storeFullOrigin}
                  destinationLabel={selectedOrder?.customerName}
                  destinationAddress={selectedOrderDestinationAddress}
                  courierCoords={driverPosition}
                  routeStops={mapRouteStops}
                  originLatLng={optimizedRoute?.originLatLng ?? null}
                  totalDistanceKm={optimizedRoute?.totalDistanceKm ?? null}
                  totalDurationMinutes={
                    optimizedRoute?.totalDurationMinutes ?? null
                  }
                  googleMapsMultiStopUrl={activeRouteExternalUrl}
                  activeStopOrderId={selectedOrderId || null}
                  onSelectStop={(orderId) => setSelectedOrderId(orderId)}
                  isOptimizingRoute={isOptimizingRoute}
                  onRecalculateRoute={() => void computeOptimizedRoute(true)}
                  usedOsrm={Boolean(optimizedRoute?.usedOsrm)}
                  fullHeight
                />

                {/* Quick action card for the currently tapped stop on the map */}
                {selectedOrder &&
                  orderedActiveOrders.some((o) => o.id === selectedOrder.id) && (
                    <div className="pt-1">
                      {renderOrderCard(selectedOrder, 'rotas')}
                    </div>
                  )}
              </section>
            ) : activeTab === 'pagamentos' ? (
              /* EARNINGS & COMPLETED HISTORY SECTION (unified cleanly for mobile "Ganhos" tab) */
              <section className="space-y-4">
                {/* Mobile Segmented Switch between Pagamentos & Entregues */}
                <div className="lg:hidden grid grid-cols-2 gap-1.5 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setFinanceSubTab('pagamentos')}
                    className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors ${
                      financeSubTab === 'pagamentos'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Pagamentos ({mySettlements.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFinanceSubTab('concluidas')}
                    className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors ${
                      financeSubTab === 'concluidas'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Entregues ({myCompletedOrders.length})
                  </button>
                </div>

                {financeSubTab === 'concluidas' ? (
                  <div className="space-y-3">
                    {myCompletedOrders.length === 0 ? (
                      <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-1.5">
                        <Package className="w-7 h-7 mx-auto text-slate-400" />
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          Nenhuma entrega concluída ainda
                        </p>
                      </div>
                    ) : (
                      myCompletedOrders.map((order) =>
                        renderOrderCard(order, 'concluidas'),
                      )
                    )}
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Turno Hoje
                        </p>
                        <p className="text-xl sm:text-2xl font-extrabold font-mono-tabular text-slate-900 dark:text-white mt-1">
                          {formatCurrencyBRL(estimatedTodayTotal)}
                        </p>
                        <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                          {todayDeliveriesCount}{' '}
                          {todayDeliveriesCount === 1 ? 'entrega' : 'entregas'}
                        </p>
                      </div>

                      <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Total Recebido
                        </p>
                        <p className="text-xl sm:text-2xl font-extrabold font-mono-tabular text-emerald-700 dark:text-emerald-400 mt-1">
                          {formatCurrencyBRL(totalReceivedHistory)}
                        </p>
                        <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                          {mySettlements.length} fechamento(s)
                        </p>
                      </div>

                      <div className="col-span-2 sm:col-span-1 bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Chave Pix & Taxa
                        </p>
                        <p className="text-sm font-bold font-mono-tabular text-slate-900 dark:text-white mt-1 truncate">
                          {activeCourier.pixKey || 'Pix não cadastrado'}
                        </p>
                        <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                          {activeCourierFeeMode === 'taxa_entrega'
                            ? 'Taxa real por entrega'
                            : `${formatCurrencyBRL(unitFee)} / entrega`}{' '}
                          · Diária {formatCurrencyBRL(activeCourier.fixedDailyPay ?? 0)}
                        </p>
                      </div>
                    </div>

                    <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-200 dark:divide-slate-800">
                      <div className="p-4 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Wallet className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                            Fechamentos Pagos
                          </h2>
                        </div>
                        <span className="text-xs font-mono-tabular text-slate-500">
                          {mySettlements.length}
                        </span>
                      </div>

                      {mySettlements.length === 0 ? (
                        <div className="p-8 text-center space-y-1.5">
                          <Wallet className="w-7 h-7 mx-auto text-slate-400" />
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">
                            Nenhum fechamento pago ainda
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                            Quando a gerência fechar seu turno, o recibo e os
                            valores aparecerão aqui automaticamente.
                          </p>
                        </div>
                      ) : (
                        mySettlements.map((settlement) => (
                          <article key={settlement.id} className="p-4 space-y-3">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div className="space-y-0.5">
                                <p className="text-sm font-bold text-slate-900 dark:text-white font-mono-tabular">
                                  {formatDateBRFromYMD(settlement.date)} ·{' '}
                                  <span className="text-emerald-700 dark:text-emerald-400">
                                    {formatCurrencyBRL(settlement.totalPaid)}
                                  </span>
                                </p>
                                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                                  {settlement.deliveriesCount} entregas ·{' '}
                                  {settlement.paymentMethod}
                                  {settlement.createdAt
                                    ? ` · ${formatDateTimeBR(settlement.createdAt)}`
                                    : ''}
                                </p>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  handleCopySettlementReceipt(
                                    settlement.id,
                                    settlement.receiptText,
                                  )
                                }
                                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl shrink-0"
                              >
                                {copiedSettlementId === settlement.id ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    <span>Copiado</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3.5 h-3.5" />
                                    <span>Copiar Recibo</span>
                                  </>
                                )}
                              </button>
                            </div>

                            <pre className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-sans">
                              {settlement.receiptText}
                            </pre>
                          </article>
                        ))
                      )}
                    </div>

                    {matchedEmployeeLedger.length > 0 && (
                      <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-200 dark:divide-slate-800">
                        <div className="p-4 flex items-center justify-between gap-2">
                          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                            Vales e Lançamentos
                          </h2>
                          <span className="text-xs font-mono-tabular text-slate-500">
                            {matchedEmployeeLedger.length}
                          </span>
                        </div>
                        {matchedEmployeeLedger.map((entry) => (
                          <div
                            key={entry.id}
                            className="p-4 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="font-semibold text-slate-900 dark:text-white">
                                {LEDGER_TYPE_LABEL[entry.type]} ·{' '}
                                {entry.description}
                              </p>
                              <p className="text-slate-500 font-mono-tabular">
                                {formatDateBRFromYMD(entry.date)}
                                {entry.paymentMethod
                                  ? ` · ${entry.paymentMethod}`
                                  : ''}
                              </p>
                            </div>
                            <span
                              className={`font-mono-tabular font-bold shrink-0 ${
                                entry.type === 'pagamento' ||
                                entry.type === 'bonus'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {entry.type === 'pagamento' ||
                              entry.type === 'bonus'
                                ? '+ '
                                : '- '}
                              {formatCurrencyBRL(entry.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </section>
            ) : (
              /* ORDERS VIEW (Desktop: 2-Column List + Sticky Map | Mobile: Clean Single-Column Scannable List) */
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-5 space-y-3.5">
                  {/* AUTOMATIC MULTI-STOP ROUTE SUMMARY CARD (Shows on "Minhas Rotas" whenever 1+ active orders exist) */}
                  {activeTab === 'minhas_entregas' &&
                    orderedActiveOrders.length >= 1 && (
                      <section className="bg-slate-900 dark:bg-slate-900 text-white rounded-2xl p-4 space-y-3 border border-slate-800">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-orange-600 text-white flex items-center justify-center shrink-0">
                              <RouteIcon className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-extrabold leading-tight flex items-center gap-2">
                                <span>
                                  {orderedActiveOrders.length >= 2
                                    ? `Rota Automática · ${orderedActiveOrders.length} paradas`
                                    : `Entrega Ativa · #${orderedActiveOrders[0].orderNumber}`}
                                </span>
                                {isOptimizingRoute && (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-400 shrink-0" />
                                )}
                              </p>
                              <p className="text-xs text-slate-300 mt-0.5 font-mono-tabular">
                                {optimizedRoute?.totalDistanceKm ||
                                optimizedRoute?.totalDurationMinutes ? (
                                  <>
                                    {optimizedRoute.totalDistanceKm
                                      ? `${optimizedRoute.totalDistanceKm.toFixed(1)} km`
                                      : ''}
                                    {optimizedRoute.totalDistanceKm &&
                                    optimizedRoute.totalDurationMinutes
                                      ? ' · '
                                      : ''}
                                    {optimizedRoute.totalDurationMinutes
                                      ? `~${optimizedRoute.totalDurationMinutes} min`
                                      : ''}
                                    {orderedActiveOrders.length >= 2
                                      ? ' · Ordem otimizada'
                                      : ''}
                                  </>
                                ) : isOptimizingRoute ? (
                                  'Calculando melhor sequência...'
                                ) : orderedActiveOrders.length >= 2 ? (
                                  'Sequência agrupada por proximidade'
                                ) : (
                                  orderedActiveOrders[0].neighborhood ||
                                  orderedActiveOrders[0].address
                                )}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setGpsActive((v) => !v)}
                              title={
                                gpsActive
                                  ? 'Desativar GPS ao vivo'
                                  : 'Ativar GPS ao vivo para rastreamento'
                              }
                              className={`h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
                                gpsActive
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                              }`}
                            >
                              <LocateFixed
                                className={`w-4 h-4 shrink-0 ${gpsActive && gpsLastSentAt ? 'animate-pulse' : ''}`}
                              />
                              <span>
                                {gpsActive ? 'GPS Ao Vivo' : 'Ativar GPS'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void computeOptimizedRoute(true)}
                              disabled={isOptimizingRoute}
                              title="Recalcular melhor rota"
                              className="h-9 w-9 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 inline-flex items-center justify-center disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`w-4 h-4 ${isOptimizingRoute ? 'animate-spin' : ''}`}
                              />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {activeRouteExternalUrl && (
                            <a
                              href={activeRouteExternalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[46px] inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold transition-colors"
                            >
                              <Navigation className="w-4 h-4 shrink-0" />
                              <span>
                                {orderedActiveOrders.length >= 2
                                  ? 'Abrir Rota no Maps'
                                  : 'Navegar no Maps'}
                              </span>
                            </a>
                          )}

                          <button
                            type="button"
                            onClick={() => setActiveTab('mapa')}
                            className="lg:hidden min-h-[46px] inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-sm font-bold transition-colors"
                          >
                            <MapIcon className="w-4 h-4 shrink-0 text-orange-400" />
                            <span>Ver Paradas no Mapa</span>
                          </button>
                        </div>
                      </section>
                    )}

                  {/* BATCH PICKUP BAR ON "PRONTOS" TAB (Grab multiple ready orders & auto-route!) */}
                  {activeTab === 'disponiveis' &&
                    availablePoolOrders.length >= 2 && (
                      <section className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <ListChecks className="w-4 h-4 text-orange-600 shrink-0" />
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              Sair com vários pedidos em rota
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const targets =
                                readyPoolOrders.length > 0
                                  ? readyPoolOrders
                                  : availablePoolOrders;
                              if (batchSelectedIds.length === targets.length) {
                                setBatchSelectedIds([]);
                              } else {
                                setBatchSelectedIds(targets.map((o) => o.id));
                              }
                            }}
                            className="text-xs font-bold text-orange-600 dark:text-orange-400 hover:underline shrink-0"
                          >
                            {batchSelectedIds.length > 0
                              ? 'Limpar'
                              : `Marcar prontos (${readyPoolOrders.length || availablePoolOrders.length})`}
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={batchDispatching}
                          onClick={() => {
                            const selectedOrders =
                              batchSelectedIds.length > 0
                                ? availablePoolOrders.filter((o) =>
                                    batchSelectedIds.includes(o.id),
                                  )
                                : readyPoolOrders.length >= 2
                                  ? readyPoolOrders
                                  : availablePoolOrders;
                            void handleBatchPickupOrders(selectedOrders);
                          }}
                          className="min-h-[46px] w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-orange-600 dark:hover:bg-orange-700 text-white text-sm font-bold transition-colors disabled:opacity-60"
                        >
                          <RouteIcon className="w-4 h-4 shrink-0" />
                          <span>
                            {batchDispatching
                              ? 'Montando rota...'
                              : batchSelectedIds.length > 0
                                ? `Pegar ${batchSelectedIds.length} Selecionado(s) e Criar Rota`
                                : `Pegar Todos (${readyPoolOrders.length >= 2 ? readyPoolOrders.length : availablePoolOrders.length}) e Criar Rota`}
                          </span>
                        </button>
                      </section>
                    )}

                  {/* EMPTY STATE */}
                  {visibleOrders.length === 0 ? (
                    <div className="bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
                      <Package className="w-8 h-8 mx-auto text-slate-400" />
                      <div className="space-y-1">
                        <p className="text-base font-bold text-slate-900 dark:text-white">
                          {activeTab === 'minhas_entregas'
                            ? 'Nenhuma entrega na sua rota'
                            : activeTab === 'disponiveis'
                              ? 'Nenhum pedido aguardando motoboy'
                              : 'Nenhuma entrega concluída ainda'}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                          {activeTab === 'minhas_entregas' &&
                          availablePoolOrders.length > 0
                            ? `Existem ${availablePoolOrders.length} pedido(s) esperando retirada no balcão.`
                            : 'Assim que a cozinha liberar um pedido, ele aparecerá aqui automaticamente.'}
                        </p>
                      </div>
                      {activeTab === 'minhas_entregas' &&
                        availablePoolOrders.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setActiveTab('disponiveis')}
                            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold transition-colors"
                          >
                            <Truck className="w-4 h-4" />
                            Ver {availablePoolOrders.length} Pronto(s) p/ Pegar
                          </button>
                        )}
                    </div>
                  ) : (
                    visibleOrders.map((order) =>
                      renderOrderCard(
                        order,
                        activeTab === 'minhas_entregas'
                          ? 'rotas'
                          : activeTab === 'disponiveis'
                            ? 'disponiveis'
                            : 'concluidas',
                      ),
                    )
                  )}
                </div>

                {/* DESKTOP STICKY RIGHT MAP COLUMN (Hidden on mobile so mobile stays fast & uncluttered — mobile uses the dedicated "Mapa" bottom tab) */}
                <div className="hidden lg:block lg:col-span-7 lg:sticky lg:top-20">
                  <CourierGpsMap
                    storeName={state.store.name}
                    storeAddress={storeFullOrigin}
                    destinationLabel={selectedOrder?.customerName}
                    destinationAddress={selectedOrderDestinationAddress}
                    courierCoords={driverPosition}
                    routeStops={mapRouteStops}
                    originLatLng={optimizedRoute?.originLatLng ?? null}
                    totalDistanceKm={
                      activeTab === 'minhas_entregas'
                        ? optimizedRoute?.totalDistanceKm ?? null
                        : null
                    }
                    totalDurationMinutes={
                      activeTab === 'minhas_entregas'
                        ? optimizedRoute?.totalDurationMinutes ?? null
                        : null
                    }
                    googleMapsMultiStopUrl={
                      activeTab === 'minhas_entregas'
                        ? activeRouteExternalUrl
                        : null
                    }
                    activeStopOrderId={selectedOrderId || null}
                    onSelectStop={(orderId) => setSelectedOrderId(orderId)}
                    isOptimizingRoute={isOptimizingRoute}
                    onRecalculateRoute={() => void computeOptimizedRoute(true)}
                    usedOsrm={Boolean(optimizedRoute?.usedOsrm)}
                  />
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* MOBILE THUMB-ZONE BOTTOM NAVIGATION BAR (4 clean tabs, h-16, strictly < 15% combined sticky height) */}
      {activeCourier && (
        <nav
          aria-label="Navegação do motoboy"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white/95 dark:bg-[#13151c]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 px-1"
        >
          {[
            {
              id: 'minhas_entregas' as const,
              label: 'Rotas',
              icon: RouteIcon,
              count: myActiveOrders.length,
            },
            {
              id: 'disponiveis' as const,
              label: 'Prontos',
              icon: Truck,
              count: availablePoolOrders.length,
            },
            {
              id: 'mapa' as const,
              label: 'Mapa',
              icon: MapIcon,
              count: 0,
            },
            {
              id: 'pagamentos' as const,
              label: 'Ganhos',
              icon: Wallet,
              count: 0,
            },
          ].map((item) => {
            const Icon = item.icon;
            const isCurrent =
              activeTab === item.id ||
              (item.id === 'pagamentos' && activeTab === 'concluidas');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors ${
                  isCurrent
                    ? 'text-orange-600 dark:text-orange-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.count > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-orange-600 text-white text-[10px] font-extrabold font-mono-tabular flex items-center justify-center">
                      {item.count}
                    </span>
                  )}
                </div>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Two-Step Delivery Confirmation Safety Lock Modal */}
      {confirmDeliveryOrder && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delivery-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-[2px]"
            onClick={() => setConfirmDeliveryOrder(null)}
            aria-hidden="true"
          />

          <div className="relative z-10 w-full max-w-md bg-white dark:bg-[#13151c] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2
                    id="confirm-delivery-title"
                    className="text-base sm:text-lg font-bold text-slate-900 dark:text-white"
                  >
                    Confirmar entrega?
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Confirme apenas após entregar o pedido ao cliente.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setConfirmDeliveryOrder(null)}
                aria-label="Fechar confirmação"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tabular font-extrabold text-slate-900 dark:text-white">
                  Pedido #{confirmDeliveryOrder.orderNumber}
                </span>
                <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                  {formatCurrencyBRL(confirmDeliveryOrder.total)}
                </span>
              </div>
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                {confirmDeliveryOrder.customerName}
              </p>
              <p className="text-slate-600 dark:text-slate-400">
                {confirmDeliveryOrder.address} ·{' '}
                {confirmDeliveryOrder.neighborhood}
                {confirmDeliveryOrder.complement
                  ? ` (${confirmDeliveryOrder.complement})`
                  : ''}
              </p>
              <p className="text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/80 dark:border-slate-800">
                Pagamento:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {getOrderPaymentLabel(confirmDeliveryOrder, state.store)}
                </strong>
              </p>
            </div>

            {(confirmDeliveryOrder.paymentMethod === 'dinheiro' ||
              confirmDeliveryOrder.paymentMethod === 'cartao_entrega') && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  {confirmDeliveryOrder.paymentMethod === 'dinheiro'
                    ? `Confira se recebeu ${formatCurrencyBRL(confirmDeliveryOrder.total)} em dinheiro antes de concluir.`
                    : `Confira se o pagamento na maquininha (${formatCurrencyBRL(confirmDeliveryOrder.total)}) foi aprovado.`}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeliveryOrder(null)}
                className="min-h-[48px] w-full px-4 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors"
              >
                Voltar
              </button>
              <button
                type="button"
                disabled={busyOrderId === confirmDeliveryOrder.id}
                onClick={async () => {
                  const target = confirmDeliveryOrder;
                  setConfirmDeliveryOrder(null);
                  await handleOrderTransition(target, 'finalizado', true);
                }}
                className="min-h-[48px] w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl disabled:opacity-60 transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Sim, Entregue</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
