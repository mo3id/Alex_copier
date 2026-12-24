/**
 * What the change log says, in the reader's language.
 *
 * The log stores what the database saw: `TreasuryTransaction`, `CREATE`,
 * `currentBalance`, `cmxw8x0ui…`. That is right for the record and useless to
 * an accountant, so this module turns a row into sentences a person can read —
 * «عدّل رصيد الخزينة من ١٠٠ إلى ١٥٠» — without touching the stored row.
 */

export const ACTION_LABELS: Record<string, { ar: string; en: string }> = {
  CREATE: { ar: "أضاف", en: "Added" },
  UPDATE: { ar: "عدّل", en: "Changed" },
  DELETE: { ar: "حذف", en: "Deleted" },
  // A record put back after a mistaken delete. The log said "RESTORE" in
  // English and the action filter did not offer it.
  RESTORE: { ar: "استرجع", en: "Restored" },
  // A delete that was stopped: the row carries history, so the log keeps the
  // attempt instead of pretending nothing happened.
  DELETE_REFUSED: { ar: "محاولة حذف مرفوضة", en: "Delete refused" },
  APPROVE: { ar: "اعتمد", en: "Approved" },
  UNAPPROVE: { ar: "ألغى الاعتماد", en: "Un-approved" },
  VERIFY: { ar: "تحقّق من", en: "Verified" },
  UNVERIFY: { ar: "ألغى التحقق من", en: "Un-verified" },
  REVERSE: { ar: "عكس", en: "Reversed" },
  LOCK: { ar: "قفل", en: "Locked" },
  UNLOCK: { ar: "فتح", en: "Unlocked" },
  DISBURSE: { ar: "صرف", en: "Paid out" },
  CANCEL: { ar: "ألغى", en: "Cancelled" },
  LOGIN: { ar: "دخل", en: "Signed in" },
  LOGIN_SUCCESS: { ar: "تسجيل دخول ناجح", en: "Signed in" },
  PASSWORD_REVEAL: { ar: "كشف كلمة مرور", en: "Password revealed" },
  LOGIN_FAILED: { ar: "محاولة دخول فاشلة", en: "Failed sign-in" },
  LOGIN_BLOCKED: { ar: "دخول موقوف", en: "Sign-in blocked" },
  LOGOUT: { ar: "خرج", en: "Signed out" },
  PRINT: { ar: "طبع", en: "Printed" },
  EXPORT: { ar: "صدّر", en: "Exported" },
};

export const ENTITY_LABELS: Record<string, { ar: string; en: string }> = {
  Customer: { ar: "عميل", en: "Customer" },
  CustomerPayment: { ar: "دفعة عميل", en: "Customer payment" },
  CustomerLedger: { ar: "دفتر العميل", en: "Customer ledger" },
  Supplier: { ar: "مورد", en: "Supplier" },
  SupplierPayment: { ar: "دفعة مورد", en: "Supplier payment" },
  Product: { ar: "صنف", en: "Item" },
  Machine: { ar: "ماكينة", en: "Machine" },
  MachineOwnerHistory: { ar: "سجل ملكية ماكينة", en: "Machine owner history" },
  MachineReplacement: { ar: "استبدال ماكينة", en: "Machine replacement" },
  Contract: { ar: "عقد", en: "Contract" },
  SalesOrder: { ar: "فاتورة بيع", en: "Sales invoice" },
  PurchaseOrder: { ar: "أمر شراء", en: "Purchase order" },
  ReturnTransaction: { ar: "مرتجع", en: "Return" },
  TreasuryTransaction: { ar: "سند خزينة", en: "Treasury voucher" },
  Treasury: { ar: "خزينة", en: "Treasury" },
  Expense: { ar: "مصروف", en: "Expense" },
  Settlement: { ar: "تسوية", en: "Settlement" },
  Employee: { ar: "موظف", en: "Employee" },
  EmployeeAdvance: { ar: "سلفة", en: "Advance" },
  EmployeeLoan: { ar: "قرض موظف", en: "Employee loan" },
  PayrollRun: { ar: "كشف رواتب", en: "Payroll sheet" },
  DailyAttendanceRecord: { ar: "حضور", en: "Attendance" },
  LeaveRequest: { ar: "إجازة", en: "Leave" },
  Investor: { ar: "مستثمر", en: "Investor" },
  InvestorDistributionCycle: { ar: "توزيع أرباح", en: "Profit distribution" },
  JournalEntry: { ar: "قيد يومية", en: "Journal entry" },
  User: { ar: "مستخدم", en: "User" },
  Role: { ar: "دور", en: "Role" },
  Warehouse: { ar: "مستودع", en: "Warehouse" },
  WarehouseInventory: { ar: "رصيد مخزون", en: "Stock balance" },
  StockMovement: { ar: "حركة مخزون", en: "Stock movement" },
  Company: { ar: "شركة", en: "Company" },
  Account: { ar: "حساب", en: "Account" },
  ServiceRequest: { ar: "طلب خدمة", en: "Service request" },
  WorkshopTransaction: { ar: "حركة ورشة", en: "Workshop movement" },
  WorkshopPartMovement: { ar: "حركة قطع ورشة", en: "Workshop part movement" },
  // Filled in after reading the real rows: a log that still says
  // «PayrollItemComponent» is not readable to an accountant.
  ApprovalLog: { ar: "سجل اعتماد", en: "Approval log" },
  DocumentSequence: { ar: "مسلسل المستندات", en: "Document sequence" },
  EmployeeAdvanceSchedule: { ar: "جدول سداد سلفة", en: "Advance schedule" },
  EmployeeBonus: { ar: "مكافأة", en: "Bonus" },
  EmployeePenalty: { ar: "جزاء", en: "Penalty" },
  LoanInstallment: { ar: "قسط قرض", en: "Loan installment" },
  PayrollItem: { ar: "بند راتب", en: "Payroll line" },
  PayrollItemComponent: { ar: "مكوّن بند راتب", en: "Payroll component" },
  PayrollPeriod: { ar: "فترة رواتب", en: "Payroll period" },
  SalesOrderItem: { ar: "بند فاتورة بيع", en: "Invoice line" },
  PurchaseOrderItem: { ar: "بند أمر شراء", en: "Purchase line" },
  ReturnTransactionItem: { ar: "بند مرتجع", en: "Return line" },
  TreasuryTransactionAudit: { ar: "تدقيق سند خزينة", en: "Voucher audit" },
  Department: { ar: "قسم", en: "Department" },
  ExpenseCategory: { ar: "فئة مصروف", en: "Expense category" },
  JobTitle: { ar: "مسمى وظيفي", en: "Job title" },
  // Rows the log actually holds and that still printed in English.
  CustomerLocation: { ar: "عنوان عميل", en: "Customer address" },
  ErrorReport: { ar: "بلاغ خطأ", en: "Error report" },
  Notification: { ar: "إشعار", en: "Notification" },
  OpeningBalanceLine: { ar: "بند رصيد افتتاحي", en: "Opening balance line" },
  ProblemDetail: { ar: "تفصيل مشكلة", en: "Problem detail" },
  Session: { ar: "جلسة دخول", en: "Session" },
  LOGIN: { ar: "دخول", en: "Sign-in" },
  login: { ar: "دخول", en: "Sign-in" },
  SupplierLedger: { ar: "دفتر المورد", en: "Supplier ledger" },
  TradeInItem: { ar: "صنف استبدال", en: "Trade-in item" },
  Visit: { ar: "زيارة صيانة", en: "Service visit" },
  WorkshopDailyBook: { ar: "دفتر يومية الورشة", en: "Workshop daily book" },
  OpeningBalance: { ar: "أرصدة افتتاحية", en: "Opening balances" },
  SupplierInvoice: { ar: "فاتورة مورد", en: "Supplier invoice" },
  PurchaseInvoice: { ar: "فاتورة شراء", en: "Purchase invoice" },
  // Rows the log really holds and that still printed in English.
  Engineer: { ar: "مهندس", en: "Engineer" },
  JournalEntryItem: { ar: "بند قيد يومية", en: "Journal entry line" },
  SparePartCompatibility: { ar: "توافق قطع غيار", en: "Part compatibility" },
  Page: { ar: "صفحة صلاحيات", en: "Permission page" },
  Action: { ar: "صلاحية إجراء", en: "Permission action" },
  RolePage: { ar: "صفحة دور", en: "Role page" },
  RoleActionPermission: { ar: "صلاحية دور", en: "Role action permission" },
  CompanyAccess: { ar: "وصول شركة", en: "Company access" },
  LOGIN_IP: { ar: "دخول بعنوان شبكة", en: "Sign-in from an address" },
  CustomerPaymentAllocation: { ar: "توزيع دفعة عميل", en: "Payment allocation" },
};

export const FIELD_LABELS: Record<string, { ar: string; en: string }> = {
  name: { ar: "الاسم", en: "Name" },
  nameAr: { ar: "الاسم العربي", en: "Arabic name" },
  phone: { ar: "التليفون", en: "Phone" },
  email: { ar: "البريد", en: "Email" },
  address: { ar: "العنوان", en: "Address" },
  notes: { ar: "ملاحظات", en: "Notes" },
  deletedRecords: { ar: "السجلات المحذوفة", en: "Deleted records" },
  status: { ar: "الحالة", en: "Status" },
  amount: { ar: "المبلغ", en: "Amount" },
  total: { ar: "الإجمالي", en: "Total" },
  subtotal: { ar: "قبل الضريبة", en: "Subtotal" },
  taxAmount: { ar: "الضريبة", en: "Tax" },
  taxRate: { ar: "نسبة الضريبة", en: "Tax rate" },
  discount: { ar: "الخصم", en: "Discount" },
  paidAmount: { ar: "المدفوع", en: "Paid" },
  remainingAmount: { ar: "المتبقي", en: "Remaining" },
  paymentMethod: { ar: "طريقة الدفع", en: "Payment method" },
  paymentStatus: { ar: "حالة الدفع", en: "Payment status" },
  purchasePrice: { ar: "سعر الشراء", en: "Purchase price" },
  salePrice: { ar: "سعر البيع", en: "Sale price" },
  wholesalePrice: { ar: "سعر الجملة", en: "Wholesale price" },
  quantity: { ar: "الكمية", en: "Quantity" },
  stockQty: { ar: "المخزون", en: "Stock" },
  unitPrice: { ar: "سعر الوحدة", en: "Unit price" },
  currentBalance: { ar: "رصيد الخزينة", en: "Treasury balance" },
  openingBalance: { ar: "الرصيد الافتتاحي", en: "Opening balance" },
  balance: { ar: "الرصيد", en: "Balance" },
  remainingDebt: { ar: "المديونية", en: "Outstanding debt" },
  treasuryId: { ar: "الخزينة", en: "Treasury" },
  customerId: { ar: "العميل", en: "Customer" },
  supplierId: { ar: "المورد", en: "Supplier" },
  productId: { ar: "الصنف", en: "Item" },
  employeeId: { ar: "الموظف", en: "Employee" },
  salesOrderId: { ar: "فاتورة البيع", en: "Sales invoice" },
  purchaseOrderId: { ar: "أمر الشراء", en: "Purchase order" },
  invoiceNumber: { ar: "رقم الفاتورة", en: "Invoice number" },
  orderNumber: { ar: "رقم المستند", en: "Document number" },
  voucherNumber: { ar: "رقم السند", en: "Voucher number" },
  contractNumber: { ar: "رقم العقد", en: "Contract number" },
  returnNumber: { ar: "رقم المرتجع", en: "Return number" },
  settlementNumber: { ar: "رقم التسوية", en: "Settlement number" },
  description: { ar: "الوصف", en: "Description" },
  date: { ar: "التاريخ", en: "Date" },
  orderDate: { ar: "تاريخ المستند", en: "Document date" },
  startDate: { ar: "تاريخ البداية", en: "Start date" },
  endDate: { ar: "تاريخ النهاية", en: "End date" },
  reason: { ar: "السبب", en: "Reason" },
  isActive: { ar: "نشط", en: "Active" },
  role: { ar: "الدور", en: "Role" },
  fullName: { ar: "الاسم الكامل", en: "Full name" },
  fullNameAr: { ar: "الاسم بالعربي", en: "Arabic name" },
  jobTitle: { ar: "المسمى الوظيفي", en: "Job title" },
  unitCost: { ar: "تكلفة الوحدة", en: "Unit cost" },
  paymentDate: { ar: "تاريخ الدفع", en: "Payment date" },
  closedAt: { ar: "تاريخ الإغلاق", en: "Closed at" },
  closedBy: { ar: "أغلقه", en: "Closed by" },
  handoverTo: { ar: "تسليم إلى", en: "Handed over to" },
  varianceType: { ar: "نوع الفرق", en: "Variance type" },
  refusalReason: { ar: "سبب الرفض", en: "Refusal reason" },
  roleId: { ar: "الدور", en: "Role" },
  displayPassword: { ar: "كلمة المرور", en: "Password" },
  passwordHash: { ar: "كلمة المرور", en: "Password" },
  tokenVersion: { ar: "إصدار الجلسة", en: "Session version" },
  isDeleted: { ar: "محذوف", en: "Deleted" },
  deleteReason: { ar: "سبب الحذف", en: "Delete reason" },
  companyId: { ar: "الشركة", en: "Company" },
  value: { ar: "القيمة", en: "Value" },
  contractType: { ar: "نوع العقد", en: "Contract type" },
  billingCycle: { ar: "دورة الفوترة", en: "Billing cycle" },
  orderType: { ar: "نوع الفاتورة", en: "Invoice type" },
  employeeCount: { ar: "عدد الموظفين", en: "Employees" },
  totalNet: { ar: "صافي الرواتب", en: "Net payroll" },
  departmentId: { ar: "القسم", en: "Department" },
  jobTitleId: { ar: "المسمى الوظيفي", en: "Job title" },
  baseSalary: { ar: "الراتب الأساسي", en: "Base salary" },
  // The rest of the names the live log carries.
  Items: { ar: "البنود", en: "Items" },
  Period: { ar: "الفترة", en: "Period" },
  Shift: { ar: "الوردية", en: "Shift" },
  absentDays: { ar: "أيام الغياب", en: "Absent days" },
  basicSalary: { ar: "الراتب الأساسي", en: "Basic salary" },
  category: { ar: "التصنيف", en: "Category" },
  commissionRate: { ar: "نسبة العمولة", en: "Commission rate" },
  condition: { ar: "الحالة", en: "Condition" },
  currentOwner: { ar: "المالك الحالي", en: "Current owner" },
  deliveryBlack: { ar: "تسليم أسود", en: "Black delivery" },
  deliveryColor: { ar: "تسليم ملوّن", en: "Colour delivery" },
  details: { ar: "التفاصيل", en: "Details" },
  failuresInWindow: { ar: "أعطال في الفترة", en: "Failures in the window" },
  financialValue: { ar: "القيمة المالية", en: "Financial value" },
  grossSalary: { ar: "الراتب الإجمالي", en: "Gross salary" },
  history: { ar: "السجل", en: "History" },
  installments: { ar: "الأقساط", en: "Installments" },
  isColor: { ar: "ماكينة ملوّن", en: "Colour machine" },
  isPrinter: { ar: "ماكينة طباعة", en: "Printer" },
  kind: { ar: "النوع", en: "Kind" },
  location: { ar: "الموقع", en: "Location" },
  manufacturer: { ar: "الشركة المصنّعة", en: "Manufacturer" },
  meterReadings: { ar: "قراءات العداد", en: "Meter readings" },
  model: { ar: "الموديل", en: "Model" },
  month: { ar: "الشهر", en: "Month" },
  overtimeHours: { ar: "ساعات الإضافي", en: "Overtime hours" },
  paperSize: { ar: "مقاس الورق", en: "Paper size" },
  path: { ar: "المسار", en: "Path" },
  priority: { ar: "الأولوية", en: "Priority" },
  scopeKey: { ar: "نطاق البيانات", en: "Scope" },
  stockRows: { ar: "صفوف المخزون", en: "Stock rows" },
  tradeInItems: { ar: "أصناف الاستبدال", en: "Trade-in items" },
  tradeInValue: { ar: "قيمة الاستبدال", en: "Trade-in value" },
  transportAllowance: { ar: "بدل المواصلات", en: "Transport allowance" },
  treasuries: { ar: "الخزائن", en: "Treasuries" },
  workedDays: { ar: "أيام العمل", en: "Worked days" },
  // The rest of the columns the log actually recorded, taken from the live rows
  // so no field ever falls back to «journal Entry Id».
  period: { ar: "الفترة", en: "Period" },
  advance: { ar: "السلفة", en: "Advance" },
  advanceId: { ar: "السلفة", en: "Advance" },
  allowNegative: { ar: "السماح بالرصيد السالب", en: "Allow negative" },
  approvedAt: { ar: "وقت الاعتماد", en: "Approved at" },
  approvedBy: { ar: "اللي اعتمد", en: "Approved by" },
  balanceAfter: { ar: "الرصيد بعد الحركة", en: "Balance after" },
  beneficiaryCompanyId: { ar: "الشركة المستفيدة", en: "Beneficiary company" },
  calculatedAt: { ar: "وقت الحساب", en: "Calculated at" },
  categoryId: { ar: "الفئة", en: "Category" },
  code: { ar: "الكود", en: "Code" },
  collectedBy: { ar: "اللي استلم", en: "Collected by" },
  collector: { ar: "المحصّل", en: "Collector" },
  company: { ar: "الشركة", en: "Company" },
  contract: { ar: "العقد", en: "Contract" },
  contractId: { ar: "العقد", en: "Contract" },
  createdBy: { ar: "اللي أنشأ", en: "Created by" },
  createdByUser: { ar: "اللي أنشأ", en: "Created by" },
  creditUsed: { ar: "الرصيد المستخدم", en: "Credit used" },
  currency: { ar: "العملة", en: "Currency" },
  customer: { ar: "العميل", en: "Customer" },
  customerPaymentId: { ar: "دفعة العميل", en: "Customer payment" },
  deletedBy: { ar: "اللي حذف", en: "Deleted by" },
  direction: { ar: "الاتجاه", en: "Direction" },
  disbursedAt: { ar: "وقت الصرف", en: "Paid out at" },
  disbursedBy: { ar: "اللي صرف", en: "Paid out by" },
  disbursementMethod: { ar: "طريقة الصرف", en: "Payout method" },
  disbursementJournalEntryId: { ar: "قيد الصرف", en: "Payout entry" },
  discountAmount: { ar: "قيمة الخصم", en: "Discount amount" },
  discountType: { ar: "نوع الخصم", en: "Discount type" },
  discountValue: { ar: "قيمة الخصم", en: "Discount value" },
  editedAt: { ar: "وقت التعديل", en: "Edited at" },
  editedBy: { ar: "اللي عدّل", en: "Edited by" },
  employee: { ar: "الموظف", en: "Employee" },
  employeePaymentKind: { ar: "نوع دفعة الموظف", en: "Employee payment kind" },
  engineer: { ar: "المهندس", en: "Engineer" },
  engineerId: { ar: "المهندس", en: "Engineer" },
  expenseCategory: { ar: "فئة المصروف", en: "Expense category" },
  expenseCategoryId: { ar: "فئة المصروف", en: "Expense category" },
  expenseId: { ar: "المصروف", en: "Expense" },
  flag: { ar: "الملاحظة", en: "Flag" },
  invoices: { ar: "الفواتير", en: "Invoices" },
  investor: { ar: "المستثمر", en: "Investor" },
  investorId: { ar: "المستثمر", en: "Investor" },
  isDefault: { ar: "افتراضي", en: "Default" },
  isTaxInvoice: { ar: "فاتورة ضريبية", en: "Tax invoice" },
  items: { ar: "البنود", en: "Lines" },
  journalEntryId: { ar: "قيد اليومية", en: "Journal entry" },
  lastPaymentDate: { ar: "تاريخ آخر دفعة", en: "Last payment date" },
  lateDays: { ar: "أيام التأخير", en: "Late days" },
  loan: { ar: "القرض", en: "Loan" },
  loanId: { ar: "القرض", en: "Loan" },
  lockedAt: { ar: "وقت القفل", en: "Locked at" },
  lockedBy: { ar: "اللي قفل", en: "Locked by" },
  note: { ar: "ملاحظة", en: "Note" },
  partyType: { ar: "نوع الطرف", en: "Party type" },
  payer: { ar: "الدافع", en: "Payer" },
  paymentTreasuryId: { ar: "خزينة الدفع", en: "Paying treasury" },
  payrollItemId: { ar: "بند الراتب", en: "Payroll line" },
  postedAt: { ar: "وقت الترحيل", en: "Posted at" },
  postedBy: { ar: "اللي رحّل", en: "Posted by" },
  purchaseOrderItemId: { ar: "بند أمر الشراء", en: "Purchase line" },
  returnTransactionId: { ar: "المرتجع", en: "Return" },
  reversedTransactionId: { ar: "السند المعكوس", en: "Reversed voucher" },
  salesOrderItemId: { ar: "بند فاتورة البيع", en: "Invoice line" },
  settlementId: { ar: "التسوية", en: "Settlement" },
  shippingCost: { ar: "مصاريف الشحن", en: "Shipping cost" },
  shippingTreasuryId: { ar: "خزينة الشحن", en: "Shipping treasury" },
  supplier: { ar: "المورد", en: "Supplier" },
  supplierPaymentId: { ar: "دفعة المورد", en: "Supplier payment" },
  totalAdvances: { ar: "إجمالي السلف", en: "Total advances" },
  totalCompanyInsurance: { ar: "تأمينات الشركة", en: "Company insurance" },
  totalDebt: { ar: "إجمالي المديونية", en: "Total debt" },
  totalDeductions: { ar: "إجمالي الخصومات", en: "Total deductions" },
  totalEmployeeInsurance: { ar: "تأمينات الموظف", en: "Employee insurance" },
  totalTax: { ar: "إجمالي الضريبة", en: "Total tax" },
  tradeInTotal: { ar: "قيمة الاستبدال", en: "Trade-in total" },
  transactionDate: { ar: "تاريخ الحركة", en: "Transaction date" },
  treasury: { ar: "الخزينة", en: "Treasury" },
  treasuryAccountId: { ar: "حساب الخزينة", en: "Treasury account" },
  treasuryTransaction: { ar: "سند الخزينة", en: "Voucher" },
  type: { ar: "النوع", en: "Type" },
  userId: { ar: "المستخدم", en: "User" },
  entityId: { ar: "السجل", en: "Record" },
  action: { ar: "العملية", en: "Action" },
  lastNumber: { ar: "آخر رقم", en: "Last number" },
  entries: { ar: "القيود", en: "Entries" },
  verifiedBy: { ar: "اللي تحقّق", en: "Verified by" },
  verifier: { ar: "المحقّق", en: "Verifier" },
  voucherType: { ar: "نوع السند", en: "Voucher type" },
  warehouseId: { ar: "المستودع", en: "Warehouse" },
  workshopBookId: { ar: "دفتر الورشة", en: "Workshop book" },
  totalGross: { ar: "إجمالي الرواتب", en: "Gross payroll" },
  entityType: { ar: "نوع السجل", en: "Record type" },
  netSalary: { ar: "صافي الراتب", en: "Net salary" },
  // Fields that still reached the screen in camelCase.
  isVerified: { ar: "متحقق", en: "Verified" },
  entryNumber: { ar: "رقم القيد", en: "Entry number" },
  returns: { ar: "المرتجعات", en: "Returns" },
  actorId: { ar: "المستخدم", en: "User" },
  newValues: { ar: "القيم الجديدة", en: "New values" },
  oldValues: { ar: "القيم القديمة", en: "Old values" },
  reversalVoucherNumber: { ar: "رقم سند العكس", en: "Reversal voucher number" },
  referenceType: { ar: "نوع المرجع", en: "Reference type" },
  referenceId: { ar: "مرجع الحركة", en: "Reference" },
  // الحقول اللي كانت بتطلع بالإنجليزي جوه سجل عربي (جولة ٢٢/١٢).
  city: { ar: "المدينة", en: "City" },
  governorate: { ar: "المحافظة", en: "Governorate" },
  sku: { ar: "كود الصنف", en: "Item code" },
  brand: { ar: "الماركة", en: "Brand" },
  egsCode: { ar: "كود الفاتورة الإلكترونية", en: "EGS code" },
  gs1Code: { ar: "الباركود الدولي", en: "GS1 barcode" },
  contactName: { ar: "جهة الاتصال", en: "Contact person" },
  contactPerson: { ar: "جهة الاتصال", en: "Contact person" },
  whatsapp: { ar: "واتساب", en: "WhatsApp" },
  tradeRegister: { ar: "السجل التجاري", en: "Trade register" },
  taxNumber: { ar: "الرقم الضريبي", en: "Tax number" },
  creditLimit: { ar: "حد الائتمان", en: "Credit limit" },
  paymentTerms: { ar: "شروط الدفع", en: "Payment terms" },
  customerType: { ar: "نوع العميل", en: "Customer type" },
  gpsLat: { ar: "خط العرض", en: "Latitude" },
  gpsLng: { ar: "خط الطول", en: "Longitude" },
  companyName: { ar: "اسم الشركة", en: "Company name" },
  productType: { ar: "نوع الصنف", en: "Item type" },
  minStock: { ar: "الحد الأدنى للمخزون", en: "Minimum stock" },
  pricingTiers: { ar: "أسعار الشرائح", en: "Tier prices" },
  isTradeIn: { ar: "صنف استبدال", en: "Trade-in item" },
  movementType: { ar: "نوع الحركة", en: "Movement type" },
  resolutionNote: { ar: "ملاحظة الحل", en: "Resolution note" },
  reversesMovementId: { ar: "الحركة المعكوسة", en: "Reversed movement" },
  transferGroupId: { ar: "مجموعة التحويل", en: "Transfer group" },
  amountPaid: { ar: "المبلغ المسدد", en: "Amount paid" },
  costPerCopy: { ar: "تكلفة النسخة", en: "Cost per copy" },
  visitLimit: { ar: "حد الزيارات", en: "Visit limit" },
  earlyTerminationFee: { ar: "غرامة الإنهاء المبكر", en: "Early termination fee" },
  monthlyProfit: { ar: "الربح الشهري", en: "Monthly profit" },
  ownershipPct: { ar: "نسبة الملكية", en: "Ownership %" },
  investedAmount: { ar: "رأس المال", en: "Invested amount" },
  paidBy: { ar: "اللي دفع", en: "Paid by" },
  receiptUrl: { ar: "مرفق الإيصال", en: "Receipt attachment" },
  accountCode: { ar: "كود الحساب", en: "Account code" },
  accountId: { ar: "الحساب", en: "Account" },
  problems: { ar: "المشاكل", en: "Problems" },
  visits: { ar: "الزيارات", en: "Visits" },
  locations: { ar: "عناوين العميل", en: "Customer addresses" },
  ledgers: { ar: "دفاتر العميل", en: "Customer ledgers" },
  distributions: { ar: "التوزيعات", en: "Distributions" },
  machines: { ar: "الماكينات", en: "Machines" },
  warehouse: { ar: "المستودع", en: "Warehouse" },
  product: { ar: "الصنف", en: "Item" },
  year: { ar: "السنة", en: "Year" },
  documentType: { ar: "نوع المستند", en: "Document type" },
};

export const VALUE_LABELS: Record<string, { ar: string; en: string }> = {
  CASH: { ar: "كاش", en: "Cash" },
  CREDIT: { ar: "آجل", en: "Credit" },
  BANK: { ar: "تحويل بنكي", en: "Bank transfer" },
  CHECK: { ar: "شيك", en: "Cheque" },
  CARD: { ar: "بطاقة", en: "Card" },
  PAID: { ar: "مدفوع", en: "Paid" },
  PARTIAL: { ar: "مدفوع جزئياً", en: "Partly paid" },
  PENDING: { ar: "منتظر", en: "Pending" },
  APPROVED: { ar: "معتمد", en: "Approved" },
  REJECTED: { ar: "مرفوض", en: "Rejected" },
  COMPLETED: { ar: "مكتمل", en: "Completed" },
  CANCELLED: { ar: "ملغي", en: "Cancelled" },
  DRAFT: { ar: "مسودة", en: "Draft" },
  LOCKED: { ar: "مقفول", en: "Locked" },
  INITIAL: { ar: "أولي", en: "Initial" },
  VERIFIED: { ar: "متحقق", en: "Verified" },
  ACTIVE: { ar: "نشط", en: "Active" },
  GENERAL_MANAGER: { ar: "المدير العام", en: "General manager" },
  COMPANY_MANAGER: { ar: "مدير شركة", en: "Company manager" },
  ACCOUNTANT: { ar: "محاسب", en: "Accountant" },
  ENGINEER: { ar: "مهندس", en: "Engineer" },
  SALES_EMPLOYEE: { ar: "مبيعات", en: "Sales" },
  WORKSHOP_MANAGER: { ar: "مدير ورشة", en: "Workshop manager" },
  MAINTENANCE_MANAGER: { ar: "مدير صيانة", en: "Maintenance manager" },
  EMPLOYEE: { ar: "موظف", en: "Employee" },
  LOGIN_SUCCESS: { ar: "تسجيل دخول ناجح", en: "Signed in" },
  LOGIN_FAILED: { ar: "دخول فاشل", en: "Failed sign-in" },
  LOGIN: { ar: "دخول", en: "Sign-in" },
  LOGOUT: { ar: "خروج", en: "Sign-out" },
  INACTIVE: { ar: "موقوف", en: "Inactive" },
  RECEIPT: { ar: "قبض", en: "Receipt" },
  PAYMENT: { ar: "صرف", en: "Payment" },
  TRANSFER: { ar: "تحويل", en: "Transfer" },
  IN: { ar: "داخل", en: "In" },
  OUT: { ar: "خارج", en: "Out" },
  SALE: { ar: "بيع", en: "Sale" },
  PURCHASE: { ar: "شراء", en: "Purchase" },
  SALE_RETURN: { ar: "مرتجع مبيعات", en: "Sales return" },
  PURCHASE_RETURN: { ar: "مرتجع مشتريات", en: "Purchase return" },
  MACHINE_SALE: { ar: "بيع ماكينة", en: "Machine sale" },
  SPARE_PART_SALE: { ar: "بيع قطع غيار", en: "Parts sale" },
  VISIT: { ar: "زيارة", en: "Visit" },
  RENTAL: { ar: "إيجار", en: "Rental" },
  WARRANTY: { ar: "ضمان", en: "Warranty" },
  MONTHLY: { ar: "شهري", en: "Monthly" },
  QUARTERLY: { ar: "ربع سنوي", en: "Quarterly" },
  SEMI_ANNUAL: { ar: "نصف سنوي", en: "Half-yearly" },
  YEARLY: { ar: "سنوي", en: "Yearly" },
  FULL_TIME: { ar: "دوام كامل", en: "Full time" },
  PART_TIME: { ar: "دوام جزئي", en: "Part time" },
  PRESENT: { ar: "حاضر", en: "Present" },
  ABSENT: { ar: "غائب", en: "Absent" },
  LATE: { ar: "متأخر", en: "Late" },
  ANNUAL: { ar: "سنوية", en: "Annual" },
  SICK: { ar: "مرضية", en: "Sick" },
  UNPAID_LEAVE: { ar: "بدون أجر", en: "Unpaid leave" },
  // Order and document states. «من مسودة إلى CONFIRMED» was the log's own
  // words reaching an Arabic screen, which tells an accountant nothing.
  CONFIRMED: { ar: "مؤكد", en: "Confirmed" },
  RECEIVED: { ar: "مستلم", en: "Received" },
  POSTED: { ar: "مُرحّل", en: "Posted" },
  UNPOSTED: { ar: "غير مُرحّل", en: "Not posted" },
  REVERSED: { ar: "معكوس", en: "Reversed" },
  ARCHIVED: { ar: "مؤرشف", en: "Archived" },
  DEDUCTING: { ar: "جاري الخصم", en: "Deducting" },
  IN_PROGRESS: { ar: "جاري التنفيذ", en: "In progress" },
  NEW: { ar: "جديد", en: "New" },
  ASSIGNED: { ar: "مُسند", en: "Assigned" },
  VISITED: { ar: "تمت الزيارة", en: "Visited" },
  RESOLVED: { ar: "تم الحل", en: "Resolved" },
  NOT_RESOLVED: { ar: "لم يُحل", en: "Not resolved" },
  REASSIGNED: { ar: "أُعيد إسناده", en: "Reassigned" },
  CLOSED: { ar: "مغلق", en: "Closed" },
  EXPIRED: { ar: "منتهي", en: "Expired" },
  RENEWED: { ar: "متجدد", en: "Renewed" },
  SUSPENDED: { ar: "موقوف مؤقتًا", en: "Suspended" },
  REVERSE: { ar: "عكس", en: "Reversed" },
  VERIFY: { ar: "تحقق", en: "Verify" },
  UNVERIFY: { ar: "إلغاء تحقق", en: "Un-verify" },
};

/**
 * Columns the reader gains nothing from: they carry no business meaning and
 * change on every write, so listing them buries the one field that moved.
 */
export const TECHNICAL_FIELDS = new Set(["id", "createdAt", "updatedAt", "deletedAt", "clientRequestId"]);

/**
 * Secrets never reach the change log's reader.
 *
 * The log keeps the whole row so the record is faithful, and a user row carries
 * `passwordHash`, `tokenVersion` and `displayPassword`: the screen printed
 * «password Hash» and «token Version» to an accountant. The record keeps them;
 * the sentence about the change does not.
 */
export const SENSITIVE_FIELDS = /(password|passcode|token|secret|hash|salt|otp|pin|recovery)/i;

export function isSensitiveField(field: string): boolean {
  return SENSITIVE_FIELDS.test(field);
}

/** The screen a change was made from, named the way the menu names it. */
const SCREEN_LABELS: Array<[string, { ar: string; en: string }]> = [
  ["login", { ar: "تسجيل الدخول", en: "Sign-in" }],
  ["/hr/payroll", { ar: "كشوف الرواتب", en: "Payroll" }],
  ["/hr/attendance", { ar: "التحضير والبصمة", en: "Attendance" }],
  ["/hr/leaves", { ar: "الإجازات والاستئذانات", en: "Leave" }],
  ["/hr/employees", { ar: "الموظفون", en: "Employees" }],
  ["/hr", { ar: "الموارد البشرية", en: "HR" }],
  ["/treasury/receipt", { ar: "استلام نقدية", en: "Cash receipt" }],
  ["/treasury/payment", { ar: "صرف نقدية", en: "Cash payment" }],
  ["/treasury", { ar: "الخزينة", en: "Treasury" }],
  ["/sales", { ar: "المبيعات", en: "Sales" }],
  ["/purchases", { ar: "المشتريات", en: "Purchases" }],
  ["/customers", { ar: "العملاء", en: "Customers" }],
  ["/suppliers", { ar: "الموردون", en: "Suppliers" }],
  ["/products", { ar: "المنتجات وقطع الغيار", en: "Items" }],
  ["/inventory", { ar: "المخزون", en: "Inventory" }],
  ["/warehouses", { ar: "المستودعات", en: "Warehouses" }],
  ["/contracts", { ar: "العقود", en: "Contracts" }],
  ["/returns", { ar: "المرتجعات", en: "Returns" }],
  ["/expenses", { ar: "المصروفات", en: "Expenses" }],
  ["/settlements", { ar: "التسويات", en: "Settlements" }],
  ["/investors", { ar: "المستثمرون", en: "Investors" }],
  ["/machines", { ar: "الماكينات", en: "Machines" }],
  ["/workshop", { ar: "الورشة", en: "Workshop" }],
  ["/engineers", { ar: "المهندسون", en: "Engineers" }],
  ["/service-requests", { ar: "طلبات الخدمة", en: "Service requests" }],
  ["/accounts", { ar: "دليل الحسابات", en: "Chart of accounts" }],
  ["/accounting", { ar: "دفتر اليومية", en: "Journal" }],
  ["/reports", { ar: "التقارير", en: "Reports" }],
  ["/users", { ar: "المستخدمون", en: "Users" }],
  ["/companies", { ar: "الشركات", en: "Companies" }],
  ["/audit-log", { ar: "سجل التغييرات", en: "Change log" }],
  ["/settings", { ar: "الإعدادات", en: "Settings" }],
  ["/login", { ar: "تسجيل الدخول", en: "Sign in" }],
];

export function screenLabel(screen: string | null | undefined, locale = "ar"): string {
  // A row with no screen is a system event (a sign-in, a scheduled job), not a
  // gap: «النظام» says that. The dashboard itself is "/" and used to print as a
  // bare slash in 36 rows.
  if (!screen) return locale === "ar" ? "النظام" : "System";
  if (screen === "/" || screen === "") return locale === "ar" ? "لوحة التحكم" : "Dashboard";
  const hit = SCREEN_LABELS.find(([prefix]) => screen === prefix || screen.startsWith(`${prefix}/`));
  if (hit) return hit[1][locale === "ar" ? "ar" : "en"];
  return screen;
}

export type ReadableChange = { field: string; label: string; from: string; to: string };

const MONEY_FIELDS = new Set([
  "amount", "total", "subtotal", "taxAmount", "discount", "paidAmount", "remainingAmount",
  "purchasePrice", "salePrice", "wholesalePrice", "unitPrice", "currentBalance", "openingBalance",
  "balance", "remainingDebt", "value", "totalNet", "totalGross", "baseSalary",
]);

/** Dates and ids are unreadable in a JSON dump; both get a plain form here. */
const DATE_FIELDS = new Set(["date", "orderDate", "startDate", "endDate", "paymentDate", "hireDate", "createdAt", "updatedAt", "dueDate"]);

function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { maximumFractionDigits: 2 }).format(value);
}

/**
 * A document's lines, said the way a person reads them.
 *
 * The stored value is an array of rows (`productId`, `quantity`, `unitPrice`),
 * and the generic object renderer turned that into «id: سجل داخلي · product:
 * id: … sku: T2112-1 · brand: فاضي» — an internal dump in the middle of an
 * Arabic sentence. The reader needs «الصنف T2112-1 · الكمية 5 · سعر الوحدة 200».
 */
function describeDocumentLine(
  item: Record<string, unknown>,
  locale: string,
): string | null {
  const product = item.product as Record<string, unknown> | undefined;
  const name =
    (typeof product?.name === "string" && product.name) ||
    (typeof product?.nameAr === "string" && product.nameAr) ||
    (typeof product?.sku === "string" && product.sku) ||
    (typeof item.productName === "string" && item.productName) ||
    null;
  const quantity = Number(item.quantity ?? item.qty ?? Number.NaN);
  const price = Number(item.unitPrice ?? item.price ?? Number.NaN);
  const parts: string[] = [];
  if (name) parts.push(locale === "ar" ? `الصنف ${name}` : `Item ${name}`);
  if (!Number.isNaN(quantity)) {
    parts.push(locale === "ar" ? `الكمية ${formatNumber(quantity, locale)}` : `Qty ${formatNumber(quantity, locale)}`);
  }
  if (!Number.isNaN(price)) {
    parts.push(
      locale === "ar"
        ? `سعر الوحدة ${formatNumber(price, locale)} ج.م.`
        : `Unit price ${formatNumber(price, locale)} EGP`,
    );
  }
  return parts.length ? parts.join(" · ") : null;
}

function formatDocumentLines(value: unknown, locale: string): string | null {
  const items = Array.isArray(value) ? value : [value];
  const lines = items
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => describeDocumentLine(item, locale))
    .filter((line): line is string => Boolean(line));
  return lines.length ? lines.join(" — ") : null;
}

export function formatAuditValue(
  field: string,
  value: unknown,
  options: { locale?: string; names?: Record<string, string> } = {},
): string {
  const locale = options.locale ?? "ar";
  const empty = locale === "ar" ? "فاضي" : "empty";
  if (value === null || value === undefined || value === "") return empty;
  if (typeof value === "boolean") return value ? (locale === "ar" ? "نعم" : "Yes") : (locale === "ar" ? "لا" : "No");
  if (typeof value === "string") {
    if (options.names && options.names[value]) return options.names[value];
    const word = VALUE_LABELS[value.toUpperCase()];
    if (word) return word[locale === "ar" ? "ar" : "en"];
    // A code the dictionary does not know (SHORTAGE, OVERAGE, a new status) is
    // read word by word; when no word is known the value is left as a dash
    // rather than shown to the reader as Latin.
    if (/^[A-Z][A-Z0-9_]*$/.test(value)) {
      const named = splitFieldName(value.toLowerCase())
        .map((part) => WORD_LABELS[part] ?? WORD_LABELS[part.replace(/s$/, "")])
        .filter((entry): entry is { ar: string; en: string } => Boolean(entry))
        .map((entry) => (locale === "ar" ? entry.ar : entry.en));
      return named.length > 0 ? named.join(" ") : "—";
    }
    if (DATE_FIELDS.has(field)) {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) {
        return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { dateStyle: "short" }).format(parsed);
      }
    }
    // A raw row id has no meaning outside the database.
    if (/^(cm|acc|user-|mach-|wh-|company)/i.test(value) && value.length >= 8) {
      return locale === "ar" ? "سجل داخلي" : "internal record";
    }
    return value;
  }
  if (typeof value === "number") {
    const text = formatNumber(value, locale);
    return MONEY_FIELDS.has(field) ? `${text} ${locale === "ar" ? "ج.م." : "EGP"}` : text;
  }
  if (Array.isArray(value)) {
    const lines = formatDocumentLines(value, locale);
    if (lines) return lines;
    return value.length ? value.map((item) => formatAuditValue(field, item, options)).join("، ") : empty;
  }
  if (typeof value === "object") {
    const line = formatDocumentLines(value, locale);
    if (line) return line;
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return empty;
    return entries
      .filter(([key]) => !isSensitiveField(key))
      .filter(([key]) => fieldLabel(key, locale).trim() !== "")
      .map(([key, inner]) => `${fieldLabel(key, locale)}: ${formatAuditValue(key, inner, options)}`)
      .join(" · ");
  }
  return String(value);
}

/**
 * The words a field name is built from. `closedBy` is not in the dictionary of
 * whole fields, and printing «closed By» to an accountant is the same defect as
 * printing the code. A name is split into words and each word is named; a word
 * nobody knows leaves nothing behind, so the caller drops the line rather than
 * showing Latin.
 */
export const WORD_LABELS: Record<string, { ar: string; en: string }> = {
  name: { ar: "الاسم", en: "name" },
  full: { ar: "الكامل", en: "full" },
  ar: { ar: "العربي", en: "arabic" },
  en: { ar: "الإنجليزي", en: "english" },
  closed: { ar: "الإغلاق", en: "closed" },
  by: { ar: "بواسطة", en: "by" },
  handover: { ar: "التسليم", en: "handover" },
  to: { ar: "إلى", en: "to" },
  from: { ar: "من", en: "from" },
  variance: { ar: "الفرق", en: "variance" },
  type: { ar: "النوع", en: "type" },
  payment: { ar: "الدفع", en: "payment" },
  date: { ar: "التاريخ", en: "date" },
  at: { ar: "الوقت", en: "at" },
  unit: { ar: "الوحدة", en: "unit" },
  cost: { ar: "التكلفة", en: "cost" },
  job: { ar: "الوظيفة", en: "job" },
  title: { ar: "المسمى", en: "title" },
  refusal: { ar: "الرفض", en: "refusal" },
  reason: { ar: "السبب", en: "reason" },
  phone: { ar: "التليفون", en: "phone" },
  email: { ar: "البريد", en: "email" },
  role: { ar: "الدور", en: "role" },
  company: { ar: "الشركة", en: "company" },
  branch: { ar: "الفرع", en: "branch" },
  quantity: { ar: "الكمية", en: "quantity" },
  price: { ar: "السعر", en: "price" },
  amount: { ar: "المبلغ", en: "amount" },
  total: { ar: "الإجمالي", en: "total" },
  status: { ar: "الحالة", en: "status" },
  note: { ar: "ملاحظة", en: "note" },
  notes: { ar: "ملاحظات", en: "notes" },
  warehouse: { ar: "المستودع", en: "warehouse" },
  customer: { ar: "العميل", en: "customer" },
  supplier: { ar: "المورد", en: "supplier" },
  product: { ar: "الصنف", en: "product" },
  employee: { ar: "الموظف", en: "employee" },
  machine: { ar: "الماكينة", en: "machine" },
  contract: { ar: "العقد", en: "contract" },
  order: { ar: "المستند", en: "order" },
  invoice: { ar: "الفاتورة", en: "invoice" },
  treasury: { ar: "الخزينة", en: "treasury" },
  discount: { ar: "الخصم", en: "discount" },
  tax: { ar: "الضريبة", en: "tax" },
  balance: { ar: "الرصيد", en: "balance" },
  remaining: { ar: "المتبقي", en: "remaining" },
  paid: { ar: "المدفوع", en: "paid" },
  active: { ar: "النشاط", en: "active" },
  created: { ar: "الإنشاء", en: "created" },
  updated: { ar: "التحديث", en: "updated" },
  deleted: { ar: "الحذف", en: "deleted" },
  number: { ar: "الرقم", en: "number" },
  salary: { ar: "الراتب", en: "salary" },
  days: { ar: "الأيام", en: "days" },
  hours: { ar: "الساعات", en: "hours" },
  rate: { ar: "النسبة", en: "rate" },
  shortage: { ar: "عجز", en: "shortage" },
  overage: { ar: "زيادة", en: "overage" },
  success: { ar: "ناجح", en: "success" },
  failed: { ar: "فاشل", en: "failed" },
  blocked: { ar: "موقوف", en: "blocked" },
  entry: { ar: "القيد", en: "entry" },
  doc: { ar: "المستند", en: "doc" },
  insurance: { ar: "التأمين", en: "insurance" },
  loans: { ar: "السلف", en: "loans" },
  loan: { ar: "السلفة", en: "loan" },
  penalties: { ar: "الجزاءات", en: "penalties" },
  absence: { ar: "الغياب", en: "absence" },
  annual: { ar: "السنوي", en: "annual" },
  leave: { ar: "الإجازة", en: "leave" },
  emergency: { ar: "الطارئة", en: "emergency" },
  sick: { ar: "المرضية", en: "sick" },
  overtime: { ar: "الإضافي", en: "overtime" },
  bonuses: { ar: "المكافآت", en: "bonuses" },
  advances: { ar: "السلف", en: "advances" },
  allowance: { ar: "البدل", en: "allowance" },
  allowances: { ar: "البدلات", en: "allowances" },
  net: { ar: "الصافي", en: "net" },
  gross: { ar: "الإجمالي", en: "gross" },
  late: { ar: "التأخير", en: "late" },
  current: { ar: "الحالي", en: "current" },
  owner: { ar: "المالك", en: "owner" },
  pct: { ar: "%", en: "pct" },
  code: { ar: "الكود", en: "code" },
  start: { ar: "البداية", en: "start" },
  end: { ar: "النهاية", en: "end" },
  hire: { ar: "التعيين", en: "hire" },
  month: { ar: "الشهر", en: "month" },
  year: { ar: "السنة", en: "year" },
  period: { ar: "الفترة", en: "period" },
  shift: { ar: "الوردية", en: "shift" },
  department: { ar: "القسم", en: "department" },
  category: { ar: "التصنيف", en: "category" },
  brand: { ar: "الماركة", en: "brand" },
  serial: { ar: "السيريال", en: "serial" },
  condition: { ar: "الحالة", en: "condition" },
  direction: { ar: "الاتجاه", en: "direction" },
  movement: { ar: "الحركة", en: "movement" },
  transaction: { ar: "الحركة", en: "transaction" },
  voucher: { ar: "السند", en: "voucher" },
  investor: { ar: "المستثمر", en: "investor" },
  settlement: { ar: "التسوية", en: "settlement" },
  return: { ar: "المرتجع", en: "return" },
  sales: { ar: "المبيعات", en: "sales" },
  purchase: { ar: "الشراء", en: "purchase" },
  expense: { ar: "المصروف", en: "expense" },
  opening: { ar: "الافتتاحي", en: "opening" },
  actual: { ar: "الفعلي", en: "actual" },
  book: { ar: "الدفتر", en: "book" },
  credit: { ar: "الآجل", en: "credit" },
  used: { ar: "المستخدم", en: "used" },
  limit: { ar: "الحد", en: "limit" },
  user: { ar: "المستخدم", en: "user" },
  verified: { ar: "التحقق", en: "verified" },
  approved: { ar: "الاعتماد", en: "approved" },
  confirmed: { ar: "التأكيد", en: "confirmed" },
  posted: { ar: "الترحيل", en: "posted" },
  locked: { ar: "القفل", en: "locked" },
  disbursed: { ar: "الصرف", en: "disbursed" },
  opened: { ar: "الفتح", en: "opened" },
  edited: { ar: "التعديل", en: "edited" },
  calculated: { ar: "الاحتساب", en: "calculated" },
  collected: { ar: "التحصيل", en: "collected" },
  client: { ar: "العميل", en: "client" },
  request: { ar: "الطلب", en: "request" },
  ref: { ar: "المرجع", en: "ref" },
  reference: { ar: "المرجع", en: "reference" },
  id: { ar: "المعرّف", en: "id" },

  count: { ar: "العدد", en: "count" },
};

function splitFieldName(field: string): string[] {
  return field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_.\-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function fieldLabel(field: string, locale = "ar"): string {
  const hit = FIELD_LABELS[field] ?? FIELD_LABELS[field.charAt(0).toLowerCase() + field.slice(1)];
  if (hit) return hit[locale === "ar" ? "ar" : "en"];
  // An unmapped name is read word by word. A word nobody knows contributes
  // nothing: the label is Arabic or it is empty, never raw code.
  const named = splitFieldName(field)
    .map((word) => WORD_LABELS[word.toLowerCase()] ?? WORD_LABELS[word.toLowerCase().replace(/s$/, "")])
    .filter((entry): entry is { ar: string; en: string } => Boolean(entry))
    .map((entry) => (locale === "ar" ? entry.ar : entry.en));
  return named.join(" ");
}

/** A role code as the office names it; an unknown code is not printed raw. */
export function roleLabel(role: string | null | undefined, locale = "ar"): string {
  if (!role) return "";
  const hit = VALUE_LABELS[role.toUpperCase()] ?? FIELD_LABELS[role];
  return hit ? hit[locale === "ar" ? "ar" : "en"] : "";
}

export function actionLabel(action: string, locale = "ar"): string {
  const hit = ACTION_LABELS[action];
  return hit ? hit[locale === "ar" ? "ar" : "en"] : action;
}

export function entityLabel(entity: string, locale = "ar"): string {
  const hit = ENTITY_LABELS[entity];
  return hit ? hit[locale === "ar" ? "ar" : "en"] : entity;
}

/**
 * The sentences shown when a row is opened: what changed, from what, to what.
 * Only the fields that actually moved are listed, so a row reads as a short
 * list of edits rather than a dump of the whole record.
 */
export function describeAuditRow(
  row: { action: string; before: unknown; after: unknown; changedFields?: unknown },
  options: { locale?: string; names?: Record<string, string> } = {},
): ReadableChange[] {
  const locale = options.locale ?? "ar";
  const before = (row.before && typeof row.before === "object" ? row.before : {}) as Record<string, unknown>;
  const after = (row.after && typeof row.after === "object" ? row.after : {}) as Record<string, unknown>;
  const changed = Array.isArray(row.changedFields) ? row.changedFields.filter((f): f is string => typeof f === "string") : [];
  const beforeKeys = Object.keys(before);
  const afterKeys = Object.keys(after);
  // Both snapshots are on the row: the difference between them is the truth.
  // The stored `changedFields` was computed from JSON strings, so a Decimal 0
  // and a number 0 counted as a change, and a row read «عدّل: الرصيد، آخر
  // تحديث» while nothing but a name had moved. It is only the fallback now,
  // for rows that carry one snapshot (a create) or none.
  // A create has an after and no before, a delete the other way round: either
  // snapshot is enough to say what the row carried, so the diff is used whenever
  // one of them exists. Only a row with no snapshots at all falls back to the
  // stored field list.
  const keys = beforeKeys.length || afterKeys.length
    ? Array.from(new Set([...beforeKeys, ...afterKeys])).filter(
        (key) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null),
      )
    : changed;

  return keys
    .filter((field) => !TECHNICAL_FIELDS.has(field))
    .filter((field) => !isSensitiveField(field))
    .map((field) => ({
      field,
      label: fieldLabel(field, locale),
      from: formatAuditValue(field, before[field], options),
      to: formatAuditValue(field, after[field], options),
    }))
    // A field that reads the same before and after did not change: a blank
    // value and a null, a Decimal and a number, a timestamp written twice.
    .filter((change) => change.from !== change.to)
    // A field nobody could name is left out rather than printed as code.
    .filter((change) => change.label.trim() !== "")
    // One row used to print «الشركة» twice: the id field and the object field
    // share a label. The reader needs the sentence once, so the first (the id,
    // which formats to the name when it can) wins.
    .filter((change, index, all) => all.findIndex((other) => other.label === change.label) === index);
}

/**
 * The record's own name or number, read out of the row's own snapshot.
 *
 * A deleted record is gone from its table, so looking it up by id finds
 * nothing and the row showed a bare id or a dash. The snapshot the delete wrote
 * still carries the name and the number, so it is the first place to look.
 */
const REF_FIELDS = [
  "name", "invoiceNumber", "orderNumber", "returnNumber", "settlementNumber",
  "voucherNumber", "entryNumber", "code", "documentNumber", "fullName",
  "username", "title", "label", "periodName",
] as const;

export function auditRecordRef(row: { before?: unknown; after?: unknown }): string | null {
  const labelOf = (record: Record<string, unknown>): string | null => {
    for (const field of REF_FIELDS) {
      const value = record[field];
      if (typeof value === "string" && value.trim()) return value.trim();
      if (typeof value === "number") return String(value);
    }
    return null;
  };
  for (const snapshot of [row.before, row.after]) {
    if (!snapshot || typeof snapshot !== "object") continue;
    const record = snapshot as Record<string, unknown>;
    const direct = labelOf(record);
    if (direct) return direct;
    // A bulk delete, and a journal entry removed with its lines, keep their
    // records inside a list. The first one names the row.
    for (const value of Object.values(record)) {
      if (!Array.isArray(value)) continue;
      const first = value.find((item) => item && typeof item === "object");
      if (first) {
        const named = labelOf(first as Record<string, unknown>);
        if (named) return value.length > 1 ? `${named} (+${value.length - 1})` : named;
      }
    }
  }
  return null;
}
