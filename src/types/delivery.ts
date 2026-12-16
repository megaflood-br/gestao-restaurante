export type DeliveryModuleId =
  | 'pedidos'
  | 'comandas'
  | 'atendimento'
  | 'entregadores'
  | 'clientes'
  | 'funcionarios'
  | 'checklists'
  | 'desperdicios'
  | 'cardapio'
  | 'promocoes'
  | 'estoque'
  | 'vitrine'
  | 'desempenho'
  | 'custos'
  | 'relatorios_financeiros'
  | 'usuarios'
  | 'configuracoes';

export type OrderStatus =
  | 'pendente'
  | 'preparo'
  | 'pronto'
  | 'entrega'
  | 'finalizado'
  | 'cancelado';

export type OrderPriority = 'normal' | 'prioritario';

export type OrderSource =
  | 'cardapio'
  | 'whatsapp'
  | 'balcao'
  | 'salao'
  | 'ifood'
  | '99food'
  | 'outra_plataforma';

export type PaymentMethodKind =
  | 'pix'
  | 'dinheiro'
  | 'cartao_debito'
  | 'cartao_credito'
  | 'vale_refeicao'
  | 'online'
  | 'outro';

export type PaymentMethod =
  | 'pix'
  | 'cartao_entrega'
  | 'dinheiro'
  | 'pagamento_online'
  | (string & {});

export interface PaymentMethodConfig {
  id: PaymentMethod;
  name: string;
  kind: PaymentMethodKind;
  description?: string;
  enabled: boolean;
  /** Taxa percentual cobrada pela operadora/maquininha (ex.: 2.49 para 2,49%) */
  feePercent: number;
  /** Taxa fixa por transação em R$ (ex.: 0.50) */
  feeFixed: number;
  /** Se true, soma a taxa ao total pago pelo cliente; se false, é descontada do líquido da loja */
  passFeeToCustomer?: boolean;
  /** Se true, marca o pedido automaticamente como pago ao criar */
  autoMarkPaid?: boolean;
}

export type OrderPaymentStatus = 'pago' | 'pendente';

export type DeliveryMode = 'entrega' | 'retirada' | 'salao';

export type CourierStatus = 'disponivel' | 'em_rota' | 'offline';

export type EvolutionConnectionStatus =
  | 'desconectado'
  | 'aguardando_qr'
  | 'conectado'
  | 'simulador';

export interface EvolutionTemplates {
  boasVindas: string;
  pendente: string;
  preparo: string;
  pronto: string;
  entrega: string;
  finalizado: string;
}

export type BotTone = 'acolhedor' | 'descontraido' | 'objetivo';

export interface PostClosingReviewConfig {
  enabled: boolean;
  delayMinutesAfterClosing: number;
  googleReviewUrl: string;
  messageWithGoogleLink: string;
  messageWithoutGoogleLink: string;
  lastDispatchedDate?: string;
  lastDispatchedAt?: string;
  lastDispatchedCount?: number;
  lastRunSummary?: string;
}

export type DailyMenuDeliveryFormat = 'texto' | 'imagem';

export interface DailyMenuDispatchConfig {
  format: DailyMenuDeliveryFormat;
  /** Legenda opcional enviada junto da imagem do cardápio ({cliente}, {loja}, {dia}, {link_cardapio}) */
  imageCaption?: string;
  /** Imagem por dia da semana ('0'=Dom .. '6'=Sáb), salva como data:image/... ou https://... */
  imagesByDay: Partial<Record<string, string>>;
}

export interface EvolutionConfig {
  instanceName: string;
  connectionStatus: EvolutionConnectionStatus;
  autoReplyEnabled: boolean;
  autoNotifyOnStatus: boolean;
  webhookUrl: string;
  lastSyncAt: string;
  assistantName?: string;
  tone?: BotTone;
  customInstructions?: string;
  firstContactNoticeEnabled?: boolean;
  firstContactNoticeMessage?: string;
  allowAiOrderCreation?: boolean;
  upsellEnabled?: boolean;
  humanHandoffEnabled?: boolean;
  humanHandoffPhones?: string[];
  typingPresenceEnabled?: boolean;
  typingMinDelayMs?: number;
  typingMaxDelayMs?: number;
  antiBanPacingMs?: number;
  disableLinkPreview?: boolean;
  optOutEnabled?: boolean;
  optOutPhones?: string[];
  dailyMenuDispatch?: DailyMenuDispatchConfig;
  postClosingReview?: PostClosingReviewConfig;
  templates: EvolutionTemplates;
}

export type DeliveryFeeMode = 'fixa' | 'distancia' | 'bairro';

export interface DistanceFeeTier {
  id: string;
  maxKm: number;
  fee: number;
  estimatedMinutes?: number;
}

export interface NeighborhoodFeeRule {
  id: string;
  neighborhood: string;
  fee: number;
  estimatedMinutes?: number;
}

export interface StoreHourShift {
  open: string;
  close: string;
}

export interface StoreWeeklySchedule {
  days: number[];
  shifts: StoreHourShift[];
}

export type StorePixKeyType = 'cnpj' | 'cpf' | 'telefone' | 'email' | 'aleatoria';

export type ThermalPrintMode = 'grafico' | 'texto_puro';

export interface StoreSettings {
  name: string;
  segment: string;
  description: string;
  isOpen: boolean;
  /** ISO timestamp registrado quando a loja é fechada manualmente pelo painel (limpo ao reabrir) */
  manualClosedAt?: string;
  openingHours: string;
  openingSchedule?: StoreWeeklySchedule;
  autoScheduleEnabled?: boolean;
  timezone?: string;
  phone: string;
  address: string;
  neighborhood: string;
  cep?: string;
  city?: string;
  state?: string;
  lat?: number | null;
  lng?: number | null;
  restrictDeliveryToCity?: boolean;
  deliveryFee: number;
  deliveryFeeMode?: DeliveryFeeMode;
  distanceFeeTiers?: DistanceFeeTier[];
  neighborhoodFees?: NeighborhoodFeeRule[];
  maxDeliveryKm?: number;
  freeDeliveryMin: number;
  estimatedMinutes: number;
  acceptedPaymentMethods?: PaymentMethod[];
  paymentMethods?: PaymentMethodConfig[];
  autoAcceptOrders?: boolean;
  autoPrint80mm?: boolean;
  autoPrintCopies?: number;
  thermalPrintMode?: ThermalPrintMode;
  thermalColumns?: number;
  pixKeyType?: StorePixKeyType;
  pixKey?: string;
  pixRecipientName?: string;
  pixBankName?: string;
  pixInstructions?: string;
  heroImage: string;
  logoImage?: string;
  evolution: EvolutionConfig;
}

export interface MenuCategory {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
  active: boolean;
  /** Quando false, a IA do WhatsApp não envia os itens desta categoria ao listar os pratos/cardápio */
  sendInWhatsappAi?: boolean;
}

export interface AddonOption {
  id: string;
  name: string;
  price: number;
  available: boolean;
}

export interface AddonGroup {
  id: string;
  title: string;
  required: boolean;
  minSelect: number;
  maxSelect: number;
  options: AddonOption[];
}

export type StockUnit = 'kg' | 'g' | 'L' | 'ml' | 'un';

export interface StockIngredient {
  id: string;
  name: string;
  category: string;
  unit: StockUnit;
  currentQty: number;
  minQty: number;
  unitCost: number;
  updatedAt: string;
}

export interface TechnicalSheetIngredient {
  ingredientId: string;
  quantity: number;
  unit: StockUnit;
}

export type StockMovementType =
  | 'entrada'
  | 'saida_pedido'
  | 'ajuste'
  | 'estorno'
  | 'desperdicio';

export interface StockMovement {
  id: string;
  ingredientId: string;
  ingredientName: string;
  type: StockMovementType;
  quantity: number;
  unit: StockUnit;
  previousQty: number;
  newQty: number;
  reason: string;
  orderNumber?: number;
  createdAt: string;
}

export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  promoPrice?: number;
  image: string;
  available: boolean;
  /** Dias da semana (0=Dom..6=Sáb) em que o prato aparece no cardápio. Vazio/undefined = todos os dias. */
  availableDays?: number[];
  prepMinutes: number;
  serves: string;
  addonGroups: AddonGroup[];
  technicalSheet?: TechnicalSheetIngredient[];
  /** Fichas técnicas específicas por tamanho/variação (chave = AddonOption.id) */
  variantTechnicalSheets?: Record<string, TechnicalSheetIngredient[]>;
  /** Custo unitário direto em R$ para produtos prontos/revenda (ex.: água, refrigerante) sem ficha técnica */
  directCost?: number;
}

export interface SelectedAddon {
  groupId: string;
  groupTitle: string;
  optionId: string;
  optionName: string;
  price: number;
}

export interface OrderItem {
  id: string;
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  notes?: string;
  selectedAddons: SelectedAddon[];
}

export interface StatusTimestamp {
  status: OrderStatus;
  at: string;
}

export interface Order {
  id: string;
  orderNumber: number;
  source: OrderSource;
  customerName: string;
  customerPhone: string;
  address: string;
  neighborhood: string;
  complement?: string;
  deliveryMode: DeliveryMode;
  tableNumber?: string;
  paymentMethod: PaymentMethod;
  paymentMethodLabel?: string;
  paymentFeePercent?: number;
  paymentFeeFixed?: number;
  paymentFeeAmount?: number;
  paymentFeePassedToCustomer?: boolean;
  /** Desconto / comissão / taxa retida por plataformas como iFood e 99Food em R$ */
  platformFeeAmount?: number;
  /** Percentual opcional usado para calcular o desconto da plataforma */
  platformFeePercent?: number;
  /** Observação opcional sobre o desconto da plataforma */
  platformFeeNote?: string;
  netTotal?: number;
  paymentStatus?: OrderPaymentStatus;
  paidAt?: string;
  changeFor?: number;
  couponCode?: string;
  subtotal: number;
  deliveryFee: number;
  distanceKm?: number;
  destinationLat?: number;
  destinationLng?: number;
  discount: number;
  total: number;
  status: OrderStatus;
  priority?: OrderPriority;
  priorityReason?: string;
  priorityAcknowledgedAt?: string;
  priorityAcknowledgedBy?: string;
  courierId?: string;
  customerId?: string;
  loyaltyRewardId?: string;
  loyaltyRewardTitle?: string;
  loyaltyPointsEarned?: number;
  loyaltyPointsRedeemed?: number;
  notes?: string;
  items: OrderItem[];
  stockDeducted?: boolean;
  retroactive?: boolean;
  retroactiveRecordedAt?: string;
  retroactiveNote?: string;
  createdAt: string;
  updatedAt: string;
  history: StatusTimestamp[];
}

export interface Coupon {
  id: string;
  code: string;
  description: string;
  type: 'percent' | 'fixed';
  value: number;
  minOrderValue: number;
  active: boolean;
  usageCount: number;
}

export interface CourierLiveLocation {
  courierId: string;
  courierName?: string;
  vehicle?: string;
  plate?: string;
  lat: number;
  lng: number;
  accuracy?: number;
  heading?: number | null;
  speedKmh?: number | null;
  updatedAt: string;
  offline?: boolean;
}

export type CourierFeeMode = 'taxa_entrega' | 'valor_fixo';

export interface Courier {
  id: string;
  name: string;
  phone: string;
  vehicle: string;
  plate: string;
  status: CourierStatus;
  active: boolean;
  deliveriesToday: number;
  pixKey?: string;
  /** 'taxa_entrega' repassa o frete real de cada pedido (padrão); 'valor_fixo' usa feePerDelivery fixo */
  feeMode?: CourierFeeMode;
  feePerDelivery?: number;
  fixedDailyPay?: number;
  lastLocation?: CourierLiveLocation;
}

export interface CourierSettlement {
  id: string;
  courierId: string;
  courierName: string;
  date: string;
  deliveriesCount: number;
  orderNumbers: number[];
  deliveryFeesTotal: number;
  fixedDailyPay: number;
  bonusAmount: number;
  discountAmount: number;
  totalPaid: number;
  paymentMethod: string;
  pixKey?: string;
  notes?: string;
  whatsappSent?: boolean;
  whatsappStatus?: string;
  receiptText: string;
  createdAt: string;
}

export interface WhatsappLog {
  id: string;
  direction: 'inbound' | 'outbound';
  phone: string;
  customerName: string;
  message: string;
  event: string;
  status: 'enviada' | 'recebida' | 'simulada' | 'erro';
  engine?: 'openai' | 'assistente_local' | 'template';
  timestamp: string;
  orderNumber?: number;
  delayMs?: number;
}

export interface WhatsappSessionMessage {
  role: 'user' | 'assistant';
  content: string;
  at: string;
}

export type FinancialEntryType = 'entrada' | 'custo';

export type FinancialCategory =
  | 'vendas_extras'
  | 'insumos_compras'
  | 'aluguel_infra'
  | 'utilidades'
  | 'equipe_entregas'
  | 'marketing_taxas'
  | 'outros';

export interface FinancialEntry {
  id: string;
  type: FinancialEntryType;
  category: FinancialCategory;
  description: string;
  amount: number;
  date: string;
  paymentMethod?: string;
  recurringExpenseId?: string;
  notes?: string;
  createdAt: string;
}

export type RecurringFrequency = 'mensal' | 'quinzenal' | 'semanal';

export interface RecurringExpense {
  id: string;
  name: string;
  category: FinancialCategory;
  amount: number;
  dueDay: number;
  frequency: RecurringFrequency;
  active: boolean;
  lastLaunchedMonth?: string;
}

export type ChecklistRole =
  | 'cozinha'
  | 'atendimento'
  | 'limpeza'
  | 'gerencia'
  | 'entregadores';

export type ChecklistShift =
  | 'abertura'
  | 'almoco'
  | 'jantar'
  | 'fechamento'
  | 'geral';

export type ChecklistFrequency = 'diario' | 'turno' | 'semanal';

export interface ChecklistItemTemplate {
  id: string;
  title: string;
  instruction?: string;
  critical?: boolean;
}

export interface ChecklistTemplate {
  id: string;
  title: string;
  description?: string;
  role: ChecklistRole;
  shift: ChecklistShift;
  frequency: ChecklistFrequency;
  active: boolean;
  assignedEmployeeIds?: string[];
  items: ChecklistItemTemplate[];
  createdAt: string;
  updatedAt: string;
}

export interface ChecklistRunItemStatus {
  itemId: string;
  title: string;
  instruction?: string;
  critical?: boolean;
  checked: boolean;
  checkedAt?: string;
  note?: string;
}

export interface ChecklistRun {
  id: string;
  templateId: string;
  templateTitle: string;
  role: ChecklistRole;
  shift: ChecklistShift;
  employeeId?: string;
  employeeName: string;
  status: 'em_andamento' | 'concluido';
  startedAt: string;
  completedAt?: string;
  items: ChecklistRunItemStatus[];
  notes?: string;
}

export type WasteTargetType = 'insumo' | 'prato';

export type WasteReason =
  | 'vencimento'
  | 'erro_preparo'
  | 'sobra_buffet'
  | 'avaria_embalagem'
  | 'qualidade'
  | 'outros';

export interface WasteAffectedIngredient {
  ingredientId: string;
  ingredientName: string;
  quantity: number;
  unit: StockUnit;
  estimatedCost: number;
}

export interface WasteLog {
  id: string;
  targetType: WasteTargetType;
  targetId: string;
  targetName: string;
  quantity: number;
  unitLabel: string;
  reason: WasteReason;
  employeeName: string;
  notes?: string;
  estimatedCost: number;
  stockDeducted: boolean;
  affectedIngredients: WasteAffectedIngredient[];
  createdAt: string;
}

export type CustomerBillingCycle = 'avulso' | 'semanal' | 'quinzenal' | 'mensal';

export interface CrmCustomer {
  id: string;
  name: string;
  phone: string;
  address: string;
  neighborhood: string;
  complement?: string;
  notes?: string;
  tags?: string[];
  aiDisabled?: boolean;
  billingCycle?: CustomerBillingCycle;
  billingNotes?: string;
  pointsBalance: number;
  totalPointsEarned: number;
  totalRedeemed: number;
  ordersCount: number;
  totalSpent: number;
  lastOrderAt?: string;
  googleReviewed?: boolean;
  googleReviewedAt?: string;
  lastReviewInviteDate?: string;
  createdAt: string;
  updatedAt: string;
}

export type LoyaltyEarnMode = 'por_valor' | 'por_pedido';

export interface LoyaltyProgramConfig {
  enabled: boolean;
  earnMode: LoyaltyEarnMode;
  pointsPerStep: number;
  amountStepBrl: number;
  minOrderValueToEarn: number;
}

export type LoyaltyPromotionType =
  | 'multiplier'
  | 'bonus_points'
  | 'milestone_bonus';

export interface LoyaltyPromotion {
  id: string;
  title: string;
  description: string;
  type: LoyaltyPromotionType;
  minOrderValue: number;
  minOrdersCount?: number;
  pointsMultiplier?: number;
  bonusPoints?: number;
  active: boolean;
  createdAt: string;
}

export type LoyaltyRewardType =
  | 'desconto_valor'
  | 'desconto_percentual'
  | 'brinde_item'
  | 'frete_gratis';

export interface LoyaltyReward {
  id: string;
  title: string;
  description: string;
  type: LoyaltyRewardType;
  pointsCost: number;
  discountValue?: number;
  menuItemId?: string;
  active: boolean;
  redemptionsCount: number;
  createdAt: string;
}

export interface LoyaltyTransaction {
  id: string;
  customerId: string;
  customerName: string;
  type: 'ganho_compra' | 'bonus_promocao' | 'resgate_premio' | 'ajuste_manual';
  pointsDelta: number;
  description: string;
  orderNumber?: number;
  rewardId?: string;
  createdAt: string;
}

export type EmployeePayType =
  | 'mensal'
  | 'semanal'
  | 'quinzenal'
  | 'diaria'
  | 'hora';

export type EmployeeStatus = 'ativo' | 'ferias' | 'inativo';

export interface Employee {
  id: string;
  name: string;
  phone: string;
  role: ChecklistRole;
  defaultShift: ChecklistShift;
  payType: EmployeePayType;
  baseSalary: number;
  payDay: number;
  payWeekday?: number;
  pixKey?: string;
  admissionDate: string;
  status: EmployeeStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type StaffTaskPriority = 'normal' | 'alta';

export type StaffTaskStatus = 'pendente' | 'em_andamento' | 'concluida';

export interface StaffTask {
  id: string;
  title: string;
  description?: string;
  employeeId: string;
  employeeName: string;
  linkedChecklistId?: string;
  priority: StaffTaskPriority;
  dueLabel?: string;
  status: StaffTaskStatus;
  completedAt?: string;
  createdAt: string;
}

export type EmployeeLedgerType = 'vale' | 'consumo' | 'pagamento' | 'bonus';

export interface EmployeeLedgerEntry {
  id: string;
  employeeId: string;
  employeeName: string;
  type: EmployeeLedgerType;
  amount: number;
  date: string;
  description: string;
  menuItemId?: string;
  menuItemName?: string;
  quantity?: number;
  deductFromPay: boolean;
  settled: boolean;
  settlementRefId?: string;
  financialEntryId?: string;
  paymentMethod?: string;
  whatsappSent?: boolean;
  receiptText?: string;
  createdAt: string;
}

export interface DeliveryStoreState {
  store: StoreSettings;
  categories: MenuCategory[];
  menuItems: MenuItem[];
  orders: Order[];
  coupons: Coupon[];
  couriers: Courier[];
  whatsappLogs: WhatsappLog[];
  ingredients: StockIngredient[];
  stockMovements: StockMovement[];
  financialEntries: FinancialEntry[];
  recurringExpenses: RecurringExpense[];
  courierSettlements: CourierSettlement[];
  checklistTemplates: ChecklistTemplate[];
  checklistRuns: ChecklistRun[];
  wasteLogs: WasteLog[];
  customers: CrmCustomer[];
  loyaltyConfig: LoyaltyProgramConfig;
  loyaltyPromotions: LoyaltyPromotion[];
  loyaltyRewards: LoyaltyReward[];
  loyaltyTransactions: LoyaltyTransaction[];
  employees: Employee[];
  staffTasks: StaffTask[];
  employeeLedger: EmployeeLedgerEntry[];
  /** ISO timestamp indicando que os dados de demonstração foram zerados para uso limpo em produção. */
  cleanResetAt?: string;
}
