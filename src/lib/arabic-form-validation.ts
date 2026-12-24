export interface ArabicFieldValidationInput {
  required?: boolean;
  /**
   * The field's own name on the screen («اسم العميل», «المخزن»). A message that
   * says «هذا الحقل مطلوب» leaves the person hunting the form for the empty
   * box; naming it is the whole point of the message.
   */
  label?: string | null;
  type?: string;
  value?: string | null;
  checked?: boolean;
  min?: string | number | null;
  max?: string | number | null;
  minLength?: string | number | null;
  validity?: {
    badInput?: boolean;
    typeMismatch?: boolean;
    patternMismatch?: boolean;
    rangeUnderflow?: boolean;
    rangeOverflow?: boolean;
    stepMismatch?: boolean;
    tooShort?: boolean;
  };
}

export function arabicFieldError(field: ArabicFieldValidationInput): string | null {
  const value = String(field.value ?? "");
  const type = (field.type || "text").toLowerCase();
  const empty = type === "checkbox" || type === "radio" ? field.checked !== true : value.trim() === "";

  const label = (field.label ?? "").trim();
  if (field.required && empty) {
    if (!label) return "هذا الحقل مطلوب — املأه قبل الحفظ";
    if (type === "checkbox" || type === "radio") return `لازم تعلّم «${label}»`;
    if (type === "select-one" || type === "select") return `اختار «${label}»`;
    return `اكتب «${label}»`;
  }
  if (empty) return null;

  if (field.validity?.badInput) return label ? `اكتب «${label}» برقم صحيح` : "أدخل قيمة صحيحة";
  if (type === "email" && (field.validity?.typeMismatch || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()))) {
    return label ? `«${label}» مش بريد إلكتروني صحيح — مثال: name@company.com` : "أدخل بريدًا إلكترونيًا صحيحًا";
  }
  if (field.validity?.typeMismatch) return label ? `تنسيق «${label}» مش صح` : "تحقق من تنسيق القيمة";
  if (field.validity?.patternMismatch) return label ? `تنسيق «${label}» مش صح` : "تحقق من تنسيق القيمة";
  if (field.validity?.rangeUnderflow) return `القيمة يجب ألا تقل عن ${field.min ?? "الحد الأدنى"}`;
  if (field.validity?.rangeOverflow) return `القيمة يجب ألا تزيد عن ${field.max ?? "الحد الأقصى"}`;
  if (field.validity?.stepMismatch) return "أدخل قيمة ضمن الخطوات المحددة";
  if (field.validity?.tooShort) return `أدخل ${field.minLength ?? "المطلوب"} أحرف على الأقل`;

  if (type === "number") {
    const number = Number(value);
    if (!Number.isFinite(number)) return label ? `اكتب «${label}» برقم صحيح` : "أدخل رقمًا صحيحًا";
    if (field.min != null && number < Number(field.min)) return `القيمة يجب ألا تقل عن ${field.min}`;
    if (field.max != null && number > Number(field.max)) return `القيمة يجب ألا تزيد عن ${field.max}`;
  }

  if (field.minLength != null && value.length < Number(field.minLength)) {
    return `أدخل ${field.minLength} أحرف على الأقل`;
  }

  return null;
}
