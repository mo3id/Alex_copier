import arMessages from "@/i18n/ar.json";
import enMessages from "@/i18n/en.json";

/**
 * Single source of truth for user-facing error messages.
 * Plain data (no Next.js / React imports) so both the API layer and the browser
 * can use it. Arabic is the primary language; English is always included.
 */

export type ErrorDefinition = {
  ar: string;
  en: string;
  status: number;
  hintAr?: string;
  hintEn?: string;
};

export const ERROR_CATALOG: Record<string, ErrorDefinition> = {
  INTERNAL_ERROR: {
    ar: "حدث خطأ غير متوقع أثناء تنفيذ العملية. لم يتم حفظ أي تغييرات.",
    en: "An unexpected error occurred. No changes were saved.",
    status: 500,
    hintAr: "أعد المحاولة. لو استمر الخطأ، اضغط «تفاصيل الخطأ» وأرسل البلاغ.",
    hintEn: "Please retry. If it persists, open 'Error details' and send the report.",
  },
  ALREADY_HANDLED: {
    ar: "تمت معالجة هذا الطلب مسبقًا.",
    en: "This request has already been handled.",
    status: 409,
  },
  UNAUTHORIZED: {
    ar: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.",
    en: "Your session expired or you are not signed in. Please sign in and retry.",
    status: 401,
    hintAr: "افتح صفحة الدخول ثم أدخل بياناتك مرة أخرى.",
    hintEn: "Open the login page and enter your credentials again.",
  },
  FORBIDDEN: {
    ar: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.",
    en: "You do not have permission to perform this action. Check your role or contact the general manager.",
    status: 403,
    hintAr: "الصلاحية مرفوضة من السيرفر — تعديل الواجهة لا يمنح صلاحية.",
    hintEn: "The server denied the action — hiding a button never grants access.",
  },
  NOT_FOUND: {
    ar: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.",
    en: "The requested record no longer exists. It may have been deleted or renamed.",
    status: 404,
  },
  VALIDATION_FAILED: {
    ar: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.",
    en: "Some entered values are invalid or missing. Check the highlighted fields.",
    status: 400,
  },
  CONFLICT: {
    ar: "العملية تتعارض مع بيانات حالية. راجع التغييرات ثم أعد المحاولة.",
    en: "This action conflicts with existing data. Review the changes and retry.",
    status: 409,
  },
  RATE_LIMITED: {
    ar: "محاولات كثيرة في وقت قصير. انتظر قليلاً ثم أعد المحاولة.",
    en: "Too many attempts in a short time. Wait a moment and retry.",
    status: 429,
  },
  NETWORK_ERROR: {
    ar: "تعذر الاتصال بالخادم. تأكد من الإنترنت ثم أعد المحاولة.",
    en: "Could not reach the server. Check your connection and retry.",
    status: 0,
    hintAr: "إذا كنت تستخدم شبكة عامة، جرب شبكة أخرى.",
    hintEn: "If you are on a public network, try another one.",
  },

  // ---- Prisma / database ----
  P2002: {
    ar: "القيمة التي أدخلتها مستخدمة بالفعل (تكرار في حقل فريد). استخدم قيمة مختلفة.",
    en: "The value you entered is already in use (duplicate unique field). Use a different value.",
    status: 409,
    hintAr: "غالباً الاسم أو البريد الإلكتروني أو الكود مكرر.",
    hintEn: "Usually the name, phone or code is duplicated.",
  },
  P2025: {
    ar: "السجل المطلوب غير موجود في قاعدة البيانات. حدّث الصفحة ثم أعد المحاولة.",
    en: "The requested record does not exist in the database. Refresh and retry.",
    status: 404,
  },
  P2003: {
    ar: "لا يمكن حفظ العملية لأن السجل مرتبط ببيانات أخرى. احذف التبعيات أولاً.",
    en: "The record is referenced by other data and cannot be changed. Remove the dependencies first.",
    status: 409,
  },
  P2028: {
    ar: "لم تكتمل العملية لأن معاملة قاعدة البيانات توقفت قبل تسجيل التغييرات. حدّث الصفحة وتأكد من حالة السجل قبل إعادة المحاولة.",
    en: "The database transaction ended before the operation was committed. Refresh and check the record before retrying.",
    status: 503,
    hintAr: "لو ظهر الخطأ مرة تانية، تواصل مع المسؤول ومعك رقم السجل ورقم المتابعة.",
    hintEn: "If it happens again, give support the record number and reference number.",
  },
  P2034: {
    ar: "تعذر حفظ العملية بسبب تعديل متزامن من مستخدم آخر. أعد المحاولة.",
    en: "The operation conflicted with another concurrent change. Please retry.",
    status: 409,
  },
  P2024: {
    ar: "استغرق الاتصال بقاعدة البيانات وقتاً أطول من المتوقع. أعد المحاولة بعد لحظات.",
    en: "The database took too long to respond. Retry in a moment.",
    status: 504,
  },

  // ---- Auth / RBAC ----
  INVALID_CREDENTIALS: {
    ar: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
    en: "The phone number or password is incorrect.",
    status: 401,
  },
  ACCOUNT_INACTIVE: {
    ar: "هذا الحساب موقوف. تواصل مع المدير العام لتفعيله.",
    en: "This account is inactive. Contact the general manager to reactivate it.",
    status: 403,
  },
  CROSS_COMPANY: {
    ar: "هذه البيانات تخص شركة أخرى وليس لديك صلاحية الاطلاع عليها.",
    en: "This data belongs to another company and you are not allowed to view it.",
    status: 403,
  },

  // ---- Sales / purchases / stock ----
  SALE_FIELDS_REQUIRED: {
    ar: "بيانات الفاتورة غير مكتملة: الشركة والعميل وطريقة الدفع وبند واحد على الأقل مطلوبة.",
    en: "Invoice data is incomplete: company, customer, payment method and at least one line are required.",
    status: 400,
  },
  INVALID_SALE_ITEMS: {
    ar: "أحد بنود الفاتورة غير صالح: اختر صنفاً وكمية صحيحة وسعراً.",
    en: "An invoice line is invalid: choose a product, a positive quantity and a price.",
    status: 400,
  },
  INVALID_TRADE_IN_ITEMS: {
    ar: "أحد الأصناف المستبدلة غير صالح: الاسم والكمية والقيمة مطلوبة والكمية يجب أن تكون عدداً صحيحاً.",
    en: "A returned item is invalid: name, quantity and value are required; quantity must be a whole number.",
    status: 400,
  },
  INVALID_PAYMENT_METHOD: {
    ar: "طريقة الدفع غير صالحة. اختر كاش أو أجل.",
    en: "Invalid payment method. Choose cash or credit.",
    status: 400,
  },
  INVALID_ORDER_DATE: {
    ar: "تاريخ الفاتورة غير صالح. اختر تاريخاً صحيحاً.",
    en: "The invoice date is invalid. Choose a valid date.",
    status: 400,
  },
  COMPANY_NOT_FOUND: { ar: "الشركة المختارة غير موجودة. حدّث القائمة واختر شركة أخرى.", en: "The selected company no longer exists. Refresh and choose another.", status: 400 },
  CUSTOMER_NOT_FOUND: { ar: "العميل المختار غير موجود. حدّث القائمة واختر عميلاً آخر.", en: "The selected customer no longer exists. Refresh and choose another.", status: 400 },
  PRODUCT_NOT_FOUND: { ar: "أحد الأصناف المختارة غير موجود في سجل المنتجات.", en: "One of the selected products is missing from the catalogue.", status: 400 },
  ENGINEER_NOT_FOUND: { ar: "المهندس المختار غير موجود.", en: "The selected engineer does not exist.", status: 400 },
  NO_MAIN_WAREHOUSE: {
    ar: "لا يوجد مستودع رئيسي لهذه الشركة. أنشئ مستودعاً رئيسياً قبل حفظ الفاتورة.",
    en: "This company has no main warehouse. Create one before saving the invoice.",
    status: 400,
  },
  INSUFFICIENT_STOCK: {
    ar: "الكمية المطلوبة أكبر من المتاح في المخزون. عدّل الكمية أو أضف رصيداً جديداً.",
    en: "The requested quantity exceeds available stock. Adjust the quantity or receive new stock.",
    status: 409,
  },
  NEGATIVE_STOCK_CONFIRM_REQUIRED: {
    ar: "الرصيد سيصبح سالباً بعد الحفظ. أكّد العملية إذا كان ذلك مقصوداً.",
    en: "The balance will become negative after saving. Confirm if this is intentional.",
    status: 409,
  },
  HAS_ACTIVE_RETURNS: {
    ar: "لا يمكن تعديل أو حذف الفاتورة لوجود مرتجعات مقبولة. احذف المرتجعات أولاً.",
    en: "This invoice has approved returns. Delete them before editing or cancelling it.",
    status: 400,
  },
  HAS_COLLECTED_PAYMENTS: {
    ar: "على الفاتورة دفعات تحصيل مسجلة كسندات قبض. اعكس سند القبض من الخزينة أولاً ثم احذف الفاتورة.",
    en: "This invoice has collected payments recorded as receipts. Reverse the receipt in the treasury first, then delete the invoice.",
    status: 409,
  },
  SALE_NOT_FOUND: { ar: "الفاتورة غير موجودة أو تم حذفها.", en: "The invoice does not exist or was deleted.", status: 404 },
  STOCK_BLOCKED: { ar: "حركة المخزون مرفوضة لأن الرصيد لا يكفي.", en: "The stock movement was blocked because the balance is insufficient.", status: 409 },
  COMPANY_REQUIRED: { ar: "يجب اختيار الشركة قبل المتابعة.", en: "Please choose a company before continuing.", status: 400 },
  DUPLICATE_PURCHASE_INVOICE: { ar: "رقم بيان/فاتورة المورد مسجل بالفعل لهذا المورد.", en: "Supplier invoice number already exists for this supplier.", status: 409 },
  PRODUCT_COMPANY_MISMATCH: { ar: "المنتج المختار لا يتبع الشركة المحددة.", en: "Selected product does not belong to the chosen company.", status: 400 },
  COMPANY_REQUIRED_FOR_RECEIVE: { ar: "يجب اختيار الشركة قبل استلام أمر الشراء.", en: "Company is required before receiving a purchase order.", status: 400 },
  DRAFT_CANNOT_BE_PAID: { ar: "أمر الشراء بحالة مسودة لا يمكن تسجيل دفعة نقدية عليه — اختر «تم الاستلام» أو غيّر طريقة الدفع إلى آجل.", en: "Draft purchase orders cannot record a cash payment.", status: 400 },
  NO_COMPANY_TREASURY: { ar: "الشركة لا تحتوي على خزينة نشطة — أنشئ خزينة للشركة أولاً.", en: "This company has no active treasury. Create one first.", status: 400 },

  // A body the server could not parse is the caller's mistake, not a server
  // fault: 400 keeps it out of the error reports and out of the 500 alerts.
  INVALID_JSON: { ar: "صيغة الطلب غير سليمة، فمفيش حاجة اتسجلت. أعد تحميل الصفحة وجرب تاني.", en: "The request body is not valid JSON, so nothing was saved. Reload the page and try again.", status: 400 },

  // ---- Generic CRUD messages used by many routes ----
  CREATE_FAILED: { ar: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", en: "Could not create the record. Nothing was saved.", status: 500 },
  UPDATE_FAILED: { ar: "تعذر التعديل. لم يتم حفظ أي تغييرات.", en: "Could not update the record. No changes were saved.", status: 500 },
  ROLE_NAME_REQUIRED: { ar: "اكتب اسم الدور الأول.", en: "Enter a name for the role first.", status: 400 },
  ROLE_KEY_INVALID: { ar: "مفتاح الدور غير صالح — استخدم حروفاً إنجليزية وأرقاماً.", en: "Invalid role key: use letters and digits.", status: 400 },
  ROLE_KEY_TAKEN: { ar: "فيه دور تاني بنفس المفتاح. اختر مفتاحاً مختلفاً.", en: "Another role already uses this key. Pick a different one.", status: 409 },
  ROLE_NOT_FOUND: { ar: "الدور غير موجود — حدّث الصفحة.", en: "That role no longer exists. Refresh the page.", status: 404 },
  SYSTEM_ROLE_RENAME: { ar: "أدوار النظام لا يمكن تغيير اسمها.", en: "System roles cannot be renamed.", status: 400 },
  SYSTEM_ROLE_DELETE: { ar: "أدوار النظام لا يمكن حذفها.", en: "System roles cannot be deleted.", status: 400 },
  ROLE_IN_USE: { ar: "الدور مستخدم على مستخدمين — انقلهم لدور آخر الأول.", en: "The role is assigned to users. Move them first.", status: 409 },
  SYSTEM_ROLE_PROTECTED: { ar: "الدور محمي ولا يمكن تعديله.", en: "This role is protected and cannot be changed.", status: 400 },
  PAGES_INVALID: { ar: "لم تصل الصلاحيات بشكل صحيح. أعد المحاولة.", en: "The permissions did not arrive correctly. Try again.", status: 400 },
  INPUT_INVALID: { ar: "البيانات المرسلة غير مكتملة. راجع الحقول.", en: "Some fields are missing. Check them and retry.", status: 400 },
  USER_NOT_FOUND: { ar: "المستخدم غير موجود — حدّث الصفحة.", en: "That user no longer exists. Refresh the page.", status: 404 },
  GENERAL_MANAGER_PROTECTED: { ar: "لا يمكن تعديل حساب المدير العام أو حذفه.", en: "A general manager account cannot be changed or deleted.", status: 403 },
  COMPANY_UNKNOWN: { ar: "الشركة غير معروفة — اختر شركة من القائمة.", en: "Unknown company. Pick one from the list.", status: 400 },
  FAILED: { ar: "تعذر تنفيذ العملية. أعد المحاولة.", en: "The operation failed. Please retry.", status: 500 },
  HEALTH_CHECK_FAILED: { ar: "فحص الاتصال فشل. أعد المحاولة بعد لحظات.", en: "The health check failed. Retry shortly.", status: 500 },
  STATEMENT_LINK_FAILED: { ar: "تعذر إنشاء رابط كشف الحساب. أعد المحاولة.", en: "Could not create the statement link. Please retry.", status: 500 },
  DELETE_FAILED: { ar: "تعذر الحذف. السجل ما زال موجوداً.", en: "Could not delete the record. It still exists.", status: 500 },
  FETCH_FAILED: { ar: "تعذر تحميل البيانات. أعد المحاولة.", en: "Could not load the data. Please retry.", status: 500 },

  // Codes the routes return that had no English anywhere. The Arabic is the
  // sentence the route already sends; English now comes from here instead of
  // the route's Arabic text leaking into the English UI.
  ACCOUNT_HAS_ENTRIES: { ar: "الحساب عليه قيود ولا يمكن حذفه.", en: "The account has entries and cannot be deleted.", status: 409 },
  ACCOUNT_PHONE_REQUIRED: { ar: "رقم تليفون الحساب مطلوب لإنشاء حساب الدخول", en: "The account phone number is required to create the sign-in account.", status: 400 },
  ADJUSTMENT_REASON_REQUIRED: { ar: "التسوية لازم يكون معاها سبب مكتوب.", en: "The adjustment must have a written reason.", status: 400 },
  ADVANCE_CONFIRMATION_REQUIRED: { ar: "هذه السلفة تحتاج تأكيداً قبل تسجيلها.", en: "This advance needs a confirmation before it is recorded.", status: 409 },
  ALREADY_ARCHIVED: { ar: "مؤرشف بالفعل.", en: "It is already archived.", status: 409 },
  ALREADY_LINKED: { ar: "المصروف مربوط بمستثمر بالفعل", en: "The expense is already linked to an investor.", status: 409 },
  ALREADY_POSTED: { ar: "التسوية مرحّلة للخزينة بالفعل", en: "The settlement is already posted to the treasury.", status: 409 },
  ALREADY_REVERSED: { ar: "هذه الدفعة تم عكسها مسبقاً", en: "This payment has already been reversed.", status: 409 },
  ARCHIVE_FAILED: { ar: "تعذرت أرشفة الماكينة. لم يتم حفظ أي تغييرات.", en: "The machine could not be archived. No changes were saved.", status: 400 },
  ATTENDANCE_REASON_REQUIRED: { ar: "سبب التعديل اليدوي مطلوب (٣ حروف على الأقل)", en: "The manual edit reason is required (at least 3 characters).", status: 400 },
  BACKFILL_STOPPED: { ar: "تم إيقاف التعبئة.", en: "The backfill was stopped.", status: 409 },
  BONUS_NOT_FOUND: { ar: "الحافز غير موجود", en: "The bonus does not exist.", status: 404 },
  CANCEL_REASON_REQUIRED: { ar: "كشف الرواتب ده ليه أثر مالي، فمش بيتمسح — بيتلغى ويرجع مسودة. اكتب سبب الإلغاء الأول.", en: "This payroll run has a financial effect, so it is not deleted — it is cancelled and returned to draft. Enter the cancellation reason first.", status: 409 },
  CAPITAL_COMPANY_MISMATCH: { ar: "لا يمكن تغيير شركة المستثمر أثناء تسجيل مساهمة رأس مال جديدة", en: "The investor's company cannot be changed while recording a new capital contribution.", status: 400 },
  CAPITAL_REDUCTION_REQUIRES_REFUND: { ar: "لا يمكن تخفيض رأس المال بدون سند صرف من الخزينة", en: "Capital cannot be reduced without a payment voucher from the treasury.", status: 400 },
  CASH_TREASURY_NOT_IN_COMPANY: { ar: "في خزينة مش تابعة للشركة دي.", en: "One of the treasuries does not belong to this company.", status: 400 },
  CATEGORY_REQUIRED: { ar: "فئة المصروف مطلوبة", en: "The expense category is required.", status: 400 },
  CLIENT_ERROR: { ar: "حدث خطأ في الواجهة أثناء تنفيذ العملية. لم تكتمل العملية.", en: "A client-side error interrupted the action. The action was not completed.", status: 400 },
  CODE_TAKEN: { ar: "هذا الكود مستخدم بالفعل.", en: "This code is already taken.", status: 409 },
  COLLECTION_ON_TERMINATION: { ar: "التحصيل مرتبط بعقد ملغي.", en: "The collection is tied to a terminated contract.", status: 400 },
  COMPANY_BALANCE_NOT_ZERO: { ar: "لا يمكن إزالة العميل من شركة له فيها رصيد غير صفري", en: "The customer cannot be removed from a company where they still have a non-zero balance.", status: 400 },
  COMPANY_LOCKED_BY_COLLECTION: { ar: "الشركة مقفولة بسبب تحصيل جارٍ.", en: "The company is locked by a collection in progress.", status: 400 },
  COMPANY_REQUIRED_FOR_ROLE: { ar: "يجب اختيار شركة لهذا الدور.", en: "A company must be chosen for this role.", status: 400 },
  COMPANY_SCOPE_FORBIDDEN: { ar: "غير مسموح بإنشاء عقد لشركة أخرى", en: "You are not allowed to create a contract for another company.", status: 403 },
  CONFIRMATION_REQUIRED: { ar: "لازم تكتب اسم الشركة بالظبط للتأكيد", en: "You must type the company name exactly to confirm.", status: 400 },
  CONTRACT_CREATE_FAILED: { ar: "تعذر إنشاء العقد. لم يتم حفظ أي تغييرات.", en: "The contract could not be created. No changes were saved.", status: 400 },
  CONTRACT_PAID_AMOUNT_DECREASE_NOT_ALLOWED: { ar: "لا يمكن تخفيض المبلغ المدفوع على العقد.", en: "The paid amount on the contract cannot be lowered.", status: 400 },
  COUNTER_LOWER_THAN_PREVIOUS: { ar: "قراءة العداد أقل من القراءة السابقة.", en: "The counter reading is lower than the previous one.", status: 409 },
  COUNTER_REQUIRED: { ar: "اكتب قراءة الأسود أو الألوان على الأقل — قراءة من غير رقم مش قراءة", en: "Enter at least the black or the colour reading — a reading without a number is not a reading.", status: 400 },
  CROSS_COMPANY_FORBIDDEN: { ar: "لا تملك صلاحية على هذه الشركة", en: "You do not have permission on this company.", status: 403 },
  CUSTOMER_ARCHIVED: { ar: "العميل مؤرشف.", en: "The customer is archived.", status: 200 },
  CUSTOMER_HAS_BALANCE: { ar: "على العميل رصيد مستحق.", en: "The customer has an outstanding balance.", status: 409 },
  CUSTOMER_NOT_IN_COMPANY: { ar: "في عميل مش تابع للشركة دي.", en: "One of the customers does not belong to this company.", status: 400 },
  CUSTOMER_REQUIRED: { ar: "اختيار العميل مطلوب", en: "Choosing the customer is required.", status: 400 },
  CYCLE_ALREADY_PAID: { ar: "لا يمكن حذف هذه الدورة لأن أرباحها صُرفت للمستثمرين بالفعل. اعكس سندات الصرف أولًا.", en: "This cycle cannot be deleted because its profits were already paid to the investors. Reverse the payment vouchers first.", status: 400 },
  CYCLE_NOT_FOUND: { ar: "دورة التوزيع غير موجودة", en: "The distribution cycle does not exist.", status: 404 },
  DELETE_REASON_REQUIRED: { ar: "سبب الحذف مطلوب (٣ حروف على الأقل)", en: "The deletion reason is required (at least 3 characters).", status: 400 },
  DEPARTMENT_HAS_EMPLOYEES: { ar: "لا يمكن حذف قسم يحتوي على موظفين", en: "A department that has employees cannot be deleted.", status: 400 },
  DESCRIPTION_REQUIRED: { ar: "وصف المصروف مطلوب", en: "The expense description is required.", status: 400 },
  DUPLICATE_CASH_LINE: { ar: "الخزينة مكررة في أرصدة النقدية. سطر واحد لكل خزينة.", en: "The treasury is repeated in the cash balances. One line per treasury.", status: 400 },
  DUPLICATE_CUSTOMER_LINE: { ar: "العميل مكرر في الأرصدة الافتتاحية. سطر واحد لكل عميل.", en: "The customer is repeated in the opening balances. One line per customer.", status: 400 },
  DUPLICATE_CYCLE: { ar: "توجد دورة توزيع لنفس الشهر بالفعل.", en: "A distribution cycle already exists for this month.", status: 409 },
  NO_MONTHLY_PROFIT: { ar: "مفيش مستثمر نشط له ربح شهري أكبر من صفر، فمفيش حصة تتوزع.", en: "No active investor has a monthly profit above zero, so there is nothing to distribute.", status: 400 },
  NO_ALLOCATABLE_SHARE: { ar: "إجمالي الربح صغير جدًا على نسب الأرباح الشهرية المسجلة.", en: "The total profit is too small for the recorded monthly profits to give anyone a share.", status: 400 },
  ZERO_MONTHLY_PROFIT: { ar: "الربح الشهري صفر: المستثمر مش هياخد حصة من توزيع الأرباح.", en: "Monthly profit is zero: this investor takes no share of a distribution.", status: 400 },
  DUPLICATE_DEPARTMENT_CODE: { ar: "كود القسم مستخدم بالفعل في نفس الشركة.", en: "This department code is already used in the same company.", status: 400 },
  DUPLICATE_JOB_TITLE_CODE: { ar: "كود المسمى الوظيفي مستخدم بالفعل في نفس الشركة — اختار كوداً غيره", en: "This job title code is already used in the same company — choose another code.", status: 409 },
  DUPLICATE_ORDER_NUMBER: { ar: "تعذر توليد رقم أمر شراء فريد، يرجى المحاولة مرة أخرى", en: "A unique purchase order number could not be generated. Please try again.", status: 409 },
  DUPLICATE_PRODUCT_NAME: { ar: "يوجد منتج بنفس الاسم بالفعل.", en: "A product with this name already exists.", status: 409 },
  DUPLICATE_STOCK_ITEM: { ar: "الصنف متكرر على نفس المخزن في المخزون الافتتاحي. اجمع الكمية في صف واحد.", en: "The item is repeated in the same warehouse in the opening stock. Combine the quantity into one line.", status: 400 },
  DUPLICATE_SUPPLIER_LINE: { ar: "المورد مكرر في الأرصدة الافتتاحية. سطر واحد لكل مورد.", en: "The supplier is repeated in the opening balances. One line per supplier.", status: 400 },
  DUPLICATE_TREASURY_CODE: { ar: "يوجد خزينة بنفس الكود مسبقاً", en: "A treasury with the same code already exists.", status: 409 },
  EMPLOYEE_HAS_HISTORY: { ar: "الموظف عليه سجلات مرتبطة ولا يمكن حذفه.", en: "The employee has linked records and cannot be deleted.", status: 409 },
  EMPLOYEE_NOT_IN_COMPANY: { ar: "الموظف غير مسجل في هذه الشركة", en: "The employee is not registered in this company.", status: 400 },
  EMPLOYEE_REQUIRED: { ar: "يرجى اختيار الموظف", en: "Please choose the employee.", status: 400 },
  EMPTY_FILE: { ar: "الملف فارغ أو لا يحتوي على بيانات", en: "The file is empty or contains no data.", status: 400 },
  EMPTY_OPENING: { ar: "مفيش أرصدة افتتاحية تتسجل — كل الأرقام صفر.", en: "There are no opening balances to record — every figure is zero.", status: 400 },
  EXCEEDS_PURCHASED_QUANTITY: { ar: "الكمية أكبر من الكمية المشتراة.", en: "The quantity is more than what was purchased.", status: 400 },
  EXCEEDS_SOLD_QUANTITY: { ar: "الكمية أكبر من الكمية المبيعة.", en: "The quantity is more than what was sold.", status: 400 },
  EXPENSE_COMPANY_CHANGE_NOT_ALLOWED: { ar: "لا يمكن نقل المصروف إلى شركة أخرى", en: "The expense cannot be moved to another company.", status: 400 },
  EXPENSE_NO_TREASURY_VOUCHER: { ar: "هذا المصروف بدون سند خزينة. يرجى تأكيد إنشاء سند صرف من الخزينة لربطه بالمستثمر.", en: "This expense has no treasury voucher. Please confirm creating a payment voucher from the treasury to link it to the investor.", status: 409 },
  HAS_RETURNS: { ar: "لا يمكن حذف البيع الداخلي لوجود مرتجعات عليه", en: "The internal sale cannot be deleted because it has returns.", status: 409 },
  ID_REQUIRED: { ar: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", en: "Some entered values are invalid or missing. Check the highlighted fields.", status: 400 },
  INSUFFICIENT_LEAVE_BALANCE: { ar: "رصيد الإجازات لا يكفي.", en: "The leave balance is not enough.", status: 409 },
  INTERCOMPANY_USE_DEDICATED_ROUTE: { ar: "هذه فاتورة بيع داخلي؛ عدّلها من تبويب البيع الداخلي أو المشتريات.", en: "This is an internal sale invoice; edit it from the internal sale or purchases tab.", status: 409 },
  INVALID_ACTION: { ar: "إجراء غير معروف", en: "Unknown action.", status: 400 },
  INVALID_BALANCE: { ar: "الرصيد الافتتاحي غير صالح", en: "The opening balance is not valid.", status: 400 },
  INVALID_BODY: { ar: "بيانات الطلب غير صالحة", en: "The request data is not valid.", status: 400 },
  INVALID_CASH_LINE: { ar: "سطر نقدية غير صالح: اختر الخزينة واكتب مبلغًا صحيحًا.", en: "Invalid cash line: choose the treasury and enter a valid amount.", status: 400 },
  INVALID_COMPANIES: { ar: "الشركات غير صالحة", en: "The companies are not valid.", status: 400 },
  INVALID_CONTRACT_PAID_AMOUNT: { ar: "المبلغ المدفوع على العقد غير صالح.", en: "The paid amount on the contract is not valid.", status: 400 },
  INVALID_CUSTOMER_LINE: { ar: "سطر عميل غير صالح: اختر العميل واكتب مبلغًا صحيحًا.", en: "Invalid customer line: choose the customer and enter a valid amount.", status: 400 },
  INVALID_CUSTOMER_TYPE: { ar: "نوع العميل غير معروف — اختار «فرد» أو «شركة».", en: "Unknown customer type — choose \"individual\" or \"company\".", status: 400 },
  INVALID_CYCLE_DATE: { ar: "تاريخ التوزيع غير صالح", en: "The distribution date is not valid.", status: 400 },
  INVALID_DOCUMENT_TYPE: { ar: "نوع المستند لازم يكون sale أو purchase أو contract أو return.", en: "The document type must be sale, purchase, contract or return.", status: 400 },
  INVALID_EMPLOYEE_CODE: { ar: "كود الموظف لازم يكون بالشكل EMP-001", en: "The employee code must look like EMP-001.", status: 400 },
  INVALID_EMPLOYEE_PAYMENT_KIND: { ar: "نوع مدفوعات الموظف غير صالح", en: "The employee payment kind is not valid.", status: 400 },
  INVALID_EXPENSE_DATE: { ar: "تاريخ المصروف غير صالح", en: "The expense date is not valid.", status: 400 },
  INVALID_HIRE_DATE: { ar: "تاريخ التعيين غير صالح — اكتب التاريخ بالشكل YYYY-MM-DD.", en: "The hire date is not valid — write the date as YYYY-MM-DD.", status: 400 },
  INVALID_LEAVE_BALANCE: { ar: "رصيد الإجازات غير صالح.", en: "The leave balance is not valid.", status: 400 },
  INVALID_MACHINE_MODEL: { ar: "بعض الأجهزة المختارة غير موجودة أو ليست أجهزة", en: "Some of the chosen devices do not exist or are not machines.", status: 400 },
  INVALID_MIN_STOCK: { ar: "الحد الأدنى للمخزون يجب أن يكون رقمًا لا يقل عن صفر", en: "The minimum stock must be a number of zero or more.", status: 400 },
  INVALID_ORDER_TYPE: { ar: "نوع الفاتورة غير معروف — اختار «بيع ماكينة» أو «بيع قطعة غيار».", en: "Unknown invoice type — choose \"machine sale\" or \"spare part sale\".", status: 400 },
  INVALID_PARTY_TYPE: { ar: "نوع الطرف غير صالح", en: "The party type is not valid.", status: 400 },
  INVALID_PAYMENT_DATE: { ar: "تاريخ الدفع غير صالح", en: "The payment date is not valid.", status: 400 },
  INVALID_PERIOD: { ar: "شهر أو سنة الخصم غير صحيحة", en: "The deduction month or year is not valid.", status: 400 },
  INVALID_REASON: { ar: "سبب العكس يجب أن يكون نصاً", en: "The reversal reason must be text.", status: 400 },
  INVALID_STATUS_TRANSITION: { ar: "انتقال حالة المرتجع غير مسموح", en: "This return status change is not allowed.", status: 400 },
  INVALID_STOCK_ITEM: { ar: "صف المخزون الافتتاحي غير صالح: اختر الصنف والمخزن، والكمية لازم تكون عدد صحيح أكبر من صفر.", en: "Invalid opening stock line: choose the item and the warehouse, and the quantity must be a whole number greater than zero.", status: 400 },
  INVALID_SUPPLIER_LINE: { ar: "سطر مورد غير صالح: اختر المورد واكتب مبلغًا صحيحًا.", en: "Invalid supplier line: choose the supplier and enter a valid amount.", status: 400 },
  INVALID_TIME: { ar: "وقت الحضور أو الانصراف غير صالح", en: "The clock-in or clock-out time is not valid.", status: 400 },
  INVALID_TOTAL_PROFIT: { ar: "إجمالي الربح لازم يكون رقم أكبر من صفر", en: "The total profit must be a number greater than zero.", status: 400 },
  INVALID_TRADE_IN_VALUE: { ar: "قيمة الاستبدال يجب أن تكون رقماً موجباً", en: "The trade-in value must be a positive number.", status: 400 },
  INVALID_VAT_RATE: { ar: "نسبة ضريبة القيمة المضافة يجب أن تكون بين 0 و 100", en: "The VAT rate must be between 0 and 100.", status: 400 },
  INVALID_VOUCHER_TYPE: { ar: "نوع الإذن غير صالح", en: "The voucher type is not valid.", status: 400 },
  INVALID_WORKBOOK: { ar: "الملف غير صالح.", en: "The workbook is not valid.", status: 400 },
  INVESTOR_COMPANY_MISMATCH: { ar: "المستثمر لا يتبع الشركة المختارة", en: "The investor does not belong to the chosen company.", status: 400 },
  INVESTOR_HAS_HISTORY: { ar: "لا يمكن تغيير شركة مستثمر لديه توزيعات أرباح أو سندات خزينة", en: "The company of an investor who has profit distributions or treasury vouchers cannot be changed.", status: 400 },
  INVESTOR_INACTIVE: { ar: "المستثمر غير نشط", en: "The investor is not active.", status: 400 },
  INVESTOR_INVALID: { ar: "المستثمر غير موجود أو لا يتبع نفس شركة المصروف", en: "The investor does not exist or does not belong to the same company as the expense.", status: 400 },
  INVESTOR_REQUIRED: { ar: "يجب اختيار المستثمر", en: "An investor must be chosen.", status: 400 },
  ITEMS_REQUIRED: { ar: "أمر الشراء لازم يحتوي على بند واحد على الأقل — أضف منتجاً وكمية وسعراً", en: "The purchase order must have at least one line — add a product, a quantity and a price.", status: 400 },
  ITEM_NOT_IN_INVOICE: { ar: "المنتج غير موجود في فاتورة البيع المختارة", en: "The product is not on the chosen sales invoice.", status: 400 },
  JOB_TITLE_HAS_EMPLOYEES: { ar: "لا يمكن حذف مسمى وظيفي مرتبط بموظفين", en: "A job title that is assigned to employees cannot be deleted.", status: 400 },
  LAST_GENERAL_MANAGER: { ar: "لا يمكن حذف آخر حساب مدير عام نشط في النظام", en: "The last active general manager account in the system cannot be deleted.", status: 409 },
  LOAD_FAILED: { ar: "فشل تحميل سجل الاستبدالات", en: "The replacement log could not be loaded.", status: 500 },
  LOAN_NOT_FOUND: { ar: "القرض غير موجود", en: "The loan does not exist.", status: 404 },
  MACHINE_HAS_HISTORY: { ar: "الماكينة عليها سجلات مرتبطة ولا يمكن حذفها.", en: "The machine has linked records and cannot be deleted.", status: 409 },
  MACHINE_MODELS_REQUIRED: { ar: "تعذر تنفيذ العملية. أعد المحاولة.", en: "The operation could not be carried out. Please retry.", status: 400 },
  MAIN: { ar: "رئيسي.", en: "Main.", status: 400 },
  MANAGER_ONLY: { ar: "عكس الأرصدة الافتتاحية متاح للمدير العام أو مدير الشركة أو المحاسب.", en: "Reversing opening balances is available to the general manager, company manager, or accountant.", status: 403 },
  NOTIFICATIONS_DISABLED: { ar: "الإشعارات متوقفة", en: "Notifications are paused.", status: 409 },
  NO_ACCRUED_SALARY_CONFIRM_REQUIRED: { ar: "لا توجد رواتب مستحقة للخصم؛ أكّد المتابعة.", en: "There is no accrued salary to deduct; confirm to continue.", status: 409 },
  NO_PENDING_INSTALLMENTS: { ar: "هذه الأقساط مسددة بالفعل", en: "These instalments are already paid.", status: 400 },
  OPENING_FAILED: { ar: "تعذر تسجيل الأرصدة الافتتاحية. لم يتسجل شيء.", en: "The opening balances could not be recorded. Nothing was saved.", status: 500 },
  OPENING_STOCK_REVERSAL_BLOCKED: { ar: "لا يمكن عكس القيد تلقائيًا لأنه يحتوي على مخزون افتتاحي والكمية السابقة غير محفوظة. صحّح المخزون من خلال تسوية المخزون أولًا.", en: "This opening entry includes stock, and its prior quantity was not saved. Correct the stock through an inventory adjustment first; automatic reversal is blocked.", status: 409 },
  OUT_BEFORE_IN: { ar: "وقت الانصراف قبل وقت الحضور", en: "The clock-out time is before the clock-in time.", status: 400 },
  OVER_DEBT_CONFIRM_REQUIRED: { ar: "المبلغ أكبر من المديونية؛ أكّد المتابعة.", en: "The amount is more than the debt; confirm to continue.", status: 409 },
  PAID_AMOUNT_EXCEEDS_VALUE: { ar: "المبلغ المدفوع لا يمكن أن يزيد عن قيمة العقد", en: "The amount paid cannot be more than the contract value.", status: 400 },
  PARTY_COMPANY_MISMATCH: { ar: "المورد لا يتبع الشركة المختارة", en: "The supplier does not belong to the chosen company.", status: 400 },
  PARTY_NOT_FOUND: { ar: "الطرف غير موجود أو لا يتبع هذه الشركة", en: "The party does not exist or does not belong to this company.", status: 404 },
  PARTY_REQUIRED: { ar: "يجب تحديد نوع الجهة والطرف", en: "The party type and the party must both be set.", status: 400 },
  PASSWORD_UNAVAILABLE: { ar: "لا توجد كلمة مرور محفوظة لهذا الحساب. غيّرها من شاشة المستخدمين ليصبح لها كلمة مرور معروفة.", en: "There is no saved password for this account. Change it from the users screen so it has a known password.", status: 409 },
  PATCH_FAILED: { ar: "تعذر التعديل. لم يتم حفظ أي تغييرات.", en: "The edit could not be applied. No changes were saved.", status: 500 },
  PAYMENT_METHOD_REQUIRED: { ar: "اختر طريقة الدفع (كاش، تحويل بنكي، شيك) قبل تسجيل الدفعة", en: "Choose the payment method (cash, bank transfer, cheque) before recording the payment.", status: 400 },
  PENALTY_NOT_FOUND: { ar: "الجزاء غير موجود", en: "The penalty does not exist.", status: 404 },
  PRODUCT_ARCHIVED: { ar: "المنتج مؤرشف.", en: "The product is archived.", status: 200 },
  PRODUCT_REQUIRED: { ar: "المنتج مطلوب", en: "The product is required.", status: 400 },
  PROFIT_ALREADY_PAID: { ar: "لا يمكن حذف هذه التوزيعة لأن المستثمر صرف منها بالفعل وسيصبح رصيده سالباً", en: "This distribution cannot be deleted because the investor has already been paid from it and their balance would go negative.", status: 400 },
  PROFIT_NOT_FOUND: { ar: "سجل الربح غير موجود", en: "The profit record does not exist.", status: 404 },
  READING_DATE_INVALID: { ar: "تاريخ القراءة غير صالح", en: "The reading date is not valid.", status: 400 },
  REPLACEMENT_DELETE_FAILED: { ar: "تعذر إلغاء الاستبدال", en: "The replacement could not be cancelled.", status: 500 },
  REPLACE_FAILED: { ar: "فشل تنفيذ الاستبدال", en: "The replacement could not be carried out.", status: 500 },
  RESOLUTION_NOTE_REQUIRED: { ar: "اكتب ملاحظة الحل (ما الذي تم) قبل تحويل الطلب إلى «تم الحل»", en: "Write the resolution note (what was done) before moving the request to \"resolved\".", status: 400 },
  RESOLVE_REQUIRES_ENGINEER: { ar: "لا يمكن تحويل الطلب إلى «تم الحل» قبل إسناده لمهندس", en: "The request cannot be moved to \"resolved\" before it is assigned to an engineer.", status: 400 },
  RESTART_REASON_REQUIRED: { ar: "«بدء عداد جديد» لازم يكون معاه سبب مكتوب — ليه العداد بدأ من الأول؟", en: "\"Start a new counter\" needs a written reason — why did the counter start over?", status: 400 },
  RETURN_ALREADY_PROCESSED: { ar: "تمت معالجة المرتجع بالفعل", en: "The return has already been processed.", status: 409 },
  RETURN_NUMBER_REQUIRED: { ar: "لا يمكن اعتماد مرتجع بدون رقم مرتجع", en: "A return cannot be approved without a return number.", status: 400 },
  REVERSAL_FAILED: { ar: "تعذر عكس الأرصدة الافتتاحية. لم يتغير شيء.", en: "The opening balances could not be reversed. Nothing changed.", status: 500 },
  REVERSE_REASON_REQUIRED: { ar: "سبب العكس مطلوب", en: "The reversal reason is required.", status: 400 },
  ROLE_ASSIGN_FORBIDDEN: { ar: "تعيين مدير عام أو مدير شركة من صلاحية المدير العام وحده.", en: "Assigning a general manager or a company manager is a general manager permission only.", status: 403 },
  ROLE_KEY_RESERVED: { ar: "مفتاح الدور محجوز.", en: "This role key is reserved.", status: 409 },
  SALES_ORDER_NOT_FOUND: { ar: "فاتورة البيع غير موجودة أو لا تخص هذا العميل", en: "The sales invoice does not exist or does not belong to this customer.", status: 404 },
  SALES_ORDER_REQUIRED: { ar: "يجب اختيار فاتورة البيع أولاً", en: "A sales invoice must be chosen first.", status: 400 },
  SERIAL_DUPLICATE: { ar: "رقم الماكينة (السيريال) مسجل بالفعل لجهاز تاني — راجع الرقم أو افتح الماكينة المسجلة", en: "The machine number (serial) is already recorded for another machine — check the number or open the recorded machine.", status: 409 },
  SERIAL_REQUIRED: { ar: "رقم الماكينة (السيريال) مطلوب — اكتبه قبل الحفظ", en: "The machine number (serial) is required — enter it before saving.", status: 400 },
  SERVICE_REQUEST_CREATE_FAILED: { ar: "تعذر حفظ طلب الخدمة، راجع البيانات وحاول مرة أخرى", en: "The service request could not be saved. Check the data and try again.", status: 400 },
  SETTLEMENT_LOCKED_AFTER_VERIFICATION: { ar: "لا يمكن تعديل مبلغ تسوية بعد التحقق منها. البديل: سجّل تسوية جديدة بالفرق بدل تعديل السجل القديم.", en: "The amount of a settlement cannot be edited after it is verified. Instead, record a new settlement for the difference.", status: 409 },
  SETTLEMENT_NOT_VERIFIED: { ar: "التسوية غير متحقق منها أصلاً", en: "The settlement is not verified in the first place.", status: 409 },
  STOCK_PRODUCT_NOT_IN_COMPANY: { ar: "في صنف مش تابع للشركة دي.", en: "One of the items does not belong to this company.", status: 400 },
  STOCK_WAREHOUSE_NOT_IN_COMPANY: { ar: "في مخزن مش تابع للشركة دي.", en: "One of the warehouses does not belong to this company.", status: 400 },
  SUPPLIER_ARCHIVED: { ar: "المورد مؤرشف.", en: "The supplier is archived.", status: 200 },
  SUPPLIER_NOT_IN_COMPANY: { ar: "في مورد مش تابع للشركة دي.", en: "One of the suppliers does not belong to this company.", status: 400 },
  SUPPLIER_REFUND_CONFIRM_REQUIRED: { ar: "المبلغ المرتجع أكبر من المستحق للمورد؛ أكّد المتابعة.", en: "The refund is more than what is due to the supplier; confirm to continue.", status: 409 },
  SUPPLIER_REQUIRED: { ar: "اختيار المورد مطلوب", en: "Choosing the supplier is required.", status: 400 },
  TRANSFER_TREASURIES_REQUIRED: { ar: "يجب تحديد الخزينة المحول منها والمحول إليها", en: "The treasury transferred from and the treasury transferred to must both be set.", status: 400 },
  TREASURY_DEACTIVATED: { ar: "الخزينة موقوفة.", en: "The treasury is deactivated.", status: 400 },
  TREASURY_FIELDS_REQUIRED: { ar: "الشركة واسم الخزينة مطلوبان", en: "The company and the treasury name are required.", status: 400 },
  TREASURY_HAS_LIVE_VOUCHERS: { ar: "الخزينة عليها سندات سارية.", en: "The treasury has live vouchers.", status: 409 },
  TREASURY_NOT_FOUND: { ar: "الخزينة غير موجودة", en: "The treasury does not exist.", status: 404 },
  TREASURY_REQUIRED: { ar: "اختر الخزينة اللي هتستلم المبلغ، عشان التحصيل يتسجل فيها", en: "Choose the treasury that will receive the amount, so the collection is recorded in it.", status: 400 },
  TX_NOT_EDITABLE: { ar: "لا يمكن تعديل حركة معكوسة أو غير مرحّلة", en: "A reversed or unposted movement cannot be edited.", status: 409 },
  UNKNOWN_FIELD: { ar: "حقل غير معروف.", en: "Unknown field.", status: 400 },
  UNVERIFY_REASON_REQUIRED: { ar: "اكتب سبب إلغاء التحقق", en: "Write the reason for unverifying.", status: 400 },
  USER_HAS_HISTORY: { ar: "لا يمكن حذف المستخدم لأنه مرتبط بسجلات أخرى في النظام (حركات أو مستندات مسجلة باسمه). أوقف الحساب بدل حذفه من نفس الشاشة.", en: "The user cannot be deleted because they are linked to other records in the system. Deactivate the account instead from the same screen.", status: 409 },
  VALIDATION_ERROR: { ar: "بعض القيم المدخلة غير صحيحة.", en: "Some entered values are invalid.", status: 400 },
  ZERO_PRICE_CONFIRMATION_REQUIRED: { ar: "فيه بند بسعر صفر. أكّد الحفظ بسعر صفر لو ده مقصود.", en: "One line is priced at zero. Confirm saving at zero if that is intended.", status: 409 },
  ZERO_STOCK: { ar: "لا يوجد رصيد لهذا المنتج في هذا المستودع. سجّل «وارد شراء» أو أضف رصيدًا أولاً.", en: "This product has no stock in this warehouse. Record a \"purchase in\" or add stock first.", status: 409 },
  IMPORT_FAILED: { ar: "تعذر استيراد العملاء. راجع البيانات وحاول مرة أخرى، ولو تكرر الخطأ أبلغ الدعم.", en: "The customers could not be imported. Check the data and try again, and if the error repeats contact support.", status: 500 },
};

/**
 * The same catalogue, one level deeper: ar.json / en.json already carry ready
 * Arabic (and English) for every code the routes emit by hand. Reading both
 * means a code that has a translation is not mistaken for an unknown one and
 * the raw route text is never shown in its place.
 */
const AR_ERRORS = ((arMessages as { errors?: Record<string, string> }).errors ?? {}) as Record<string, string>;
const EN_ERRORS = ((enMessages as { errors?: Record<string, string> }).errors ?? {}) as Record<string, string>;

export function getErrorDefinition(code: string | undefined | null): ErrorDefinition {
  if (code && ERROR_CATALOG[code]) return ERROR_CATALOG[code];
  if (code && AR_ERRORS[code]) {
    return {
      ar: AR_ERRORS[code],
      en: EN_ERRORS[code] ?? AR_ERRORS[code],
      status: statusForCode(code),
    };
  }
  return ERROR_CATALOG.INTERNAL_ERROR;
}

/** The HTTP status a catalogued code stands for, when the catalog knows it. */
export function statusForCode(code: string | undefined | null): number {
  if (code && ERROR_CATALOG[code]) return ERROR_CATALOG[code].status;
  if (!code) return 500;
  if (/NOT_FOUND|_MISSING$/.test(code)) return 404;
  if (/FORBIDDEN|NOT_ALLOWED|NO_ACCESS/.test(code)) return 403;
  if (/UNAUTHORIZED|SESSION/.test(code)) return 401;
  if (/EXISTS|ALREADY|CONFLICT|IN_USE|LOCKED/.test(code)) return 409;
  return 400;
}

/**
 * The HTTP status an error response stands for when the body carries no code:
 * the real status is better than a made-up INTERNAL_ERROR.
 */
export function codeForStatus(status: number | undefined | null): string {
  switch (status) {
    case 400: return "VALIDATION_ERROR";
    case 401: return "UNAUTHORIZED";
    case 403: return "FORBIDDEN";
    case 404: return "NOT_FOUND";
    case 409: return "CONFLICT";
    case 429: return "RATE_LIMITED";
    default: return "INTERNAL_ERROR";
  }
}

/** Codes that came from an existing route, in either catalogue. */
export function isKnownError(code: string | undefined | null): boolean {
  return Boolean(code && (ERROR_CATALOG[code] || AR_ERRORS[code]));
}
